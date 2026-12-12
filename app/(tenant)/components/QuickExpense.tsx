'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api } from '../lib/api';
import { useBranch } from './BranchProvider';
import { ExpenseSheet } from './ExpenseSheet';
import { useMayUse } from './SessionProvider';

/**
 * Jira GRW-789 — "Add expense" away from Reports: in the account menu (every kind of business) and the till's ⋮.
 *
 * Someone who may change expenses (owner, manager) gets the full sheet. The desk gets its own: today only, no Salary,
 * up to the owner's limit, read when the sheet opens so a limit changed a minute ago counts. With a limit of 0 the desk
 * has no entry at all (FR-08). A save says so for four seconds, because the menu that opened the sheet is gone by then.
 */
export function useQuickExpense(): { mayAdd: boolean; open: () => void; node: React.ReactNode } {
  const t = useTranslations('expenses');
  const mayAdd = useMayUse('expense.add');
  const full = useMayUse('expense.manage');
  const branchContext = useBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const [state, setState] = useState<'closed' | 'reading' | { limit: number } | 'noDesk'>('closed');
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    const id = window.setTimeout(() => setSaved(null), 4000);
    return () => window.clearTimeout(id);
  }, [saved]);

  const open = () => {
    if (full) return setState({ limit: 0 });
    setState('reading');
    api
      .expenseSettings()
      .then((s) => setState(s.deskLimitMinor > 0 ? { limit: s.deskLimitMinor } : 'noDesk'))
      .catch(() => setState({ limit: 0 }));
  };

  const node = (
    <>
      {typeof state === 'object' ? (
        <ExpenseSheet
          locationId={branch}
          desk={!full}
          deskLimitMinor={state.limit}
          onClose={() => setState('closed')}
          onSaved={(n) => {
            setState('closed');
            setSaved(n ?? t('saved'));
          }}
        />
      ) : null}
      {state === 'noDesk' || saved ? (
        <p className="exp-toast" role="status">
          <span>{state === 'noDesk' ? t('deskLimitNone') : saved}</span>
          <button type="button" className="exp-toast-close" aria-label={t('close')} onClick={() => (state === 'noDesk' ? setState('closed') : setSaved(null))}>
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </p>
      ) : null}
    </>
  );
  return { mayAdd, open, node };
}
