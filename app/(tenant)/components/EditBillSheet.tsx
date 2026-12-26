'use client';

import { useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, ApiError, formatMoney } from '../lib/api';
import { useDialog } from '../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../shared/a11y/scrim-dismiss';
import { readDiscount, type DiscountKind } from '../lib/edit-bill';

const MODES = ['cash', 'upi', 'card', 'other'] as const;
type Mode = (typeof MODES)[number];
const AMOUNT_ID = 'ord-edit-bill-amount';
const REASON_ID = 'ord-edit-bill-reason';

/**
 * Owner, 2026-12-26 — "We billed someone and forgot to add the discount, or something else was wrong: there is no way
 * to edit it." The two mistakes a counter makes after the money is in (owner decision, same day):
 *
 * - **Add a discount.** ₹ or %, the new total shown as it is typed, and how the difference went back to the customer —
 *   the way the bill was paid, unless the owner gives it back another way (the server's rule, offered here as it is).
 * - **Paid by.** The way of paying put right, for a bill paid one way. A bill paid in parts says it cannot be changed here.
 *
 * An invoice already handed over is asked about once (the server's 409) and then kept as it is: the discount is recorded
 * against it as a credit owed (owner, 2026-12-26 — GST wants a credit note, never a rewritten invoice). Only the owner
 * sees "Paid by": it moves what the cash drawer expects.
 */
