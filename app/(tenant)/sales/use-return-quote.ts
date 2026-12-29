'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { moneyFromQuote, type ReturnMoney } from './return-money';

const DEBOUNCE_MS = 250;

interface Answer {
  key: string;
  money: ReturnMoney | null;
  /** The API is older than the question: the screen works it out, as it did. */
  older: boolean;
  /** Why there is no figure, in the server's words where it said; '' for a line that was lost. */
  problem: string | null;
  /** Another screen returned some of these pieces first: the bill on this one is old. */
  stale: boolean;
}

/**
 * QA, 2026-12-29 — what this return would give back, asked of the server as the pieces change. An answer counts only for the
 * pieces it was asked about: until then there is no figure, and Confirm waits for it.
 */
export function useReturnQuote(visitKey: string | null, items: ReadonlyArray<{ productId: string; qty: number }>) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [tries, setTries] = useState(0);
  const key = visitKey && items.length > 0 ? JSON.stringify({ tries, visitKey, items }) : null;
  useEffect(() => {
    if (!key) return;
    let live = true;
    const ask = JSON.parse(key) as { visitKey: string; items: Array<{ productId: string; qty: number }> };
    const timer = setTimeout(() => {
      api
        .quoteReturn(ask.visitKey, ask.items)
        .then((q) => live && setAnswer({ key, money: moneyFromQuote(q), older: false, problem: null, stale: false }))
        .catch((err: unknown) => {
          if (!live) return;
          const older = err instanceof ApiError && err.status === 404;
          const said = err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : '';
          setAnswer({ key, money: null, older, problem: older ? null : said, stale: err instanceof ApiError && err.code === 'return_qty_exceeded' });
        });
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  const fresh = answer !== null && answer.key === key ? answer : null;
  return { money: fresh?.money ?? null, older: fresh?.older ?? false, problem: fresh?.problem ?? null, stale: fresh?.stale ?? false, askAgain: () => setTries((n) => n + 1) };
}
