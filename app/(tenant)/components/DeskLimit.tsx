'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, formatMoney } from '../lib/api';
import { parseRupees, rupeesText } from '../lib/kitchen-units';
import { EXPENSE_MAX_MINOR } from './ExpenseSheet';
import { useMayUse } from './SessionProvider';

/**
 * Jira GRW-789 FR-08 — the most the desk may add in one expense, said where expenses are read, and changed there by the
 * owner alone (`expense.limit`). A manager reads it; nobody else is shown it. 0 = the desk adds none.
 */
export function DeskLimit() {
  const t = useTranslations('expenses');
  const locale = useLocale();
  const mayChange = useMayUse('expense.limit');
  const [limit, setLimit] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    api
      .expenseSettings()
      .then((s) => !gone && setLimit(s.deskLimitMinor))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);

  if (limit === null) return null;

  const save = async () => {
    const paise = text.trim() === '' ? null : parseRupees(text);
    if (paise === null || paise > EXPENSE_MAX_MINOR) return setFailed(true);
    setBusy(true);
    setFailed(false);
    try {
      const s = await api.setExpenseSettings({ deskLimitMinor: paise });
      setLimit(s.deskLimitMinor);
      setEditing(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <div className="exp-limit exp-limit-form">
        <label className="prd-field-label" htmlFor="exp-limit-input">
          {t('deskLimitLabel')}
        </label>
        <div className="exp-limit-row">
          <input
            id="exp-limit-input"
            className="exp-input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            disabled={busy}
            aria-invalid={failed || undefined}
            aria-describedby={failed ? 'exp-limit-error' : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setFailed(false);
            }}
          />
          <button type="button" className="btn" disabled={busy} aria-busy={busy} onClick={() => void save()}>
            {t('deskLimitSave')}
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setEditing(false)}>
            {t('cancel')}
          </button>
        </div>
        {failed ? (
          <p id="exp-limit-error" className="exp-error" role="alert">
            {t('errors.limitFailed')}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <p className="exp-limit">
      <span>{limit > 0 ? t('deskLimit', { amount: formatMoney(limit, 'INR', locale) }) : t('deskLimitNone')}</span>
      {mayChange ? (
        <button
          type="button"
          className="exp-link"
          onClick={() => {
            setText(rupeesText(limit));
            setEditing(true);
          }}
        >
          {t('deskLimitChange')}
        </button>
      ) : null}
    </p>
  );
}
