'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import type { Product, TillSize } from '../../lib/api-types';
import { useAreas } from '../../components/SessionProvider';
import { ProductPhoto } from '../../components/ProductPhoto';
import { IconMinus, IconPlus, IconTrash } from '../../components/icons';
import { canAddSize, hasSizes } from '../../lib/till-sizes';
import { lineKey, lineMinor, onePrice, type BillLine } from './BillCard';

/**
 * Rich itemized bill rows for the desktop product-only POS terminal (`/pos`, `/orders/new`, `/products/sell`):
 * shows each product's visual thumbnail, title, SKU/size subtitle, clickable line price, `[ − n + ]` stepper,
 * and a single-click line delete button.
 */
export function PosBillRows({
  lines,
  products,
  listMinor,
  totalMinor,
  full,
  onLess,
  onMore,
  onClearLine,
  onEditPrice,
  offLabel,
  noteFor,
  offline = false,
}: {
  /** Jira GRW-785 — the message under a row whose next unit is past its date ("Only 3 in date — 2 expired on 2 Dec"). */
  noteFor?: (key: string) => ReactNode;
  /** Owner, 2026-11-15 — "Discount 10%" when the counter gave a percentage; absent says "Discount". */
  offLabel?: string;
  lines: readonly BillLine[];
  products: readonly Product[];
  listMinor: number;
  totalMinor: number;
  full: boolean;
  onLess: (key: string) => void;
  /** Jira GRW-712 — `line`: the row's own line, so "+" repeats its size and add-ons exactly (FR-05). */
  onMore: (p: Product, size?: TillSize, line?: BillLine) => void;
  onClearLine: (key: string) => void;
  onEditPrice?: (key: string) => void;
  /** Jira GRW-804 (FR-2) — a shop's till with no internet: "+" past the count asks whether the piece is in the cashier's hand. */
  offline?: boolean;
}) {
  const t = useTranslations('payFlow');
  const counted = useAreas().stock;
  const productById = new Map(products.map((p) => [p.id, p]));

  const rows: Array<{
    key: string;
    name: string;
    count: number;
    minor: number;
    list: number;
    product?: Product;
    size?: TillSize;
    line: BillLine;
    /** Owner, 2026-12-29 — every piece of the row is one price (`onePrice`): only then is there a "₹140 × 2" to write. */
    even: boolean;
  }> = [];

  for (const l of lines) {
    const key = lineKey(l);
    const same = rows.find((r) => r.key === key);
    if (same) {
      same.count += 1;
      same.minor += lineMinor(l);
      same.list += l.priceMinor;
      same.even = same.even && onePrice([same.line, l]);
    } else {
      const product = l.product ? productById.get(l.product.id) : undefined;
      const size = product && l.product?.variantId && hasSizes(product)
        ? product.sizes?.find((s) => s.id === l.product?.variantId)
        : undefined;
      rows.push({
        key,
        name: l.name,
        count: 1,
        minor: lineMinor(l),
        list: l.priceMinor,
        product,
        size,
        line: l,
        even: true,
      });
    }
  }

  const offMinor = listMinor - totalMinor;
  const money = (minor: number) => formatMoney(String(minor));

  return (
    <>
      <ul className="pf-bill-lines pos-bill-lines">
        {rows.map((r) => {
          const p = r.product;
          const canAddMore = p
            ? r.size
              ? !full && (offline || canAddSize(r.size, r.count, counted))
              : !full && (offline || !counted || p.stock > r.count)
            : false;
          const metaParts: string[] = [];
          // A piece's price × how many — said only when every piece is that price, so the line always multiplies out to the row.
          if (r.count > 1 && r.even) metaParts.push(`${money(Math.round(r.minor / r.count))} × ${r.count}`);
          if (p?.sku) metaParts.push(`SKU: ${p.sku}`);

          return (
            <li key={r.key} className="pos-bill-item">
              {p ? <ProductPhoto className="pos-bill-thumb" product={p} /> : null}
              <div className="pos-bill-item-body">
                <span className="pos-bill-item-name" title={r.name}>
                  {r.name}
                </span>
                {metaParts.length > 0 ? <span className="pos-bill-item-sub">{metaParts.join(' · ')}</span> : null}
              </div>
              <div className="pos-bill-item-ctrl">
                <span className="pos-bill-stepper" role="group" aria-label={t('onBill', { count: r.count })}>
                  <button
                    type="button"
                    className="pos-step-btn"
                    aria-label={t('oneLess', { name: r.name })}
                    onClick={() => onLess(r.key)}
                  >
                    <IconMinus />
                  </button>
                  <span className="pos-step-val" aria-live="polite">
                    {r.count}
                  </span>
                  {p ? (
                    <button
                      type="button"
                      className="pos-step-btn"
                      aria-label={t('oneMore', { name: r.name })}
                      onClick={() => onMore(p, r.size, r.line)}
                      disabled={!canAddMore}
                    >
                      <IconPlus />
                    </button>
                  ) : null}
                </span>
                {onEditPrice ? (
                  <button
                    type="button"
                    className="pf-bill-amount pf-bill-amount-tap pos-bill-item-amt"
                    aria-label={t(r.count > 1 && (r.even || r.line.product) ? 'desk.priceForOne' : 'desk.priceFor', { name: r.name })}
                    onClick={() => onEditPrice(r.key)}
                  >
                    {r.minor !== r.list ? <s className="pf-bill-was">{money(r.list)}</s> : null}
                    {money(r.minor)}
                  </button>
                ) : (
                  <span className="pf-bill-amount pos-bill-item-amt">{money(r.minor)}</span>
                )}
                <button
                  type="button"
                  className="pos-bill-del"
                  aria-label={t('desk.removeLine', { name: r.name })}
                  onClick={() => onClearLine(r.key)}
                >
                  <IconTrash />
                </button>
              </div>
              {noteFor ? noteFor(r.key) : null}
            </li>
          );
        })}
      </ul>

      <dl className="pf-bill-sums pos-bill-sums">
        <div>
          <dt>{t('desk.subtotalUnits', { count: lines.length })}</dt>
          <dd>{money(listMinor)}</dd>
        </div>
        {offMinor !== 0 ? (
          <div className={offMinor > 0 ? 'pf-bill-off' : undefined}>
            <dt>{offLabel && offMinor > 0 ? offLabel : offMinor > 0 ? t('billOff') : t('billExtra')}</dt>
            <dd>
              {offMinor > 0 ? '−' : '+'}
              {money(Math.abs(offMinor))}
            </dd>
          </div>
        ) : null}
        <div className="pf-bill-total">
          <dt>{t('total')}</dt>
          <dd>{money(totalMinor)}</dd>
        </div>
      </dl>
    </>
  );
}
