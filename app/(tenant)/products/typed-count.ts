/**
 * A count somebody typed: what is taken, what is refused and why. One rule for "Add a product" and "Set up sizes" (QA, 29 Dec
 * 2026). Its own file because the sizes grid's model needs it and new-sizes.ts reads that model.
 */

/** The most the API takes for a product's count or its warn line (`ProductBody.stock` / `lowStockAt`: 1,000,000). */
export const MAX_COUNT = 1_000_000;

/** Hindi digits (०–९) as 0–9. */
export const plainDigits = (text: string): string => text.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966));
/** What was typed, without the spaces round it and with Hindi digits as 0–9. */
const asTypedCount = (text: string): string => plainDigits(text.trim());

/**
 * A typed count as a number: blank is 0 ("none yet"), a whole number from 0 is itself (Hindi digits "१०" read as 10),
 * anything else ("1O", "2.5") is null — the form refuses it beside the box rather than saving 0 (code review).
 */
export function readNewCount(text: string): number | null {
  const typed = asTypedCount(text);
  if (typed === '') return 0;
  return /^\d+$/.test(typed) && Number(typed) <= MAX_COUNT ? Number(typed) : null;
}

/**
 * QA, 29 Dec 2026 — "2.5" in Opening count saved as 2 and said nothing. Why a typed count is refused, so the box can say
 * it: `notWhole` for anything that is not digits only ("2.5", "-3", "1e3", "abc"), `tooLarge` for a whole number past
 * what the API takes. Null when `readNewCount` reads it (blank included: no count).
 */
export function countProblem(text: string): 'notWhole' | 'tooLarge' | null {
  if (readNewCount(text) !== null) return null;
  return /^\d+$/.test(asTypedCount(text)) ? 'tooLarge' : 'notWhole';
}
