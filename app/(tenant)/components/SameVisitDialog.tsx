'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDialog } from '../../shared/a11y/useDialog';

/**
 * Jira GRW-806 (AC-6, QA-B1) — "Is this the same visit?", on the till and on the one-page form.
 *
 * The booking is the main answer and has the focus: Enter, or a tap beside the box, never bills one visit twice. "No, this is a new visit"
 * is the quiet one, reached on purpose (a tap, or Tab), and it asks to be pressed again before a walk-in is saved ("Press again to save a
 * new visit"): a slip of the finger or of a key is not a second bill. Escape and a tap outside close the question and leave the bill as it was.
 */
export function SameVisitDialog({ title, body, onYes, onNo, onClose }: { title: string; body: string; onYes: () => void; onNo: () => void; onClose: () => void }) {
  const t = useTranslations('tillBookings');
  const dialogRef = useRef<HTMLDivElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const [armed, setArmed] = useState(false);
  useDialog(dialogRef, { onClose });
  useEffect(() => {
    yesRef.current?.focus();
  }, []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-fit confirm-modal" role="alertdialog" aria-modal="true" aria-label={title} ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="modal-body">
          <p className="confirm-body">{body}</p>
          {/* QR-2 — the live line is there from the start (so it is read out when it fills), but shows no empty box. */}
          <p className={armed ? 'confirm-detail' : 'sr-only'} role="status">
            {armed ? t('sameNoAgainSaid') : ''}
          </p>
        </div>
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={armed || undefined}
            onClick={() => {
              if (!armed) {
                setArmed(true);
                return;
              }
              onNo();
            }}
          >
            {armed ? t('sameNoAgain') : t('sameNo')}
          </button>
          <button ref={yesRef} type="button" className="btn" onClick={onYes}>
            {t('sameYes')}
          </button>
        </div>
      </div>
    </div>
  );
}
