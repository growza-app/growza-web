/**
 * Jira GRW-635 — the words for a return's reason are looked up by one of these keys. A code the dashboard does not know (a newer server) reads as
 * "something else" rather than as a missing word; no code at all reads as "no reason given".
 */
export const RETURN_REASON_KEYS = ['size', 'not_as_described', 'faulty', 'wrong_item', 'changed_mind', 'other', 'not_said'] as const;
export type ReturnReasonKey = (typeof RETURN_REASON_KEYS)[number];

export function returnReasonKey(code: string | null | undefined): ReturnReasonKey {
  if (code === null || code === undefined) return 'not_said';
  return (RETURN_REASON_KEYS as readonly string[]).includes(code) ? (code as ReturnReasonKey) : 'other';
}

/** What a return carries about why: the picked reason, the marketplace's words or what was typed for "something else", and the desk's own typed note. */
export interface ReturnWhy {
  reasonCode?: string | null;
  reasonText?: string | null;
  /** The words typed in the return's "Reason" box. Absent from an older API. */
  note?: string | null;
}

/**
 * The words somebody typed for a return, or null when nobody did: the desk's own note first, else what was typed for "something else"
 * (the marketplace's words, for a reason it could not place). Plain text: it is drawn as text and never as markup.
 */
export function returnReasonWords(r: ReturnWhy): string | null {
  const note = r.note?.trim();
  if (note) return note;
  return (r.reasonCode === 'other' ? r.reasonText?.trim() : '') || null;
}

/**
 * How one return's reason reads on its own row. Typed words win over "no reason given": that says nothing the words do not, so
 * `key` is null and the words stand alone. A reason picked from the list — "something else" included, as it always read — keeps
 * its name beside the words. With no words it is as it always was: the picked reason, else "no reason given".
 */
export function returnReasonShown(r: ReturnWhy): { key: ReturnReasonKey | null; words: string | null } {
  const words = returnReasonWords(r);
  const key = returnReasonKey(r.reasonCode);
  return { key: words !== null && key === 'not_said' ? null : key, words };
}
