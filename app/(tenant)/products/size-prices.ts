import type { Size } from '../lib/api-types';
import { norm } from './[id]/sizes/grid-model';

/**
 * Owner, 26 Dec 2026 — "two boxes on every size, Same price and Same cost: confusing". The Set up sizes table now holds
 * sizes and counts only; a size that sells for more is set on the product's Pricing & stock, under Sell price, behind
 * "Some sizes sell for more?". Plain data and pure functions; ProductSheet draws them and sends what changed.
 *
 * A size's price of null means "the product's price" — the till charges the Sell price — so a box left at the Sell price
 * saves null, and a later change of the Sell price carries those sizes with it. A size's own cost is the same rule; a
 * delivery sets it by itself (average cost), so it is shown, and typed only through "Correct bought for".
 */

/** One line of the list: a size (every colour of it at one price), or one size and colour where its colours differ. */
export interface PriceRow {
  key: string;
  label: string;
  variantIds: string[];
  /** The row's own price in paise, or null when it follows the product's. */
  priceMinor: number | null;
  /** The row's own cost in paise, or null when it follows the product's (or none is known, or it may not be seen). */
  costMinor: number | null;
}

const minorOf = (v: string | null | undefined): number | null => (v == null || v === '' ? null : Number(v));

/** The sizes on sale as price lines, in the order the server keeps them. */
export function priceRows(variants: readonly Size[]): PriceRow[] {
  const live = variants.filter((v) => v.active);
  const bySize = new Map<string, Size[]>();
  for (const v of live) {
    const k = norm(v.option1);
    bySize.set(k, [...(bySize.get(k) ?? []), v]);
  }
  const rows: PriceRow[] = [];
  for (const group of bySize.values()) {
    const prices = new Set(group.map((v) => v.priceMinor ?? ''));
    const costs = new Set(group.map((v) => v.costMinor ?? ''));
    if (prices.size === 1 && costs.size === 1) {
      rows.push({
        key: `size:${norm(group[0]!.option1)}`,
        label: group[0]!.option1,
        variantIds: group.map((v) => v.id),
        priceMinor: minorOf(group[0]!.priceMinor),
        costMinor: minorOf(group[0]!.costMinor),
      });
    } else {
      // Colours of one size at different prices: each keeps its own line, so nothing is flattened by a save.
      for (const v of group)
        rows.push({
          key: `v:${v.id}`,
          label: v.option2 === null ? v.option1 : `${v.option1} / ${v.option2}`,
          variantIds: [v.id],
          priceMinor: minorOf(v.priceMinor),
          costMinor: minorOf(v.costMinor),
        });
    }
  }
  return rows;
}

/**
 * Code review, 26 Dec 2026 — "Same price for all" and "Use ₹X for them too" mean "follow the Sell price", not "₹X":
 * stored as text, a Sell price corrected afterwards turned them into own prices at the old figure. This marker in a
 * typed box means follow, whatever the Sell price is at Save.
 */
export const FOLLOW = '\u0000follow';

/** Rupees as the boxes show them: "2499", "2499.5". */
export const rupeesText = (minor: number): string => String(minor / 100);

/** What a typed box means in paise: null for anything that is not a price from 0 (the sheet refuses it beside the box). */
export function readRupees(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const minor = Math.round(Number(t) * 100);
  return minor <= 100_000_000 ? minor : null;
}

/** The text a row's box shows: what was typed, else its own figure, else the product's (so the box is never blank). */
export function shownText(row: PriceRow, field: 'price' | 'cost', typed: Readonly<Record<string, string>>, baseText: string): string {
  const own = field === 'price' ? row.priceMinor : row.costMinor;
  const t = typed[row.key];
  if (t === FOLLOW) return baseText;
  return t ?? (own !== null ? rupeesText(own) : baseText);
}

export interface SizeChange {
  variantId: string;
  priceMinor?: number | null;
  costMinor?: number | null;
}

/** What a typed box asks for: undefined (untouched), null (follow the product), a figure, or 'bad'. */
export function typedTarget(text: string | undefined, base: number | null): number | null | undefined | 'bad' {
  if (text === undefined) return undefined;
  // A box emptied, or set to follow, follows the product (code review: a blank cost box could never clear an own cost).
  if (text === FOLLOW || text.trim() === '') return null;
  const read = readRupees(text);
  if (read === null) return 'bad';
  return read === base ? null : read;
}

/**
 * Every size whose saved figure differs from what the boxes now say. A box at the product's figure, emptied, or set to
 * follow saves null (follow the product); `bad` is true while any typed box is not a price.
 */
export function sizeChanges(
  rows: readonly PriceRow[],
  typedPrice: Readonly<Record<string, string>>,
  typedCost: Readonly<Record<string, string>>,
  baseMinor: number,
  baseCostMinor: number | null,
): { changes: SizeChange[]; bad: boolean } {
  const out = new Map<string, SizeChange>();
  let bad = false;
  const take = (row: PriceRow, text: string | undefined, field: 'priceMinor' | 'costMinor', base: number | null) => {
    const target = typedTarget(text, base);
    if (target === undefined) return;
    if (target === 'bad') {
      bad = true;
      return;
    }
    if (target === row[field]) return;
    for (const id of row.variantIds) out.set(id, { ...(out.get(id) ?? { variantId: id }), [field]: target });
  };
  for (const row of rows) {
    take(row, typedPrice[row.key], 'priceMinor', baseMinor);
    take(row, typedCost[row.key], 'costMinor', baseCostMinor);
  }
  return { changes: [...out.values()], bad };
}

/** The lines as Save would leave them: what was typed in place of what is saved (a bad box keeps the saved figure). */
export function asTyped(rows: readonly PriceRow[], typedPrice: Readonly<Record<string, string>>, baseMinor: number): PriceRow[] {
  return rows.map((r) => {
    const target = typedTarget(typedPrice[r.key], baseMinor);
    return target === undefined || target === 'bad' ? r : { ...r, priceMinor: target };
  });
}

/** The sizes with a price of their own, grouped by price: [{ labels: ['11', '12'], priceMinor: 279900 }]. */
export function ownPrices(rows: readonly PriceRow[]): Array<{ labels: string[]; priceMinor: number }> {
  const groups = new Map<number, string[]>();
  for (const r of rows) if (r.priceMinor !== null) groups.set(r.priceMinor, [...(groups.get(r.priceMinor) ?? []), r.label]);
  return [...groups].map(([priceMinor, labels]) => ({ labels, priceMinor }));
}
