'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import type { ThrownAway } from '../lib/api-types';
import { isStockRepeat, newRequestKey } from '../lib/request-key';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { batchDate } from './expiry-words';
import { confirmShows, parseThrowQty, soldMeanwhile } from './throw-away-words';

/** One expired batch as the confirm names it. `costMinor` is the whole batch's (qty × cost), when the screen was sent it. */
export interface ThrowAwayBatch {
  id: string;
  name: string;
  size: string | null;
  qty: number;
  expiresOn: string;
  costMinor?: number | null;
  /**
   * Fix pass (review-api-expiry #4) — a batch ON HOLD (a recall) that may still be in date: its number, so the confirm names it and asks
   * why ("Recalled" or "Damaged"). Absent = an expired batch.
   */
  heldBatchNo?: string;
}

/** What happened, for the screen's line under the list ("Thrown away 7 items · ₹1,570", "1 was sold just now", Undo). */
export interface ThrowAwayOutcome {
  result: ThrownAway;
  /** Units the screen showed when the owner confirmed. */
  shown: number;
  sold: number;
}

/**
 * Jira GRW-787 — the ONE confirm "Throw away" asks (UX: one confirm, not two): a single expired batch (with "How many", all of it unless
 * changed — part of a batch is allowed), or every expired batch the list shows ("Throw away all expired (12 items)"). The loss at cost
 * is said when the screen was sent the cost. One request id per opened confirm (NFR-09), kept across its retries. A refusal stays in
 * the dialog in plain words; nothing is half-done (the API writes all of it or none).
 */
