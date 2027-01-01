'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef, type ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useDialog } from '../../../shared/a11y/useDialog';
import { IconCheck, IconMinus } from '../../components/icons';
import { productLineKey, type QuickItem } from '../../lib/till-sizes';
import { paidAheadDay } from '../../lib/paid-ahead';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';

/** One line of the bill: one leg of the visit, as `POST /counter-sales` takes them. */
export interface BillLine {
  serviceId: string;
  name: string;
  priceMinor: number;
  /**
   * Jira GRW-572 — the package this line is a leg of, when it is one. Its legs are sent as the service lines
   * the route takes (each with its share of the package price) plus the `offerId`; on the bill they read as
   * ONE row at the package price, and taking that row off takes every leg with it.
   */
  /** `key` — owner, 2026-10-15: one per package ON THE BILL, so the same package rung up twice is two rows. */
  pkg?: { id: string; key: string; title: string; priceMinor: number };
  /** Owner, 2026-10-14 — what this line is charged at when the desk typed a price for it; absent means the list price. */
  paidMinor?: number;
  /**
   * Owner, 2026-10-14 — a product on the bill (migration 0115). One line per unit, like a service rung up twice,
   * so the same count and − work; `serviceId` is '' and the line goes to the route as `products`, grouped by id.
   */
  /** Jira GRW-599 — `variantId` when the line is one size of a product that has sizes: the count and the bill line are that size's. */
  /** Jira GRW-712 — `addons`: the add-on options chosen; the line's name and price already include them. */
  /**
   * Jira GRW-804 — `handCounted`: with no internet the till showed none left and the cashier said the piece was in their hand (FR-2).
   * `quick`: a barcode the till did not know, sold by what was typed (FR-5); its `id` is the row's own (`quick-…`).
   */
  product?: { id: string; variantId?: string; addons?: string[]; handCounted?: true; quick?: QuickItem };
  /** Jira GRW-806 (review F2) — a booked leg paid for ahead on an earlier visit: ₹0 here, its price not typed, and "Paid on 1 Jan: ₹1,200". */
  prepaid?: { minor: number; at: string };
}

/** The bill row's key: a service id, a package id, or `p:` + a product id. */
export const lineKey = (l: BillLine): string => (l.pkg ? l.pkg.key : l.product ? productLineKey(l.product.id, l.product.variantId, l.product.addons) : l.serviceId);

/** How many things are on the bill, as its rows say: a package is one, with every service in it (QA 2026-12-29, F9); a row of ×2 is two. */
export const itemsOnBill = (lines: ReadonlyArray<{ pkg?: { key: string } }>): number => lines.filter((l) => !l.pkg).length + new Set(lines.flatMap((l) => (l.pkg ? [l.pkg.key] : []))).size;

/** What a line is worth before the whole-bill total is typed over: its typed price, else its list price. */
export const lineMinor = (l: BillLine): number => l.paidMinor ?? l.priceMinor;

/**
 * Owner, 2026-12-29 — are these pieces of one row all one price now, and for a service one list price too? Then the row may
 * say "₹140 × 2". A SERVICE row that is not (a booked ₹300 Haircut beside a ₹500 one) is priced as a whole; a product row
 * is always priced by the piece — see `row-price.ts`.
 */
export const onePrice = (pieces: readonly BillLine[]): boolean => pieces.every((l) => (l.product || l.priceMinor === pieces[0]!.priceMinor) && lineMinor(l) === lineMinor(pieces[0]!));

/**
 * What is on the bill, in full (owner, 2026-10-10).
 *
 * The tray shows one figure, and when that figure has been changed by hand it is the only thing on screen that
 * knows. This card is the itemised answer: every service with how many of it and what it lists at, what they add
 * up to, what is coming off, and the amount actually being taken. Each row can lose one from here, so a mistake
 * spotted while reading the bill is fixed where it is seen rather than back among the tiles.
 */
export function BillCard({
  lines,
  listMinor,
  totalMinor,
  dueMinor,
  onLess,
  onClose,
  onPrice,
  offLabel,
  noteFor,
}: {
  /** Owner, 2026-11-15 — "Discount 10%" when the counter gave a percentage; absent says "Discount". */
  offLabel?: string;
  /** Jira GRW-785 — the message under a row whose next unit is past its date. */
  noteFor?: (key: string) => ReactNode;
  lines: readonly BillLine[];
  /** What the services list at, before anything was changed by hand. */
  listMinor: number;
  /** What is being taken — the list price, or the figure typed over it. */
  totalMinor: number;
  /** QA, 2026-12-29 — what will be taken, when GST is added on top of the total. Absent: the total is. */
  dueMinor?: number;
  /** The row's key: a service id, or a package id (which takes every leg off). */
  onLess: (key: string) => void;
  onClose: () => void;
  /** Tapping a row's amount asks for a price for that row. Absent: the amount is plain text. */
  onPrice?: (key: string) => void;
}) {
  const t = useTranslations('payFlow');
  const nv = useNewVisitCopy();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose, initialFocus: 'container' });

  // A tap on the dimmed area closes it, as every other sheet in the app does (`sheet-backdrop`).
  // A tap beside the card closes it and presses nothing underneath (owner, 2026-10-28).
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pf-bill" role="dialog" aria-modal="true" aria-label={t('billTitle')} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('billTitle')}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {nv.close}
          </button>
        </div>
        <BillRows lines={lines} listMinor={listMinor} totalMinor={totalMinor} dueMinor={dueMinor} onLess={onLess} onPrice={onPrice} offLabel={offLabel} noteFor={noteFor} />
      </div>
    </div>
  );
}

