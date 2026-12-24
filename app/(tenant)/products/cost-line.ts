import type { CostHistory, CostHistoryLine } from '../lib/api-types';

/**
 * Jira GRW-777 — what the product sheet's cost line says, as plain functions (unit-tested in cost-line.test.ts).
 *
 *  - `average` — the cost is what the last delivery left: "Cost ₹430 — average of what you paid".
 *  - `typed`   — no delivery yet, or the owner typed a cost since: "Cost you typed" (the next delivery averages from it).
 *  - `sized`   — a product with sizes: each size keeps its own average (FR-02), so the product's cost is not the headline.
 *
 * Never "AVCO" or "weighted average" on the screen (UX): "average of what you paid".
 */
export type CostHeadline = 'average' | 'typed' | 'sized';

export function costHeadline(h: CostHistory): CostHeadline {
  if (h.sized) return 'sized';
  return h.averaged && h.costMinor !== null ? 'average' : 'typed';
}

/** "₹400 → ₹430", or just "₹420" when there was no cost before; null for a line saved before costs were kept. */
export function costMove(l: Pick<CostHistoryLine, 'costBeforeMinor' | 'costAfterMinor'>, money: (minor: number) => string): string | null {
  if (l.costAfterMinor === null) return null;
  if (l.costBeforeMinor === null || l.costBeforeMinor === l.costAfterMinor) return money(l.costAfterMinor);
  return `${money(l.costBeforeMinor)} → ${money(l.costAfterMinor)}`;
}
