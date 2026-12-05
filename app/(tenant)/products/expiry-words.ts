import { formatDate } from '../lib/format';
import type { StockBatch } from '../lib/api-types';

/**
 * Jira GRW-782 — the plain rules behind the product sheet's "Has an expiry date" part, kept apart from the component so a test can
 * read them: how a batch's date is said, and how a split the owner is typing is checked before it is sent.
 *
 * A batch's date is a plain calendar date (YYYY-MM-DD) with no time and no zone. It is said in the house date format ("31 Jan
 * 2027"; in Hindi "31 जन॰ 2027" — Latin digits, as every other date on the dashboard), read as midnight UTC and formatted in UTC so
 * no phone's own zone can move it a day.
 */
export function batchDate(expiresOn: string, locale: string): string {
  return formatDate(new Date(`${expiresOn}T00:00:00Z`), 'UTC', locale);
}

/** One row of the split being typed. Strings, as the boxes hold them. */
export interface SplitRow {
  key: string;
  expiresOn: string;
  batchNo: string;
  qty: string;
}

/** The rows a split opens with: the batches on the shelf now, or one empty row. */
export function rowsFrom(batches: readonly StockBatch[], newKey: () => string): SplitRow[] {
  if (batches.length === 0) return [{ key: newKey(), expiresOn: '', batchNo: '', qty: '' }];
  return batches.map((b) => ({ key: newKey(), expiresOn: b.expiresOn ?? '', batchNo: b.batchNo ?? '', qty: String(b.qty) }));
}

/** A count box: a whole number 0 or more, or null when it is not one (blank counts as 0 — an empty new row is no batch). */
export function rowQty(qty: string): number | null {
  const v = qty.trim();
  if (v === '') return 0;
  if (!/^\d+$/.test(v)) return null;
  return Number(v);
}

/** A typed date the server will take: a real day between 1 Jan 2000 and 31 Dec 2100. Blank is "Date not known". */
export function realDate(v: string): boolean {
  if (v === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d && v >= '2000-01-01' && v <= '2100-12-31';
}

export type SplitCheck =
  | { ok: true; sum: number; lines: Array<{ expiresOn: string | null; batchNo: string | null; qty: number }> }
  | { ok: false; reason: 'qty' | 'date' | 'batchNo'; key: string }
  | { ok: false; reason: 'sum'; sum: number };

/**
 * FR-04 — what the Save button asks before it sends. Every box must be a count, every date real, every batch number 40 letters at
 * most, and the counts must add up to the shelf (AC-02: "These add up to 10 — the shelf has 12"). The server asks all of it again.
 */
export function checkSplit(rows: readonly SplitRow[], onShelf: number): SplitCheck {
  const lines: Array<{ expiresOn: string | null; batchNo: string | null; qty: number }> = [];
  let sum = 0;
  for (const r of rows) {
    const qty = rowQty(r.qty);
    if (qty === null) return { ok: false, reason: 'qty', key: r.key };
    if (!realDate(r.expiresOn)) return { ok: false, reason: 'date', key: r.key };
    if (r.batchNo.trim().length > 40) return { ok: false, reason: 'batchNo', key: r.key };
    sum += qty;
    if (qty > 0) lines.push({ expiresOn: r.expiresOn || null, batchNo: r.batchNo.trim() || null, qty });
  }
  if (sum !== onShelf) return { ok: false, reason: 'sum', sum };
  return { ok: true, sum, lines };
}
