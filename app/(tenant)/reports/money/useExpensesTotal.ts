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
 * whoever may not read expenses, while it loads, and when the read fails — a missing line, never a wrong one.
 *
 * Owner, 2026-12-27 — and each day's, for the Overview's "Sales | Profit" chart. The same one request as the total.
 */
export function useExpensesSpent(from: string, to: string, branch: string, enabled = true): ExpensesSpent | null {
  const mayRead = useMayUse('expense.manage');
  const [spent, setSpent] = useState<ExpensesSpent | null>(null);
  useEffect(() => {
    setSpent(null);
    if (!mayRead || !enabled) return;
    let gone = false;
    api
      .expensesReport({ from, to, location: branch || undefined })
      .then((e) => {
        if (gone) return;
        const byDay: Record<string, number> = {};
        for (const d of e.byDay ?? []) byDay[d.date] = (byDay[d.date] ?? 0) + d.amountMinor;
        setSpent({ totalMinor: e.totalMinor, byDay });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [mayRead, enabled, from, to, branch]);
  return spent;
}

/** The total alone (`useExpensesSpent`), for the screens that show only the figure. */
export function useExpensesTotal(from: string, to: string, branch: string, enabled = true): number | null {
  return useExpensesSpent(from, to, branch, enabled)?.totalMinor ?? null;
}
