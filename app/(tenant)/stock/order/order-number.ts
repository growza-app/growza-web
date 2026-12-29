/**
 * Blind QA, 2026-12-29 — what is typed in an Order field, read without changing it.
 *
 * The field dropped every character that was not a digit as it was typed, so "2.5" became 25 and was saved ("25 to order"), and
 * "-1" became 1. A typed number never turns into another number: the field keeps what was typed, and this says what it is —
 * a whole number, nothing, or something the row refuses beside the field, with why. Nothing refused is saved or ordered.
 * The same rule as the product sheet's Opening count (`products/new-sizes.ts`): the spaces round it do not count, Hindi digits
 * ("१२") read as 0–9, and anything else that is not digits only ("2.5", "-1", "1 200", "1e3") is not a whole number.
 * Black-box QA, 2026-12-29 — but a number written with its commas is that number: "1,000" and "10,00,000". "1,00" and "2,5" are not.
 */

/** The most the API keeps as a row's number, and the most one order line can ask for (10,00,000). */
export const MAX_ORDER_NUMBER = 1_000_000;

export type NumberProblem = 'notWhole' | 'tooLarge';
export type OrderNumber = { kind: 'empty' } | { kind: 'number'; n: number } | { kind: 'refused'; why: NumberProblem };

/** What was typed, without the spaces round it and with Hindi digits as 0–9. */
const asTyped = (text: string): string => text.trim().replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));

/** Commas where a number has them: every three digits, or as in India (three, then every two). */
const GROUPED = /^\d{1,3}(,\d{3})+$|^\d{1,2}(,\d{2})*,\d{3}$/;

/** Empty (or only spaces) is no number; digits only is that number, up to the limit; the rest is refused, with why. */
export function readOrderNumber(text: string): OrderNumber {
  const typed = asTyped(text);
  if (typed === '') return { kind: 'empty' };
  if (!/^\d+$/.test(typed) && !GROUPED.test(typed)) return { kind: 'refused', why: 'notWhole' };
  const n = Number(typed.replaceAll(',', ''));
  return n <= MAX_ORDER_NUMBER ? { kind: 'number', n } : { kind: 'refused', why: 'tooLarge' };
}

/** Why the field's text is refused, or null when it is a number or empty. */
export function numberProblem(text: string): NumberProblem | null {
  const read = readOrderNumber(text);
  return read.kind === 'refused' ? read.why : null;
}

/** Days an order takes to arrive, and days of selling it has to last: the smallest and the largest the API keeps. */
export type DaysRange = { min: number; max: number };
export const LEAD_DAYS: DaysRange = { min: 0, max: 365 };
export const COVER_DAYS: DaysRange = { min: 1, max: 365 };

/**
 * Blind QA (2), 2026-12-29 — a days field, read as the Order field is. `days` is what Save sends, null when there is none to send.
 * `wrong`: something was typed that is not a whole number within the range, so the field says why. An empty field is not wrong.
 */
export function readDays(text: string, { min, max }: DaysRange): { days: number | null; wrong: boolean } {
  const read = readOrderNumber(text);
  if (read.kind === 'empty') return { days: null, wrong: false };
  const ok = read.kind === 'number' && read.n >= min && read.n <= max;
  return ok ? { days: read.n, wrong: false } : { days: null, wrong: true };
}
