'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';

/**
 * Owner, 2026-10-24 — the delivery app's own order number (Swiggy, Zomato), typed off the app's tablet.
 *
 * A sheet of its own, like the guest's name: the till itself has no text field, so no keyboard ever comes up on it
 * by itself (`pay-flow.test.ts`). Optional — the order is kept without one — but with it the same order cannot be rung
 * up twice, and the bill can be matched to the app's payout later.
 */
export function AppOrderNoSheet({ app, value, onDone, onClose }: { app: string; value: string; onDone: (orderNo: string) => void; onClose: () => void }) {
  const t = useTranslations('payFlow.from');
  const nv = useNewVisitCopy();
  const words = useTranslations('payFlow.offline');
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  useDialog(ref, { onClose, initialFocus: 'container' });
  // Tapping "add the order number" IS asking for the keyboard, so the box takes focus.
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, []);
  const [typed, setTyped] = useState(value);
  // Jira GRW-809 (Q6) — letters and digits only, said as it is typed.
  const wrong = !/^[A-Za-z0-9]{0,40}$/.test(typed.trim());
  const done = () => {
    if (!wrong) onDone(typed.trim());
  };

  // A tap beside the card closes it and presses nothing underneath (owner, 2026-10-28).
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pf-client" role="dialog" aria-modal="true" aria-label={t('orderNo', { app })} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('orderNo', { app })}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {nv.close}
          </button>
        </div>
        <form
          className="pf-client-add-row"
          onSubmit={(e) => {
            e.preventDefault();
            done();
          }}
        >
          <div className="field">
            <label htmlFor="pf-app-order-no">
              {t('orderNo', { app })} <span className="pf-from-optional">{t('optional')}</span>
            </label>
            <input id="pf-app-order-no" ref={box} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={40} autoComplete="off" autoCorrect="off" spellCheck={false} aria-invalid={wrong} aria-describedby={wrong ? 'pf-app-order-no-wrong' : undefined} />
            {wrong ? (
              <p id="pf-app-order-no-wrong" className="pf-miss" role="alert">
                {words('appNumber', { app })}
              </p>
            ) : null}
          </div>
          <button type="submit" className="btn btn-primary" disabled={wrong}>
            {t('save')}
          </button>
        </form>
      </div>
    </div>
  );
}
