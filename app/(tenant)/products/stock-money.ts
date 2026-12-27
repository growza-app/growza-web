import type { Product } from '../lib/api-types';

/**
 * The margin on the sell price, (sell − cost) ÷ sell, in whole percent; null when there is no cost or no sell price. One
 * formula for the product sheet's Details tab (its "40% margin" beside the prices) and the Stock tab's money line, so the two
 * never disagree. Any unit, as long as both are the same (Details passes rupees as typed, the Stock tab paise).
 */
export function marginPercent(sell: number, cost: number | null): number | null {
  return cost !== null && sell > 0 && Number.isFinite(cost) ? Math.round(((sell - cost) / sell) * 100) : null;
}

/**
 * Owner, 27 Dec 2026 — the money line under the count on the Stock tab: "Cost ₹600 a piece · Sells at ₹1,000 · 40% margin".
 *
 * - `hidden`: the viewer is not sent what things cost (`seesCost` false) — nothing is drawn, not even "No cost price yet".
 * - `noCost`: no cost price saved yet — the sheet says so and links to the cost box on Details.
 * - `line`: cost and sell price in paise, exactly as saved: `formatMoney` writes a whole rupee as "₹600" and anything else with
 *   its paise ("₹3.49"). The margin is `marginPercent` of those exact amounts — the Details tab's own figure (code review,
 *   27 Dec 2026: margins worked from rounded rupees read ₹3.49 / ₹5 as 40% where Details said 30%).
 */
export type StockMoneyLine =
  | { kind: 'hidden' }
  | { kind: 'noCost' }
  | { kind: 'line'; costMinor: number; priceMinor: number; marginPct: number | null };

export function stockMoneyLine(p: Pick<Product, 'costMinor' | 'priceMinor'>, seesCost: boolean): StockMoneyLine {
  if (!seesCost) return { kind: 'hidden' };
  const cost = p.costMinor === null || p.costMinor === undefined || String(p.costMinor).trim() === '' ? NaN : Number(p.costMinor);
  if (!Number.isFinite(cost)) return { kind: 'noCost' };
  const sell = Number(p.priceMinor);
  const price = Number.isFinite(sell) ? sell : 0;
  return { kind: 'line', costMinor: cost, priceMinor: price, marginPct: marginPercent(price, cost) };
}

/**
 * Owner, 27 Dec 2026 — "Move stock" only for a business with 2 or more branches, to the owner or a manager (a degraded
 * session with no role reads as the owner), and only when there is a branch other than the product's own to move it to.
 * With one branch it is never offered, even when the product's branch is not the one in the session.
 */
export function mayMoveStock({
  role,
  branches,
  productBranchId,
}: {
  role: string | null | undefined;
  branches: ReadonlyArray<{ id: string }>;
  productBranchId: string;
}): boolean {
  const mayMove = role === null || role === undefined || role === 'owner' || role === 'manager';
  return mayMove && branches.length >= 2 && branches.some((b) => b.id !== productBranchId);
}

/**
 * Owner, 27 Dec 2026 — "Alert at 5 or fewer" under the count when the product has a warn level. Not while the count is
 * low: that label already names the level ("you asked to be warned at 5"). Shown under "Out of stock" too (code review).
 */
export function showsAlertLine(tone: 'ok' | 'low' | 'out', lowStockAt: number): boolean {
  return lowStockAt > 0 && tone !== 'low';
}
