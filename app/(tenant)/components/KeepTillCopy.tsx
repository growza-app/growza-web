'use client';

import { useEffect, useRef } from 'react';
import { madeDeviceKey, watch } from '../lib/offline-bills';
import { PRODUCTS_CHANGED_EVENT } from '../lib/products-changed';
import { ageOf, askedTills, copyTime, endCopy, forgetCopy, hasCopy, isStale, markStale, onTillOpened, readCopy, RENEW_MS, renewCopy, saveLogin, type TillLogin } from '../lib/till-copy';
import { tillLetter } from '../lib/till-report';
import { useMayBill, useSession } from './SessionProvider';

/** After the page has drawn, and between two looks. */
const SETTLE_MS = 1_500;
const LOOK_MS = 60_000;
const AFTER_CHANGE_MS = 3_000;

/** The service worker keeps the till's empty page, whole, for this version of the app (`public/sw.js`). It holds nothing of anybody. */
function keepShell(): void {
  void navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ tillShell: process.env.APP_VERSION ?? 'dev' })).catch(() => undefined);
}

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
  const shell = useRef(false);

  useEffect(() => {
    // Another tab signed out: nothing is written from this one either.
    watch((told) => {
      if (told === 'signed_out') void endCopy();
    });
  }, []);

  useEffect(() => {
    if (!may) {
      // BR-1 — this login bills no more, or is another one than the till's.
      if (said && hasCopy()) void forgetCopy();
      return;
    }
    let gone = false;
    let saved: Promise<void> | null = null;
    let looking = false;
    const look = async () => {
      if (gone || looking || navigator.onLine === false) return;
      const asked = askedTills();
      const tills = branches.split(' ').filter((b) => b && (tillLetter(b) !== null || asked.has(b)));
      if (tills.length === 0) return;
      looking = true;
      try {
        if (said) await (saved ??= saveLogin(JSON.parse(said) as TillLogin));
        if (!shell.current) keepShell();
        shell.current = true;
        const stale = isStale();
        for (const b of tills) {
          const now = asked.delete(b) || stale;
          const at = now ? null : (copyTime(b) ?? (await readCopy(b))?.at ?? null);
          if (gone) return;
          if (at === null || ageOf({ at }) >= RENEW_MS) await renewCopy(b);
        }
      } catch {
        saved = null; // storage is blocked or full: the till works as it did, online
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
    window.addEventListener(PRODUCTS_CHANGED_EVENT, changed);
    return () => {
      gone = true;
      clearTimeout(soon);
      clearInterval(timer);
      off();
      window.removeEventListener('online', now);
      window.removeEventListener(PRODUCTS_CHANGED_EVENT, changed);
    };
  }, [may, said, branches]);

  return null;
}

/** BR-1 — a page only somebody signed out, refused or suspended is shown: what the till kept of the last sign-in goes. */
export function ForgetTillCopy() {
  useEffect(() => {
    if (hasCopy() || madeDeviceKey()) void endCopy();
  }, []);
  return null;
}
