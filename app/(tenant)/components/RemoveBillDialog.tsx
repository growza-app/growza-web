'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ConfirmDialog } from './ConfirmDialog';

const MIN = 5;
const MAX = 200;
export const reasonOk = (reason: string): boolean => reason.trim().length >= MIN && reason.trim().length <= MAX;

/** Jira GRW-798 (FR-8) — a bill nobody could save is removed with a reason, which the owner reads. Only the server can: never offline. */
export function RemoveBillDialog({
  token,
  amount,
  detail,
  online,
  busy,
  error,
  onRemove,
  onCancel,
}: {
  token: string | null;
  amount: string | null;
  detail: string;
  online: boolean;
  busy: boolean;
  error: string | null;
  onRemove: (reason: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('needsChecking.remove');
  const id = useId();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      title={t('title', { bill: [token, amount].filter(Boolean).join(' · ') })}
      body={detail}
      confirmLabel={online ? t('go') : t('needsInternet')}
      cancelLabel={t('keep')}
      tone="danger"
      busy={busy}
      held={!online || !reasonOk(reason)}
      error={error}
      onConfirm={() => onRemove(reason.trim())}
      onCancel={onCancel}
    >
      <div className="nc-reason">
        <label htmlFor={id}>{t('why')}</label>
        <textarea id={id} rows={3} maxLength={MAX} value={reason} disabled={busy} aria-describedby={`${id}-hint`} onChange={(e) => setReason(e.target.value)} />
        <p id={`${id}-hint`} className="srp-hint">
          {t('hint')}
        </p>
      </div>
    </ConfirmDialog>
  );
}
