'use client';

import { useEffect, useRef } from 'react';
import { dropDrafts } from '../lib/held-bills';
import { askAgain, keepShell } from '../lib/keep-shell';
import { madeDeviceKey, watch } from '../lib/offline-bills';
import { whenNoBill } from '../lib/open-bill';
import { PRODUCTS_CHANGED_EVENT } from '../lib/products-changed';
import { sendOwedSignOut, signOutOwed } from '../lib/sign-out-owed';
import { askedTills, bookingsDue, copyIsDue, endCopy, forgetCopy, hasCopy, isStale, keptOpenHeld, markStale, onTillOpened, openTills, renewBookings, renewCopy, sweepBookings, type TillLogin } from '../lib/till-copy';
import { tillLetter } from '../lib/till-report';
import { useMayBill, useSession } from './SessionProvider';

/** After the page has drawn, and between two looks. */
const SETTLE_MS = 1_500;
const LOOK_MS = 60_000;
const AFTER_CHANGE_MS = 3_000;

/**
 * Jira GRW-800 (FR-3) — on every signed-in page of a browser that is a till: who is signed in, and the products of its tills, renewed when
 * the till opens, every 15 minutes, and after a product was changed here. A browser no till was opened in keeps nothing.
 *
 * `login`: what the server has just said of this sign-in; absent in the page the till opens with no internet, which has it from here.
 */
export function KeepTillCopy({ login }: { login?: Omit<TillLogin, 'session'> }) {
  const session = useSession();
  const mayBill = useMayBill();
  const may = mayBill && Boolean(session?.tenantId && session.userId && session.phone);
  const said = login && session ? JSON.stringify({ ...login, session } satisfies TillLogin) : null;
  const branches = (session?.branches ?? []).map((b) => b.id).join(' ');
  const sellsServices = session?.areas?.services ?? true;

  const ended = useRef(false);
  useEffect(() => {
    // Another tab signed out: nothing is written from this one either.
    watch((told) => {
      if (told !== 'signed_out') return;
      ended.current = true;
      void endCopy();
      dropDrafts(null);
    });
  }, []);

  // Somebody signed in there since, and this page was drawn again for them (`login` is a new object with each draw of the server) with no
  // page load. What ended with the last sign-in is off for as long as a page lives, so this one is loaded anew.
  useEffect(() => {
    if (!ended.current || !session?.userId || signOutOwed()) return;
    return whenNoBill(() => window.location.reload());
  }, [login, session?.userId]);

  const phone = session?.phone;
  useEffect(() => {
    if (phone) dropDrafts(phone);
  }, [phone]);

  useEffect(() => {
    if (!may) {
      // BR-1 — this login bills no more, or is another one than the till's. Not when `/me` did not answer: the page knows nobody then, and
      // that is the outage the copy is for.
      if (said && session?.userId && hasCopy()) void forgetCopy();
      return;
    }
    let gone = false;
    const page = said ? (JSON.parse(said) as TillLogin) : undefined;
    /** Refused, or the cookie is another person's: what this page was drawn with is not true any more, and only another page says more. */
    let stopped = false;
    let looking = false;
    const look = async () => {
      if (gone || looking || stopped || navigator.onLine === false) return;
      const asked = askedTills();
      // Jira GRW-801 (FR-2) — and a till open here now that has no letter, as the desk: its copy is renewed while it is open.
      const onScreen = openTills();
      const tills = branches.split(' ').filter((b) => b && (tillLetter(b) !== null || asked.has(b) || onScreen.has(b)));
      if (tills.length === 0) return;
      looking = true;
      try {
        keepShell();
        // Security S6 — a day's list that is over, or of a branch this login no longer has, goes as the till starts.
        await sweepBookings();
        const stale = isStale();
        for (const b of tills) {
          const now = asked.delete(b) || stale;
          if (!now && !(await copyIsDue(b, page))) continue;
          if (gone) return;
          stopped = (await renewCopy(b, page)) === 'notOurs';
          if (stopped) return;
        }
        // Jira GRW-806 (FR-2) — and a salon's bookings of today, every 5 minutes: their payment is taken with no internet too.
        if (sellsServices) for (const b of tills) if (!gone && bookingsDue(b)) await renewBookings(b);
      } catch {
        // Storage is blocked: the till works as it did, online.
      } finally {
        looking = false;
      }
    };
    let soon: ReturnType<typeof setTimeout>;
    const lookSoon = (ms: number) => {
      clearTimeout(soon);
      soon = setTimeout(() => void look(), ms);
    };
    const changed = () => {
      markStale();
      lookSoon(AFTER_CHANGE_MS);
    };
    const now = () => lookSoon(SETTLE_MS);
    now();
    const timer = setInterval(() => void look(), LOOK_MS);
    const off = onTillOpened(now);
    window.addEventListener('online', now);
    // A new worker has taken over: the one before may not have known of the till's page.
    const worker = () => {
      askAgain();
      now();
    };
    navigator.serviceWorker?.addEventListener('controllerchange', worker);
    window.addEventListener(PRODUCTS_CHANGED_EVENT, changed);
    return () => {
      gone = true;
      clearTimeout(soon);
      clearInterval(timer);
      off();
      window.removeEventListener('online', now);
      navigator.serviceWorker?.removeEventListener('controllerchange', worker);
      window.removeEventListener(PRODUCTS_CHANGED_EVENT, changed);
    };
  }, [login, may, said, branches, session?.userId, sellsServices]);

  return null;
}

/** BR-1 — a page only somebody signed out, refused or suspended is shown: what the till kept of the last sign-in goes, and a sign-out the server has not heard of is sent. */
export function ForgetTillCopy() {
  useEffect(() => {
    // Code review — and held bills kept with no copy (names, numbers): a session that expired or was suspended leaves none either.
    if (hasCopy() || madeDeviceKey() || keptOpenHeld()) void endCopy();
    dropDrafts(null);
    const send = () => void sendOwedSignOut();
    send();
    window.addEventListener('online', send);
    return () => window.removeEventListener('online', send);
  }, []);
  return null;
}
