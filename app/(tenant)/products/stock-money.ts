import type { Product } from '../lib/api-types';

/**
 * Owner, 27 Dec 2026 — the money line under the count on the Stock tab: "Cost ₹600 a piece · Sells at ₹1,000 · 40% margin".
 *
 * - `hidden`: the viewer is not sent what things cost (`seesCost` false) — nothing is drawn, not even "No cost price yet".
 * - `noCost`: no cost price saved yet — the sheet says so and links to the cost box on Details.
 * - `line`: cost and sell price as shown (whole rupees; see `shownMinor`), and the margin on the sell price,
 *   (sell − cost) ÷ sell, in whole percent, worked from those SAME shown amounts so the line agrees with itself; null when
 *   the sell price is 0 (no margin to say).
 */
export type StockMoneyLine =
  | { kind: 'hidden' }
  | { kind: 'noCost' }
  | { kind: 'line'; costMinor: number; priceMinor: number; marginPct: number | null };

/** Paise rounded to whole rupees. */
export const wholeRupees = (minor: number): number => Math.round(minor / 100) * 100;

/**
 * Code review, 27 Dec 2026 — the amount as the line shows it: whole rupees, except an amount that is not zero but would
 * round to ₹0 (a 40-paise sachet), which is shown exact ("₹0.40") rather than claiming it costs nothing.
 */
export const shownMinor = (minor: number): number => {
  const whole = wholeRupees(minor);
  return whole === 0 && minor !== 0 ? minor : whole;
};

export function stockMoneyLine(p: Pick<Product, 'costMinor' | 'priceMinor'>, seesCost: boolean): StockMoneyLine {
  if (!seesCost) return { kind: 'hidden' };
  const cost = p.costMinor === null || p.costMinor === undefined || String(p.costMinor).trim() === '' ? NaN : Number(p.costMinor);
  if (!Number.isFinite(cost)) return { kind: 'noCost' };
  const sell = Number(p.priceMinor);
  const costShown = shownMinor(cost);
  const priceShown = shownMinor(Number.isFinite(sell) ? sell : 0);
  return {
    kind: 'line',
    costMinor: costShown,
    priceMinor: priceShown,
    marginPct: priceShown > 0 ? Math.round(((priceShown - costShown) / priceShown) * 100) : null,
  };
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