/**
 * Jira GRW-572 — the rows and the sums on their own, so the wide till can show the bill in its right-hand
 * panel all the time instead of behind a tap. The card above is this inside a dialog.
 */
export function BillRows({
  lines,
  listMinor,
  totalMinor,
  dueMinor,
  onLess,
  onPrice,
  offLabel,
  noteFor,
}: {
  offLabel?: string;
  lines: readonly BillLine[];
  listMinor: number;
  totalMinor: number;
  dueMinor?: number;
  onLess: (key: string) => void;
  onPrice?: (key: string) => void;
  /** Jira GRW-785 — the message under a row whose next unit is past its date. */
  noteFor?: (key: string) => ReactNode;
}) {
  const t = useTranslations('payFlow');
  const locale = useLocale();
  // Same service rung up twice is one row with a count, as the receipt groups it. A package is one row too.
  // `minor` is what the row is charged; `list` what it would be at list prices, shown struck through when they differ.
  // `even` — every piece of the row is one price (`onePrice`). The price typed for it is then "the price of one"; a product row's always is.
  const rows: Array<{ key: string; name: string; count: number; minor: number; list: number; sub?: string; first: BillLine; even: boolean }> = [];
  for (const l of lines) {
    if (l.pkg) {
      const same = rows.find((r) => r.key === l.pkg!.key);
      if (same) same.sub = [same.sub, l.name].filter(Boolean).join(', ');
      else rows.push({ key: l.pkg.key, name: l.pkg.title, count: 1, minor: l.pkg.priceMinor, list: l.pkg.priceMinor, sub: l.name, first: l, even: true });
      continue;
    }
    const key = lineKey(l);
    const same = rows.find((r) => r.key === key);
    if (same) {
      same.count += 1;
      same.minor += lineMinor(l);
      same.list += l.priceMinor;
      same.even = same.even && onePrice([same.first, l]);
    } else rows.push({ key, name: l.name, count: 1, minor: lineMinor(l), list: l.priceMinor, first: l, even: true });
  }
  const offMinor = listMinor - totalMinor;
  const money = (minor: number) => formatMoney(String(minor));

  return (
    <>
        <ul className="pf-bill-lines">
          {rows.map((r) => (
            <li key={r.key} className="pf-bill-line">
              <span className="pf-bill-name">
                {r.name}
                {/* QA, 2026-12-29 — "₹100 × 3", as the wide till's row (`PosBillRows`): one piece's price, seen. Only when every piece is that price. */}
                {r.count > 1 && r.even ? <span className="pf-bill-each">{`${money(Math.round(r.minor / r.count))} × ${r.count}`}</span> : null}
                {r.count > 1 && !r.even ? <span className="pf-bill-times"> × {r.count}</span> : null}
                {r.sub ? <span className="pf-bill-sub">{r.sub}</span> : null}
                {r.first.prepaid ? (
                  <span className="pf-bill-prepaid">
                    <IconCheck />
                    {t('paidAhead', { day: paidAheadDay(r.first.prepaid.at, locale), amount: money(r.first.prepaid.minor) })}
                  </span>
                ) : null}
              </span>
              {onPrice && !(r.first.prepaid && r.first.priceMinor === 0) ? (
                <button type="button" className="pf-bill-amount pf-bill-amount-tap" aria-label={t(r.count > 1 && (r.even || r.first.product) ? 'desk.priceForOne' : 'desk.priceFor', { name: r.name })} onClick={() => onPrice(r.key)}>
                  {r.minor !== r.list ? <s className="pf-bill-was">{money(r.list)}</s> : null}
                  {money(r.minor)}
                </button>
              ) : (
                <span className="pf-bill-amount">{money(r.minor)}</span>
              )}
              <button type="button" className="pf-bill-less" aria-label={t('oneLess', { name: r.name })} onClick={() => onLess(r.key)}>
                <IconMinus />
              </button>
              {noteFor ? noteFor(r.key) : null}
            </li>
          ))}
        </ul>

        <dl className="pf-bill-sums">
          {offMinor !== 0 ? (
            <>
              <div>
                <dt>{t('billList')}</dt>
                <dd>{money(listMinor)}</dd>
              </div>
              {/* Off the list price, or added to it — a desk may round a bill up as readily as down. */}
              <div className={offMinor > 0 ? 'pf-bill-off' : undefined}>
                <dt>{offLabel && offMinor > 0 ? offLabel : offMinor > 0 ? t('billOff') : t('billExtra')}</dt>
                <dd>
                  {offMinor > 0 ? '−' : '+'}
                  {money(Math.abs(offMinor))}
                </dd>
              </div>
            </>
          ) : null}
          <div className="pf-bill-total">
            <dt>{t('total')}</dt>
            <dd>{money(totalMinor)}</dd>
          </div>
          {dueMinor !== undefined ? (
            <div className="pf-bill-total">
              <dt>
                {t('toPay')} · {t('withGst')}
              </dt>
              <dd>{money(dueMinor)}</dd>
            </div>
          ) : null}
        </dl>
    </>
  );
}
