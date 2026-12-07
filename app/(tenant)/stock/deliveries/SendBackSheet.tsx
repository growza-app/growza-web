'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useBackCloses } from '../../lib/back-closes';
import { autoFocusField } from '../../../shared/a11y/soft-keyboard';
import { api, ApiError, formatMoney } from '../../lib/api';
import type { DeliveryDetail, SendBack, SendBackReason } from '../../lib/api-types';
import { isStockRepeat, newRequestKey } from '../../lib/request-key';
import { checkSendBack, sendBackLimit } from './send-back-text';

const REASONS: readonly SendBackReason[] = ['damaged', 'wrong_item', 'expired', 'other'];

export interface SendBackDone {
  sendBack: SendBack;
  delivery: DeliveryDetail;
  supplier: { id: string; name: string; phone: string | null };
  creditMinor: number;
  balanceMinor: number;
}

/**
 * Jira GRW-781 — Send back: from a delivery, how many of each line go back (up to what came less what already went back, and what
 * is on the shelf), and why — Damaged · Wrong item · Expired · Other (with a few words). One request id per opened sheet, so a
 * double tap sends back once (NFR-09). A refusal is said under its line in plain words ("Up to 4 from this delivery", "Only 1 on
 * the shelf"); nothing is written until the API says yes.
 */
