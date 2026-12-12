'use client';

import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useMayUse } from '../../components/SessionProvider';

/**
 * Owner, 2026-12-12 — "Profit after expenses": what Reports › Expenses spent in these days at this branch. Null for
 * whoever may not read expenses, while it loads, and when the read fails — a missing line, never a wrong one.
 */
export function useExpensesTotal(from: string, to: string, branch: string, enabled = true): number | null {
  const mayRead = useMayUse('expense.manage');
  const [spent, setSpent] = useState<number | null>(null);
  useEffect(() => {
    setSpent(null);
    if (!mayRead || !enabled) return;
    let gone = false;
    api
      .expensesReport({ from, to, location: branch || undefined })
      .then((e) => !gone && setSpent(e.totalMinor))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [mayRead, enabled, from, to, branch]);
  return spent;
}
