import { isTooFarDate, MAX_BATCH_NO, MAX_DATES_PER_LINE, parsePackDate } from '@growza-app/shared';
import type { ReceivedDate } from './api-types';

/**
 * Jira GRW-783 — stock comes in with its date. For a product with "Has an expiry date" (GRW-782), whatever came in says the date
 * printed on its packs ("Expires on", required) and the batch number ("Batch", optional); one size that came may carry several
 * dates ("+ another date"). Kept as plain data and plain checks so the "Stock came in" sheet, an order received and the product
 * sheet's "Received" ask the same thing the same way, and a test reads the rules without a browser.
 *
 * A date is typed the way the pack writes it — "31/01/2027", "01/27" (the last day of that month), "EXP 31.01.27" — and read with
 * the API's own reader (`parsePackDate`, @growza-app/shared), so the box and the server never disagree on a date.
 */

/** One date of what came: as typed, the batch number, and how many (asked only when there are several dates). */
export interface DateDraft {
  key: string;
  expires: string;
  batch: string;
  qty: string;
}

/** Why the dates cannot be sent (Validations). */
export type DateDraftProblem = 'dateNeeded' | 'badDate' | 'tooFar' | 'expired' | 'datesAddUp' | 'badDateQty' | 'longBatch' | 'tooManyDates';

let next = 0;
export const blankDate = (): DateDraft => ({
  key: `d${++next}`,
  expires: '',
  batch: '',
  qty: '',
});

/** A saved line's dates as rows to edit (one blank row when it carries none). */
export function datesOfLine(batches: ReadonlyArray<{ qty: number; expiresOn: string; batchNo?: string | null }> | null | undefined): DateDraft[] {
  if (!batches || batches.length === 0) return [blankDate()];
  return batches.map((b) => ({
    key: `d${++next}`,
    expires: b.expiresOn,
    batch: b.batchNo ?? '',
    qty: String(b.qty),
  }));
}

/** The date a box reads as (YYYY-MM-DD), or null — for the "31 Jan 2027" said back under it. */
export const dateRead = (typed: string): string | null => parsePackDate(typed);

const wholeCount = (text: string): number | null => {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 1_000_000 ? n : null;
};

export type ReadDates =
  | {
      ok: true;
      batches: Array<ReceivedDate & { batchNo: string | null }> | null;
    }
  | { ok: false; problem: DateDraftProblem };

/**
 * The dates of `qty` pieces that came, checked as the API checks them, before anything is sent: a date on every row ("Write the
 * date on the pack"), a real one ("Not a real date"), not before `today` — the business's own day — ("This has already
 * expired"), a batch number of 40 letters at most, and, with several rows, counts that add up to how many came. One row takes
 * the whole count. On a saved line (`lineId`) with nothing written, no dates are sent: the API keeps what the line had, or
 * says a date is needed if the count changed.
 */
/** A date a saved line already brought: "this many of this number and date came" (GRW-783). */
export interface SavedDate {
  qty: number;
  expiresOn: string;
  batchNo?: string | null;
}

/** The API's batch identity on a line: the number (any case) and the date. */
const savedKey = (batchNo: string | null | undefined, expiresOn: string) => `${(batchNo ?? '').toLowerCase()}|${expiresOn}`;

export function readDates(s: { dates?: readonly DateDraft[]; lineId?: string; savedDates?: readonly SavedDate[] }, qty: number, today: string): ReadDates {
  const rows = (s.dates ?? []).filter((d) => d.expires.trim() !== '' || d.batch.trim() !== '' || d.qty.trim() !== '');
  if (rows.length === 0) return s.lineId ? { ok: true, batches: null } : { ok: false, problem: 'dateNeeded' };
  // The API's limit, said in the reader's language before anything is sent (an import or an old client could send more).
  if (rows.length > MAX_DATES_PER_LINE) return { ok: false, problem: 'tooManyDates' };
  /*
   * Fix pass — a saved line opened again (to fix the bill number or a price) keeps the dates it brought, and one may have passed since.
   * As the API's `correctedDates`: a past date is refused only where MORE of that number and date are said to have come than the
   * line already had; the same or fewer is the record, not new stock going on the shelf.
   */
  const saved = new Map<string, number>();
  if (s.lineId) for (const b of s.savedDates ?? []) saved.set(savedKey(b.batchNo, b.expiresOn), (saved.get(savedKey(b.batchNo, b.expiresOn)) ?? 0) + b.qty);
  const batches: Array<ReceivedDate & { batchNo: string | null }> = [];
  let sum = 0;
  for (const d of rows) {
    if (d.expires.trim() === '') return { ok: false, problem: 'dateNeeded' };
    const expiresOn = parsePackDate(d.expires);
    if (expiresOn === null) return { ok: false, problem: 'badDate' };
    // QA fix pass 2 — "2100" typed for "2010": more than 10 years ahead is refused here and by the API (same shared rule).
    if (today && isTooFarDate(expiresOn, today)) return { ok: false, problem: 'tooFar' };
    const batchNo = d.batch.trim();
    if (batchNo.length > MAX_BATCH_NO) return { ok: false, problem: 'longBatch' };
    const n = rows.length === 1 ? qty : wholeCount(d.qty);
    if (n === null) return { ok: false, problem: 'badDateQty' };
    if (today && expiresOn < today && n > (saved.get(savedKey(batchNo || null, expiresOn)) ?? 0)) return { ok: false, problem: 'expired' };
    sum += n;
    batches.push({ qty: n, expiresOn, batchNo: batchNo || null });
  }
  if (sum !== qty) return { ok: false, problem: 'datesAddUp' };
  return { ok: true, batches };
}

/** The API's refusal codes for a date (receive-dates.ts in the API) as this module's problems, so the sheet says them in the reader's language. */
export const DATE_REFUSALS: Readonly<Record<string, DateDraftProblem>> = {
  date_needed: 'dateNeeded',
  already_expired: 'expired',
  dates_add_up: 'datesAddUp',
  too_many_dates: 'tooManyDates',
};
