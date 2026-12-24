import { batchDate } from '../../products/expiry-words';

/**
 * Jira GRW-784 — the batches a bill line took, as the bill page says them under the line: "Batch B-221 × 6". The API sends them
 * only to the owner and a manager, and only for a product with "Has an expiry date"; a line without them shows nothing new.
 *
 * Which words: the batch number when the pack had one (the card's own line); else the date on the pack ("31 Jan 2027 × 2"); else
 * "Date not known × 2". The count is what the line took from that batch — a return does not change the bill's history.
 */
export interface LineBatch {
  batchNo: string | null;
  expiresOn: string | null;
  qty: number;
  back?: number;
}

export type BatchWords =
  | { key: 'batchLine'; values: { batch: string; count: number } }
  | { key: 'dateLine'; values: { date: string; count: number } }
  | { key: 'noDateLine'; values: { count: number } };

export function batchWords(b: LineBatch, locale: string): BatchWords {
  if (b.batchNo) return { key: 'batchLine', values: { batch: b.batchNo, count: b.qty } };
  if (b.expiresOn) return { key: 'dateLine', values: { date: batchDate(b.expiresOn, locale), count: b.qty } };
  return { key: 'noDateLine', values: { count: b.qty } };
}
