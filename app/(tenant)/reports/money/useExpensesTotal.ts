'use client';

import { useEffect, useReducer, useRef } from 'react';
import { api } from '../../lib/api';
import { useMayUse } from '../../components/SessionProvider';

/** What Reports › Expenses spent in these days: the total, and each day's (`YYYY-MM-DD` → paise; a day with none is absent). */
export interface ExpensesSpent {
  totalMinor: number;
  byDay: Record<string, number>;
}

/**
 * The expenses read, as a small state machine (kept pure so it is tested without a browser). `stop` forgets what was read
 * when the screen stops asking (another tab opened, or the person may not read expenses); `start` begins a read for a key
 * and forgets the last one; `done` keeps a read only if it is the one most recently started.
 */
export type ExpensesRead = { key: string; read: number; value: ExpensesSpent | null | 'loading' } | null;
export type ExpensesEvent = { type: 'stop' } | { type: 'start'; key: string; read: number } | { type: 'done'; read: number; value: ExpensesSpent | null };

export function expensesRead(state: ExpensesRead, e: ExpensesEvent): ExpensesRead {
  if (e.type === 'stop') return null;
  if (e.type === 'start') return { key: e.key, read: e.read, value: 'loading' };
  return state && state.read === e.read ? { ...state, value: e.value } : state;
}

/** What the screen may show: null when it may not read expenses or the read failed; `'loading'` unless THIS key's read is back. */
export function expensesShown(state: ExpensesRead, key: string, allowed: boolean): ExpensesSpent | null | 'loading' {
  if (!allowed) return null;
  return state && state.key === key ? state.value : 'loading';
}

/**
 * Owner, 2026-12-12 — "Profit after expenses": what Reports › Expenses spent in these days at this branch. Null for
 * whoever may not read expenses, and when the read fails — a missing line, never a wrong one.
 *
 * Owner, 2026-12-27 — and each day's, for the Overview's "Sales | Profit" chart, from the same one request. Code review
 * 2026-12-27 #3 — `'loading'` while the read for THESE days and branch is not back, so the chart can wait for it rather than
 * draw the profit before expenses and then jump. Re-review — never the last read while a new one runs: coming back to the
 * Overview after deleting a ₹1,000 rent row must not show the old ₹1,000 for one request.
 */
export function useExpensesSpent(from: string, to: string, branch: string, enabled = true): ExpensesSpent | 'loading' | null {
  const mayRead = useMayUse('expense.manage');
  const allowed = mayRead && enabled;
  const key = `${from}|${to}|${branch}`;
  const [state, dispatch] = useReducer(expensesRead, null);
  const reads = useRef(0);
  useEffect(() => {
    if (!allowed) {
      dispatch({ type: 'stop' });
      return;
    }
    const read = ++reads.current;
    dispatch({ type: 'start', key, read });
    api
      .expensesReport({ from, to, location: branch || undefined })
      .then((e) => {
        const byDay: Record<string, number> = {};
        for (const d of e.byDay ?? []) byDay[d.date] = (byDay[d.date] ?? 0) + d.amountMinor;
        dispatch({ type: 'done', read, value: { totalMinor: e.totalMinor, byDay } });
      })
      .catch(() => dispatch({ type: 'done', read, value: null }));
  }, [allowed, from, to, branch, key]);
  return expensesShown(state, key, allowed);
}

/** The total alone (`useExpensesSpent`), for the screens that show only the figure; null while it loads. */
export function useExpensesTotal(from: string, to: string, branch: string, enabled = true): number | null {
  const spent = useExpensesSpent(from, to, branch, enabled);
  return spent === null || spent === 'loading' ? null : spent.totalMinor;
}
