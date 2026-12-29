import type { ReorderRow } from '../../lib/api-types';

type Row = Pick<ReorderRow, 'stock' | 'soldLastYear' | 'basis' | 'lowAt'> & Partial<Pick<ReorderRow, 'override' | 'onOrder'>>;

/**
 * Owner, 2026-12-29 — "Nivia team jersey XL": 2 left, "Warn me at" 2. The Stock list said Low, Home said "Running low 1", and
 * this list said there was nothing to order. The API now lists a row that is at or under its product's own line (`lowAt`), and
 * the row says so: "Low: 2 left, you asked to be warned at 2". The two numbers of that sentence, or null when it is not said:
 * the line is off or not reached (`lowAt` null, or an older API with none), or nothing is left — that row already says
 * "None left" or "Out of stock", and "Low: 0 left" under it is the same thing twice.
 */
export function lowReason(r: Pick<Row, 'stock' | 'lowAt'>): { stock: number; at: number } | null {
  const at = r.lowAt ?? 0;
  return at > 0 && r.stock > 0 && r.stock <= at ? { stock: r.stock, at } : null;
}

/**
 * Which sentence is the row's first line (the numbers its Order field came from):
 *  - `recentBasis` / `basis` — the last 30 days' sales, or last year's: unchanged.
 *  - `noBasis` — nothing to go on and none left: "None left · nothing sold in the last 30 days", unchanged.
 *  - `lowReason` — nothing to go on, some left, at or under its line: the low sentence IS the reason it is listed, and it is not
 *    said a second time under itself (`lowLineBelow`).
 *  - `typedReason` — the same, listed only because the owner typed a number (black-box QA, 2026-12-29): it says so.
 *  - `noBasisLeft` — nothing to go on, some left, not low (some are on order): what is on the
 *    shelf. It read "None left" beside a full shelf.
 */
export function reasonKey(r: Row): 'recentBasis' | 'basis' | 'noBasis' | 'lowReason' | 'typedReason' | 'noBasisLeft' {
  if (r.basis === 'recent') return 'recentBasis';
  if (r.soldLastYear !== null) return 'basis';
  if (r.stock <= 0) return 'noBasis';
  if (lowReason(r)) return 'lowReason';
  return (r.override ?? null) !== null && !r.onOrder ? 'typedReason' : 'noBasisLeft';
}

/** A row with a number from sales history that is ALSO low says so on a line of its own, under the numbers it came from. */
export function lowLineBelow(r: Row): { stock: number; at: number } | null {
  return reasonKey(r) === 'lowReason' ? null : lowReason(r);
}
