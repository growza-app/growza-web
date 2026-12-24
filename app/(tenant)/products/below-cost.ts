/**
 * Retail QA, 25 Dec 2026 — a price below what was paid is saved only after the owner says so.
 *
 * Add a product saved ₹349.50 against a cost of ₹420 with nothing but a small red "-20% margin" at the top of the
 * section. A slip of a digit (₹349 for ₹3,490) loses money on every sale. The question is asked only when the price
 * or the cost is new in this save: an old product already below cost (a clearance line) is not asked about again
 * every time its name changes.
 */
export function belowCost(input: {
  priceMinor: number;
  costMinor: number | null;
  /** The saved product's values; null for a new product. */
  saved: { priceMinor: number; costMinor: number | null } | null;
}): { lossMinor: number } | null {
  const { priceMinor, costMinor, saved } = input;
  if (costMinor === null || !Number.isFinite(costMinor) || !(costMinor > 0)) return null;
  if (!Number.isFinite(priceMinor) || priceMinor >= costMinor) return null;
  if (saved && saved.priceMinor === priceMinor && saved.costMinor === costMinor) return null;
  return { lossMinor: costMinor - priceMinor };
}
