'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';
import { formatMoney } from '../../lib/api';
import { useBillOffers, type OffersAsk } from '../../lib/use-bill-offers';
import { discountFrom, putInWhole, QUICK_PERCENTS, typedOver, type DiscountKind } from './bill-discount';

/**
 * Owner, 2026-11-15 — Discount on the whole bill: a percentage or an amount, with 5 · 10 · 15 · 20% a tap away.
 *
 * The same sheet as the total's keypad (`pf-keypad`), so it opens where the counter already looks. It shows what the
 * bill comes to before anything is applied — "−₹38 · Total ₹342" — because a percentage is the one figure at a
 * counter nobody should have to work out in their head.
 */
export function DiscountSheet({
  ownerOnlyFree = false,
  listMinor,
  offersMinor = 0,
  current,
  askFor,
  onApply,
  onRemove,
  onClose,
}: {
  /**
   * Jira GRW-725 — true for anyone but the owner: a discount of the whole bill is refused here, in words, rather than
   * applied and then refused at Pay. The owner may apply it, and is asked why beside the discount.
   */
  ownerOnlyFree?: boolean;
  /** What the bill comes to before any discount. */
  listMinor: number;
  /**
   * Jira GRW-801 (BR-1) — what the buy-get offers take off it at its row prices. The discount comes after them: a % is a % of what is left,
   * and no discount is more than that (10% off two drinks of ₹500, buy 1 get 1, is ₹50).
   */
  offersMinor?: number;
  /** The discount on the bill now, if there is one: its percentage when it was given as one. */
  current: { pct: number | null; offMinor: number } | null;
  /**
   * QA, 2026-12-29 — GST is added on top of this bill: what to ask the server for the amount to be taken with a discount of `offMinor`.
   * The sheet said "Total ₹719.10" and ₹805.39 was taken. Absent where prices include their GST.
   */
  askFor?: (offMinor: number) => OffersAsk;
  onApply: (offMinor: number, pct: number | null) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('payFlow.discount');
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose, initialFocus: 'container' });
  const scrimDismiss = useScrimDismiss(onClose);
  const [kind, setKind] = useState<DiscountKind>(current && current.pct === null ? 'amount' : 'pct');
  const [typed, setTyped] = useState(current ? (current.pct !== null ? String(current.pct) : String(current.offMinor / 100)) : '');
  // QA, 2026-12-29 — a figure put here for the person (the discount there now, a % tapped): their first digit replaces it.
  const [filledIn, setFilledIn] = useState(current !== null);
  const fill = (next: string, forThem: boolean) => {
    setTyped(next);
    setFilledIn(forThem);
  };
  const money = (minor: number) => formatMoney(String(minor));
  const leftMinor = Math.max(0, listMinor - offersMinor);
  const result = discountFrom(kind, typed, leftMinor);
  // Jira GRW-725 — the whole bill off is the owner's.
  const wholeBillRefused = ownerOnlyFree && 'offMinor' in result && leftMinor > 0 && result.offMinor >= leftMinor;
  const ok = 'offMinor' in result && !wholeBillRefused;
  const offNow = 'offMinor' in result ? result.offMinor : 0;
  const withGst = useBillOffers(askFor ? askFor(offNow) : null).dueMinor;

  const apply = () => {
    if (!ok) return;
    onApply(result.offMinor, kind === 'pct' ? Number(typed) : null);
  };

  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pf-discount" role="dialog" aria-modal="true" aria-label={t('title')} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('title')}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {t('close')}
          </button>
        </div>

        <div className="pf-discount-kind" role="radiogroup" aria-label={t('kind')}>
          {(['pct', 'amount'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={kind === k ? 'is-on' : ''}
              onClick={() => {
                setKind(k);
                fill('', false);
              }}
            >
              {k === 'pct' ? t('percent') : t('amount')}
            </button>
          ))}
        </div>

        {kind === 'pct' ? (
          <div className="pf-discount-quick">
            {QUICK_PERCENTS.map((p) => (
              <button key={p} type="button" className={typed === String(p) ? 'is-on' : ''} onClick={() => fill(String(p), true)}>
                {t('pctChip', { pct: p })}
              </button>
            ))}
          </div>
        ) : null}

        <label className="pf-discount-field">
          <span>{kind === 'pct' ? t('typePercent') : t('typeAmount')}</span>
          <span className="pf-discount-input">
            {kind === 'amount' ? <span aria-hidden="true">₹</span> : null}
            <input
              type="text"
              inputMode={kind === 'pct' ? 'decimal' : 'numeric'}
              autoComplete="off"
              value={typed}
              onChange={(e) => {
                const next = e.target.value.replace(/[^0-9.]/g, '');
                if (next === typed) return;
                fill(filledIn && !putInWhole(e.nativeEvent as InputEvent) ? typedOver(typed, next) : next, false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') apply();
              }}
            />
            {kind === 'pct' ? <span aria-hidden="true">%</span> : null}
          </span>
        </label>

        <p className={`pf-discount-preview${wholeBillRefused || (!ok && 'problem' in result && result.problem !== 'empty') ? ' is-bad' : ''}`} role="status">
          {wholeBillRefused
            ? t('ownerOnly')
            : 'offMinor' in result
            ? t(askFor && withGst === null ? 'previewPlusGst' : 'preview', { off: money(result.offMinor), total: money(withGst ?? leftMinor - result.offMinor) })
            : result.problem === 'tooBig'
              ? kind === 'pct'
                ? t('tooBigPct')
                : t('tooBigAmount', { bill: money(leftMinor) })
              : result.problem === 'notWhole'
                ? t('wholeRupees')
                : t(askFor && withGst === null ? 'billIsPlusGst' : 'billIs', { bill: money(withGst ?? leftMinor) })}
        </p>

        <div className="pf-discount-actions">
          {current ? (
            <button type="button" className="btn btn-ghost" onClick={onRemove}>
              {t('remove')}
            </button>
          ) : null}
          <button type="button" className="btn" disabled={!ok} onClick={apply}>
            {t('apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