export function ThrowAwayDialog({
  batch,
  all,
  onClose,
  onDone,
}: {
  /** One batch… */
  batch?: ThrowAwayBatch;
  /** …or every expired batch at this branch: how many units and (when sent) what they cost. */
  all?: { location: string; units: number; costMinor?: number | null };
  onClose: () => void;
  /** Done; null = an earlier tap already did it (the screen reads again). */
  onDone: (outcome: ThrowAwayOutcome | null) => void;
}) {
  const t = useTranslations('products.throwAway');
  const locale = useLocale();
  const [qtyText, setQtyText] = useState('');
  const [heldReason, setHeldReason] = useState<'recalled' | 'damaged'>('recalled');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestKey = useRef(newRequestKey());

  const confirm = async () => {
    if (busy) return;
    const shown = batch ? parseThrowQty(qtyText, batch.qty) : (all?.units ?? 0);
    if (shown === 'bad') {
      setError(t('badQty', { n: batch?.qty ?? 0 }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.throwAwayBatches(
        batch
          ? { batchIds: [batch.id], qty: shown, idempotencyKey: requestKey.current, ...(batch.heldBatchNo !== undefined ? { reason: heldReason } : {}) }
          : { allExpired: true, location: all!.location, idempotencyKey: requestKey.current },
      );
      onDone({ result, shown, sold: soldMeanwhile(shown, result.units) });
    } catch (err) {
      if (isStockRepeat(err)) return onDone(null);
      if (err instanceof ApiError && err.status < 500) {
        setError(err.code === 'not_expired' ? t('notExpired') : err.message);
        // Refused: nothing was written, so the next tap is a new request.
        requestKey.current = newRequestKey();
      } else {
        setError(t('failed'));
      }
    } finally {
      setBusy(false);
    }
  };

  // Fix pass — the confirm names what "How many" says, and the loss for that many (not the whole batch's).
  const one = batch ? confirmShows(qtyText, batch.qty, batch.costMinor) : null;
  const cost = one ? one.costMinor : all?.costMinor;
  const named = batch ? (batch.size ? `${batch.name} · ${batch.size}` : batch.name) : '';
  const body = batch
    ? batch.heldBatchNo !== undefined
      ? t('confirmHeld', { name: named, n: one!.n, batch: batch.heldBatchNo })
      : t('confirmOne', { name: named, n: one!.n, date: batchDate(batch.expiresOn, locale) })
    : t('confirmAll', { n: all?.units ?? 0 });
  return (
    <ConfirmDialog
      title={t('confirmTitle')}
      body={body}
      detail={typeof cost === 'number' && cost > 0 ? t('confirmValue', { amount: formatMoney(cost, 'INR', locale) }) : undefined}
      confirmLabel={t('confirm')}
      cancelLabel={t('keep')}
      tone="danger"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      {batch && batch.heldBatchNo !== undefined ? (
        <fieldset className="tha-why">
          <legend className="field-hint">{t('whyHeld')}</legend>
          {(['recalled', 'damaged'] as const).map((r) => (
            <label key={r} className="tha-why-option">
              <input type="radio" name="tha-why" value={r} checked={heldReason === r} disabled={busy} onChange={() => setHeldReason(r)} />
              <span>{t(r === 'recalled' ? 'whyRecalled' : 'whyDamaged')}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {batch && batch.qty > 1 ? (
        <label className="exp-field tha-qty">
          <span className="field-hint">{t('howMany', { n: batch.qty })}</span>
          <input
            className="prd-input"
            inputMode="numeric"
            placeholder={String(batch.qty)}
            value={qtyText}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setQtyText(e.target.value.replace(/[^\d]/g, '').slice(0, 7))}
          />
        </label>
      ) : null}
    </ConfirmDialog>
  );
}

/**
 * The note's React key: one per throw-away, so a second throw-away starts a fresh note (its own Undo, not the last one's "Put back").
 * Nothing written ("nothing to throw away") has no id; each such outcome is its own object, keyed by what it said.
 */
let blankSeq = 0;
const blankKeys = new WeakMap<ThrowAwayOutcome, string>();
export function noteKey(o: ThrowAwayOutcome): string {
  const first = o.result.throwAways[0]?.id;
  if (first) return first;
  if (!blankKeys.has(o)) blankKeys.set(o, `none-${++blankSeq}`);
  return blankKeys.get(o)!;
}

/**
 * Jira GRW-787 — what the last throw-away did, under the list: how many and the loss at cost, what was sold meanwhile (AC-03), or that
 * there was nothing to do; and the owner's Undo the same day (BR-03), which puts each unit back in its batch.
 */
export function ThrowAwayNote({ outcome, isOwner, onChanged }: { outcome: ThrowAwayOutcome; isOwner: boolean; onChanged: () => void }) {
  const t = useTranslations('products.throwAway');
  const locale = useLocale();
  const [state, setState] = useState<'idle' | 'busy' | 'undone' | 'failed'>('idle');
  const [error, setError] = useState<string | null>(null);
  /** NFR-09 — one request id per throw-away being put back, kept across retries of this note's Undo. */
  const keys = useRef(new Map<string, string>());
  const keyFor = (id: string) => {
    if (!keys.current.has(id)) keys.current.set(id, newRequestKey());
    return keys.current.get(id)!;
  };
  const { result, sold } = outcome;

  const undo = async () => {
    if (state === 'busy') return;
    setState('busy');
    setError(null);
    try {
      // One throw-away per branch it reached; each is put back in turn.
      for (const ta of result.throwAways) await api.undoThrowAway(ta.id, keyFor(ta.id));
      setState('undone');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('failed'));
      setState('failed');
      onChanged();
    }
  };

  if (result.units === 0) {
    return (
      <p className="tha-note" role="status">
        {sold > 0 ? t('allSold', { n: sold }) : t('nothing')}
      </p>
    );
  }
  if (state === 'undone') {
    return (
      <p className="tha-note" role="status">
        {t('undone', { n: result.units })}
      </p>
    );
  }
  return (
    <div className="tha-note" role="status">
      <p>
        <span className="tha-done">
          {typeof result.valueMinor === 'number' && result.valueMinor > 0
            ? t('doneValue', { n: result.units, amount: formatMoney(result.valueMinor, 'INR', locale) })
            : t('done', { n: result.units })}
        </span>
        {sold > 0 ? <span className="tha-sold"> · {t('soldMeanwhile', { n: sold })}</span> : null}
      </p>
      {isOwner ? (
        <button type="button" className="btn btn-ghost tha-undo" disabled={state === 'busy'} onClick={() => void undo()}>
          {state === 'busy' ? t('undoing') : t('undo')}
        </button>
      ) : null}
      {error ? (
        <p className="sheet-foot-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
