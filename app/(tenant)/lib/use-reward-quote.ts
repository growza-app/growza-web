'use client';

import { useEffect, useState } from 'react';
import { api, type CustomerRewards } from './api';
import { useTooLong } from './use-too-long';

/**
 * Jira GRW-648 — what this bill can do with this client's points, kept in step with the bill.
 *
 * One hook because there are two tills. The counter (`PayFlow`) and the visit sheet (`NewVisitSheet`) both
 * take money, and until 2026-10-27 only one of them knew rewards existed: the same client could spend their
 * points at the counter and not in the sheet, on the same bill, for the same business. A second copy of this
 * effect is how that happens again, so there is one.
 *
 * Nothing is worked out here. `maxRedeemable` and `discountMinor` are the API's answer, from the owner's cap
 * and floor and the customer's balance; this only asks the question at the right moments.
 */
type Quote = { key: string; rewards: CustomerRewards | null };

/** The points choice of a bill on Hold: whose points and, for a bill already sent, the answer it was sent with. */
export interface HeldPoints {
  clientId: string;
  asSent?: Quote;
}

/**
 * QA 2026-12-29 — a bill sent with 90 points, its answer lost, is the same bill only with those 90. The server may have taken
 * them, so asking again brings another answer: the one it was sent with stands, for that client and that total alone.
 */
export const quoteInUse = <Q extends { key: string }>(key: string | null, asSent: Q | null, answer: Q | null): Q | null => (asSent !== null && asSent.key === key ? asSent : answer);

export function useRewardQuote(clientId: string | null, billMinor: number) {
  /*
   * QA 2026-11-17 (finding 1) — the answer remembers the bill it was given for. It used to be kept as it was while a
   * changed bill was asked about again (300ms, then the network), so a 90% discount on ₹520 with 78 points on showed
   * "Total ₹0 — ₹52 less ₹78 in points": the old ₹78 off a ₹52 bill. Now points count only when the answer is for
   * THIS bill; until it is, nothing comes off, `checking` says so, and every till holds its payment for that moment.
   */
  const key = clientId && billMinor > 0 ? `${clientId}:${billMinor}` : null;
  const [given, setAnswer] = useState<Quote | null>(null);
  const [asSent, setAsSent] = useState<Quote | null>(null);
  const answer = quoteInUse(key, asSent, given);
  /*
   * QA 2026-11-17, finding 3 — the cashier's choice, kept apart from what the bill allows. Points used to be switched
   * OFF when a bill could not take them (90% off ₹520), and stayed off when the discount was removed: the screen went
   * from ₹442 to ₹520 without anyone touching the switch. Now a bill that cannot take points shows why; a bill that can
   * again spends them again; only the cashier's own tap turns them off — or a different guest, whose points they are not.
   */
  // Kept as WHOSE points: a bill back from Hold brings its client and their choice in one step (QA 2026-12-29).
  const [wantedFor, setWantedFor] = useState<string | null>(null);
  const wanted = clientId !== null && wantedFor === clientId;
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setWantedFor((was) => (was === clientId ? was : null));
    setAsSent((was) => (was && was.key.startsWith(`${clientId}:`) ? was : null));
  }, [clientId]);

  useEffect(() => {
    if (!clientId || billMinor <= 0) {
      setAnswer(null);
      return;
    }
    const asked = `${clientId}:${billMinor}`;
    let live = true;
    const timer = setTimeout(() => {
      api
        .customerRewards(clientId, billMinor)
        .then((reply) => {
          if (!live) return;
          setAnswer({ key: asked, rewards: reply.enabled ? reply : null });
        })
        .catch(() => {
          if (!live) return;
          setAnswer({ key: asked, rewards: null });
        });
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [clientId, billMinor, tries]);

  const fresh = answer !== null && answer.key === key;
  // The last answer stays on screen (the row does not blink away), but it is never spent against another bill.
  const rewards = answer?.rewards ?? null;
  const allowed = fresh && rewards !== null && rewards.maxRedeemable > 0;
  const spends = wanted && allowed;
  /** On, as the switch shows it: the cashier wants them and (as far as is known yet) the bill can take them. */
  const usePoints = wanted && (!fresh || allowed);
  const checking = wanted && key !== null && !fresh;
  return {
    rewards,
    usePoints,
    toggle: () => setWantedFor(wanted ? null : clientId),
    redeemPoints: spends ? rewards.maxRedeemable : 0,
    redeemMinor: spends ? rewards.discountMinor : 0,
    /** Points are on and the bill changed: their answer for this bill is on its way. Hold the payment until it lands. */
    checking,
    /** QA 2026-12-29 — that answer is taking too long: the till stops waiting, says so, and asks again when told to. */
    late: useTooLong(checking ? `${tries}:${key}` : null),
    askAgain: () => {
      setAsSent(null);
      setTries((n) => n + 1);
    },
    /** The choice, to go on Hold with the bill. `sent`: the bill may be saved already, points and all. */
    hold: (sent: boolean): HeldPoints | undefined =>
      wanted && clientId !== null ? { clientId, ...(sent && fresh && answer ? { asSent: answer } : {}) } : undefined,
    /** And back: asked again against the balance, unless the bill was sent with an answer. */
    resume: (held?: HeldPoints) => {
      setWantedFor(held?.clientId ?? null);
      setAsSent(held?.asSent ?? null);
    },
  };
}

const QUOTE_DEBOUNCE_MS = 300;