export function SendBackSheet({
  delivery,
  onClose,
  onDone,
  start,
}: {
  delivery: DeliveryDetail;
  onClose: () => void;
  /** Jira GRW-787 — opened from the Stock list's Expired row: that line first (focused), the reason Expired. */
  start?: { lineId: string; reason: SendBackReason };
  /** Sent back; null = an earlier tap already sent it (the page reads the delivery again). */
  onDone: (done: SendBackDone | null) => void;
}) {
  const t = useTranslations('buying.sendBack');
  const locale = useLocale();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<SendBackReason>(start?.reason ?? 'damaged');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ lineId: string | null; field: string | null; text: string } | null>(null);
  const [requestId, setRequestId] = useState(newRequestKey);
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, { onClose: busy ? undefined : onClose });
  // QA round 3 (#8) — the phone's Back closes the sheet, not the page.
  useBackCloses(busy ? undefined : onClose);
  const lineName = (l: { name: string; sizeLabel: string | null }) => (l.sizeLabel ? `${l.name} — ${l.sizeLabel}` : l.name);

  const save = async () => {
    if (busy) return;
    setError(null);
    const check = checkSendBack(delivery.lines, typed);
    if (!check.ok) {
      if (check.problem === 'nothing_chosen') return setError({ lineId: null, field: 'lines', text: t('nothingChosen') });
      if (check.problem === 'bad_qty') return setError({ lineId: check.lineId, field: 'lines', text: t('badQty') });
      if (check.problem === 'over_brought') return setError({ lineId: check.lineId, field: 'lines', text: t('upTo', { n: check.limit }) });
      return setError({ lineId: check.lineId, field: 'lines', text: t('onShelf', { n: check.onShelf }) });
    }
    if (reason === 'other' && note.trim() === '') return setError({ lineId: null, field: 'note', text: t('noteNeeded') });
    setBusy(true);
    try {
      const done = await api.sendBack(delivery.id, { reason, note: note.trim() || null, lines: check.lines, idempotencyKey: requestId });
      onDone(done);
    } catch (err) {
      if (isStockRepeat(err)) return onDone(null);
      if (err instanceof ApiError && err.status < 500) {
        const body = err.body as { limit?: number; onShelf?: number; name?: string } | undefined;
        // The refusal names its product; say it under that line when one matches.
        const line = body?.name ? delivery.lines.find((l) => lineName(l) === body.name) : undefined;
        const text =
          err.code === 'over_brought' && typeof body?.limit === 'number'
            ? t('upTo', { n: body.limit })
            : err.code === 'over_shelf' && typeof body?.onShelf === 'number'
              ? t('onShelf', { n: body.onShelf })
              : err.code === 'note_needed'
                ? t('noteNeeded')
                : err.code === 'no_supplier'
                  ? t('noSupplier')
                  : err.message;
        setError({ lineId: line?.id ?? null, field: err.field ?? null, text });
        // Refused: nothing was saved, so the next tap is a new send-back.
        setRequestId(newRequestKey());
      } else {
        setError({ lineId: null, field: null, text: t('saveFailed') });
      }
    } finally {
      setBusy(false);
    }
  };

  const title = t('title', { name: delivery.supplierName ?? '' });
  const generalError = error && error.lineId === null && error.field !== 'note' ? error.text : null;
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div ref={sheetRef} className="modal sheet prd-sheet ks-sheet sbk-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="sheet-head-cancel" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </button>
          <span className="sheet-head-title">{title}</span>
          <span className="prd-head-spacer" aria-hidden="true" />
        </div>
        <div className="sheet-body prd-form-body">
          <p className="ks-hint">{t('hint')}</p>
          <ul className="sbk-lines" aria-label={t('lines')}>
            {delivery.lines.map((l) => {
              const limit = sendBackLimit(l);
              const id = `sbk-${l.id}`;
              const lineError = error?.lineId === l.id ? error.text : null;
              return (
                <li key={l.id} className="sbk-line">
                  <label className="sbk-line-name" htmlFor={id}>
                    <span className="ks-name">{l.name}</span>
                    <span className="ks-meta">
                      {[
                        l.sizeLabel ? t('size', { size: l.sizeLabel }) : null,
                        t('came', { n: l.qty }),
                        l.sentBack ? t('alreadyBack', { n: l.sentBack }) : null,
                        t('shelf', { n: l.stock }),
                        typeof l.priceMinor === 'number' ? t('each', { amount: formatMoney(l.priceMinor, 'INR', locale) }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </label>
                  {limit > 0 ? (
                    <input
                      id={id}
                      className="prd-input ks-field sbk-qty"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="0"
                      maxLength={7}
                      value={typed[l.id] ?? ''}
                      autoFocus={start?.lineId === l.id ? autoFocusField() : undefined}
                      aria-invalid={Boolean(lineError) || undefined}
                      aria-describedby={lineError ? `${id}-err` : undefined}
                      onChange={(e) => setTyped((cur) => ({ ...cur, [l.id]: e.target.value }))}
                    />
                  ) : (
                    <span className="ks-meta sbk-all-back">{t('allBack')}</span>
                  )}
                  {lineError ? (
                    <span id={`${id}-err`} className="dlv-field-error sbk-line-error" role="alert">
                      {lineError}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <div className="prd-field" role="group" aria-label={t('reason')}>
            <span className="prd-field-label">{t('reason')}</span>
            <div className="pay-modes sbk-reasons">
              {REASONS.map((r) => (
                <button key={r} type="button" className="btn btn-ghost pay-mode" aria-pressed={reason === r} onClick={() => setReason(r)}>
                  {t(`reasons.${r}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="prd-field">
            <label className="prd-field-label" htmlFor="sbk-note">
              {t('note')} {reason === 'other' ? null : <span className="ks-hint">({t('optional')})</span>}
            </label>
            <input
              id="sbk-note"
              className="prd-input ks-field"
              maxLength={200}
              placeholder={t('notePh')}
              value={note}
              aria-invalid={error?.field === 'note' || undefined}
              onChange={(e) => setNote(e.target.value)}
            />
            {error?.field === 'note' ? (
              <span className="dlv-field-error" role="alert">
                {error.text}
              </span>
            ) : null}
          </div>
          <p className="ks-hint">{t('moneyHint')}</p>
          {generalError ? (
            <div role="alert" className="sheet-foot sheet-foot-error">
              {generalError}
            </div>
          ) : null}
        </div>
        <div className="prd-sheet-footer">
          <button type="button" className="btn prd-footer-save" disabled={busy} onClick={() => void save()}>
            {busy ? t('saving') : t('send')}
          </button>
        </div>
      </div>
    </div>
  );
}
