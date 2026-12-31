/**
 * Jira GRW-802 (review of ad1f5ce7) — what the till says once every job of a print has been tried.
 *
 * `unsure`: receipts the print dialog put out, which cannot say whether they printed. `missed`: kitchen slips whose printer failed.
 * - Asked first, even when a slip failed: a receipt that did print is remembered on Yes, and its next print says COPY.
 * - Yes: then the failed slips are said ("Bar slip did not print"), or Printed.
 * - No: Print again puts out only those receipts and the failed slips — never a kitchen slip that came out (it would be cooked twice).
 */
export function afterPrint<J>(unsure: readonly J[], missed: readonly J[]): { ask: boolean; afterYes: 'done' | 'missed'; retryOnNo: J[] } {
  return {
    ask: unsure.length > 0,
    afterYes: missed.length > 0 ? 'missed' : 'done',
    retryOnNo: unsure.length > 0 ? [...unsure, ...missed] : [],
  };
}
