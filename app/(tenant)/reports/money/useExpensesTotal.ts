'use client';

import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMayUse } from '../../components/SessionProvider';

/** What Reports › Expenses spent in these days: the total, and each day's (`YYYY-MM-DD` → paise; a day with none is absent). */
export interface ExpensesSpent {
  totalMinor: number;
  byDay: Record<string, number>;
}

/**
 * Owner, 2026-12-12 — "Profit after expenses": what Reports › Expenses spent in these days at this branch. Null for
 * whoever may not read expenses, and when the read fails — a missing line, never a wrong one.
 *
 * Owner, 2026-12-27 — and each day's, for the Overview's "Sales | Profit" chart, from the same one request. Code review
 * 2026-12-27 #3 — `'loading'` while the read for THESE days and branch is not back (a read for other days never counts),
 * so the chart can wait for it rather than draw the profit before expenses and then jump.
 */
export function useExpensesSpent(from: string, to: string, branch: string, enabled = true): ExpensesSpent | 'loading' | null {
  const mayRead = useMayUse('expense.manage');
  const key = `${from}|${to}|${branch}`;
  const [read, setRead] = useState<{ key: string; value: ExpensesSpent | null } | null>(null);
  useEffect(() => {
    if (!mayRead || !enabled) return;
    let gone = false;
    api
      .expensesReport({ from, to, location: branch || undefined })
      .then((e) => {
        if (gone) return;
        const byDay: Record<string, number> = {};
        for (const d of e.byDay ?? []) byDay[d.date] = (byDay[d.date] ?? 0) + d.amountMinor;
        setRead({ key, value: { totalMinor: e.totalMinor, byDay } });
      })
      .catch(() => !gone && setRead({ key, value: null }));
    return () => {
      gone = true;
    };
  }, [mayRead, enabled, from, to, branch, key]);
  if (!mayRead || !enabled) return null;
  return read?.key === key ? read.value : 'loading';
}

/** The total alone (`useExpensesSpent`), for the screens that show only the figure; null while it loads. */
export function useExpensesTotal(from: string, to: string, branch: string, enabled = true): number | null {
  const spent = useExpensesSpent(from, to, branch, enabled);
  return spent === null || spent === 'loading' ? null : spent.totalMinor;
}
