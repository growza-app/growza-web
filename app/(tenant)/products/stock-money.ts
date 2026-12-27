import type { Product } from '../lib/api-types';

/**
 * Owner, 27 Dec 2026 — the money line under the count on the Stock tab: "Cost ₹600 a piece · Sells at ₹1,000 · 40% margin".
 *
 * - `hidden`: the viewer is not sent what things cost (`seesCost` false) — nothing is drawn, not even "No cost price yet".
 * - `noCost`: no cost price saved yet — the sheet says so and links to the cost box on Details.
 * - `line`: cost and sell price in whole rupees (paise), and the margin on the sell price, (sell − cost) ÷ sell, in whole
 *   percent; null when the sell price is 0 (no margin to say).
 */
export type StockMoneyLine =
  | { kind: 'hidden' }
  | { kind: 'noCost' }
  | { kind: 'line'; costMinor: number; priceMinor: number; marginPct: number | null };

/** Paise rounded to whole rupees. */
export const wholeRupees = (minor: number): number => Math.round(minor / 100) * 100;

export function stockMoneyLine(p: Pick<Product, 'costMinor' | 'priceMinor'>, seesCost: boolean): StockMoneyLine {
  if (!seesCost) return { kind: 'hidden' };
  const cost = p.costMinor === null || p.costMinor === undefined || String(p.costMinor).trim() === '' ? NaN : Number(p.costMinor);
  if (!Number.isFinite(cost)) return { kind: 'noCost' };
  const sell = Number(p.priceMinor);
  const price = Number.isFinite(sell) ? sell : 0;
  return {
    kind: 'line',
    costMinor: wholeRupees(cost),
    priceMinor: wholeRupees(price),
    marginPct: price > 0 ? Math.round(((price - cost) / price) * 100) : null,
  };
}