export function EditBillSheet({
  orderId,
  totalMinor,
  paidBy,
  paidInParts,
  isOwner,
  onClose,
  onSaved,
}: {
  orderId: string;
  /** What is left of the bill now, after returns and earlier discounts. */
  totalMinor: number;
  /** The ways the bill was paid, as the order lists them. */
  paidBy: readonly string[];
  paidInParts: boolean;
  isOwner: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('orders.editBill');
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose });

  const wasPaidBy = (paidInParts ? null : (paidBy[0] as Mode | undefined)) ?? null;
  // Anyone but the owner gives the money back the way it came in (security audit 2026-11-14 #3): only those ways are offered.
  const refundModes: readonly Mode[] = useMemo(() => {
    const came = MODES.filter((m) => paidBy.includes(m));
    return isOwner || came.length === 0 ? MODES : came;
  }, [isOwner, paidBy]);

  const [kind, setKind] = useState<DiscountKind>('rupees');
  const [amount, setAmount] = useState('');
  // The money goes back the way it came in unless the owner picks another way.
  const [refundMode, setRefundMode] = useState<Mode>(wasPaidBy && refundModes.includes(wasPaidBy) ? wasPaidBy : (refundModes[0] ?? 'cash'));
  const [newPaidBy, setNewPaidBy] = useState<Mode | null>(wasPaidBy);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  // One id per CHANGE, so a retry after a lost answer gives nothing back twice — and a different change (₹300 after a
  // ₹200 that failed) gets a new id, never the old answer (review #4).
  const keyFor = useRef<{ ask: string; key: string } | null>(null);
  const requestKey = (ask: string) => {
    if (keyFor.current?.ask !== ask) {
      keyFor.current = { ask, key: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `edit-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    }
    return keyFor.current.key;
  };

  const read = readDiscount(amount, kind, totalMinor);
  const discountMinor = read.ok ? read.minor : 0;
  const paidByChanges = newPaidBy !== null && newPaidBy !== wasPaidBy;
  // Less than a rupee left is a free bill, as the server counts it.
  const free = discountMinor > 0 && totalMinor - discountMinor < 100;
  const amountProblem = !read.ok
    ? t(read.problem === 'over' ? 'tooMuch' : 'notANumber', { total: formatMoney(totalMinor) })
    : free && !isOwner
      ? t('onlyOwnerFree')
      : null;
  // A free bill needs the owner's reason; any discount a manager gives needs one too (review 2 #6), as the server asks.
  const reasonNeeded = discountMinor > 0 && (free ? isOwner : !isOwner) && reason.trim() === '';
  const nothing = discountMinor === 0 && !paidByChanges;
  const whyNot = amountProblem ?? (reasonNeeded ? t(free ? 'reasonForFree' : 'reasonForDiscount') : nothing ? t('nothingYet') : null);

  const save = async (acknowledge = false) => {
    if (busy || whyNot) return;
    setBusy(true);
    setError(null);
    try {
      const change = {
        ...(discountMinor > 0 ? { discountMinor, refundMode } : {}),
        ...(paidByChanges ? { paidBy: newPaidBy! } : {}),
      };
      await api.editBill(orderId, {
        ...change,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(acknowledge ? { acknowledgeIssuedDocument: true } : {}),
        idempotencyKey: requestKey(JSON.stringify(change)),
      });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'document_issued') {
        const number = (err.body as { documentNumber?: string } | undefined)?.documentNumber ?? '';
        setIssued(number);
      } else {
        setError(err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : t('failed'));
      }
      setBusy(false);
    }
  };

  const scrimDismiss = useScrimDismiss(onClose, !busy);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad psz-sheet atc-sheet ord-edit-bill" role="dialog" aria-modal="true" aria-label={t('title')} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('title')}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose} disabled={busy}>
            {t('close')}
          </button>
        </div>

        <section className="ord-edit-bill-part" aria-labelledby="ord-edit-bill-discount">
          <h3 id="ord-edit-bill-discount" className="ord-edit-bill-head">
            {t('discountTitle')}
          </h3>
          <div className="pf-chips" role="group" aria-label={t('discountKind')}>
            {(['rupees', 'percent'] as const).map((k) => (
              <button key={k} type="button" className={`pf-chip ${kind === k ? 'pf-chip-on' : ''}`} aria-pressed={kind === k} disabled={busy} onClick={() => setKind(k)}>
                {t(k === 'rupees' ? 'inRupees' : 'inPercent')}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor={AMOUNT_ID}>{kind === 'rupees' ? t('amountRupees') : t('amountPercent')}</label>
            <input
              id={AMOUNT_ID}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              placeholder={kind === 'rupees' ? '200' : '10'}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={amountProblem ? true : undefined}
              aria-describedby={amountProblem ? `${AMOUNT_ID}-err` : `${AMOUNT_ID}-total`}
              disabled={busy}
            />
            {amountProblem ? (
              <span id={`${AMOUNT_ID}-err`} className="field-error">
                {amountProblem}
              </span>
            ) : null}
          </div>
          <p id={`${AMOUNT_ID}-total`} className="ord-edit-bill-total" aria-live="polite">
            {discountMinor > 0 ? t('newTotal', { before: formatMoney(totalMinor), after: formatMoney(totalMinor - discountMinor) }) : t('billNow', { total: formatMoney(totalMinor) })}
          </p>
          {discountMinor > 0 ? (
            <>
              <span className="ord-edit-bill-label" id="ord-edit-bill-back">
                {t('giveBackBy', { amount: formatMoney(discountMinor) })}
              </span>
              <div className="pf-chips" role="radiogroup" aria-labelledby="ord-edit-bill-back">
                {refundModes.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={refundMode === m} className={`pf-chip ${refundMode === m ? 'pf-chip-on' : ''}`} disabled={busy} onClick={() => setRefundMode(m)}>
                    {t(`modes.${m}`)}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </section>

        {/* Owner, 2026-12-26 — only the owner changes how a bill was paid (it moves what the cash drawer expects). */}
        {isOwner ? (
        <section className="ord-edit-bill-part" aria-labelledby="ord-edit-bill-paid">
          <h3 id="ord-edit-bill-paid" className="ord-edit-bill-head">
            {t('paidByTitle')}
          </h3>
          {paidInParts ? (
            <p className="atc-note">{t('paidInParts')}</p>
          ) : (
            <div className="pf-chips" role="radiogroup" aria-labelledby="ord-edit-bill-paid">
              {MODES.map((m) => (
                <button key={m} type="button" role="radio" aria-checked={newPaidBy === m} className={`pf-chip ${newPaidBy === m ? 'pf-chip-on' : ''}`} disabled={busy} onClick={() => setNewPaidBy(m)}>
                  {t(`modes.${m}`)}
                </button>
              ))}
            </div>
          )}
        </section>
        ) : null}

        <div className="field">
          <label htmlFor={REASON_ID}>
            {t('reason')}
            {free || (!isOwner && discountMinor > 0) ? null : <span className="field-optional">{t('optional')}</span>}
          </label>
          <input id={REASON_ID} type="text" value={reason} maxLength={240} autoComplete="off" placeholder={t('reasonExample')} onChange={(e) => setReason(e.target.value)} disabled={busy} />
        </div>

        {issued !== null ? (
          <div className="atc-note ord-edit-bill-issued" role="alert">
            <p>{t('issued', { number: issued })}</p>
            <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>
              {t('saveAnyway')}
            </button>
          </div>
        ) : null}
        {error ? (
          <p className="atc-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="ord-edit-bill-foot">
          {whyNot && !amountProblem ? <span className="ord-edit-bill-why">{whyNot}</span> : null}
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || whyNot !== null || issued !== null}>
            {busy ? t('saving') : t('save')}
          </button>
        </div>
      </div>
    </div>
  );
}
