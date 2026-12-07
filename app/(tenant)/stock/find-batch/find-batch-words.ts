import type { TraceBatch, TraceSale } from '../../lib/api-types';

/**
 * Jira GRW-788 (epic GRW-774) — the plain rules behind Find a batch, kept apart from the component so a test can read them.
 */

/** The API's longest batch number (`TRACE_MAX_LETTERS`). */
export const MAX_LETTERS = 40;

/** What the box holds: nothing yet (the empty page), one letter ("Type at least 2 letters"), or a number to search. */
export function traceInput(text: string): { kind: 'empty' } | { kind: 'short' } | { kind: 'search'; q: string } {
  const q = text.trim().slice(0, MAX_LETTERS);
  if (q === '') return { kind: 'empty' };
  return q.length < 2 ? { kind: 'short' } : { kind: 'search', q };
}

/** The bill a row came on, as the customer holds it: the bill number, else an online order's own reference, else the token. */
export function billOf(s: TraceSale): { kind: 'bill'; text: string } | { kind: 'token'; n: number } | null {
  if (s.billNo) return { kind: 'bill', text: s.billNo };
  if (s.externalRef) return { kind: 'bill', text: s.externalRef };
  return s.tokenNo !== null ? { kind: 'token', n: s.tokenNo } : null;
}

/** BR-03 — who got it: an erased customer is "Customer removed"; nobody on the bill is a walk-in. The phone only when the API sent it. */
export function customerOf(s: TraceSale): { kind: 'removed' } | { kind: 'walkIn' } | { kind: 'named'; name: string; phone: string | null } {
  if (s.customerRemoved) return { kind: 'removed' };
  const name = s.customer?.name?.trim() ?? '';
  const phone = s.customer?.phone?.trim() || null;
  if (!name && !phone) return { kind: 'walkIn' };
  return { kind: 'named', name: name || (phone ?? ''), phone };
}

/** A phone as a link the phone can dial: digits and a leading +, nothing else. Null when nothing dialable is left. */
export function telHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return digits.replace(/\D/g, '').length >= 6 ? `tel:${digits}` : null;
}

/** The notes on a bill row, in the order they are said: held, past its date, cancelled. Keys of `buying.findBatch`. */
export function saleNotes(s: TraceSale): Array<'soldHeld' | 'soldExpired' | 'cancelled'> {
  const out: Array<'soldHeld' | 'soldExpired' | 'cancelled'> = [];
  if (s.held) out.push('soldHeld');
  if (s.expired) out.push('soldExpired');
  if (s.status === 'cancelled') out.push('cancelled');
  return out;
}

export interface ProductGroup {
  key: string;
  productId: string;
  name: string;
  size: string | null;
  batches: TraceBatch[];
}

/**
 * Error handling (card) — one batch number on two products is both, grouped by product (and size), in the order the API sent them
 * (the exact number first). Within a group, one row per branch and date.
 */
export function groupByProduct(batches: readonly TraceBatch[]): ProductGroup[] {
  const groups = new Map<string, ProductGroup>();
  for (const b of batches) {
    const key = `${b.productId}|${b.variantId ?? ''}`;
    const g = groups.get(key) ?? { key, productId: b.productId, name: b.name, size: b.size, batches: [] };
    g.batches.push(b);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** How many of the batches are on the shelf, over every branch shown. */
export const onShelfOf = (batches: readonly TraceBatch[]): number => batches.reduce((n, b) => n + b.onShelf, 0);

/**
 * BR-01 — Hold and Release: the owner or a manager (the API asks again). Null role = the owner's own login. QA round 3 (#1): the BUILT-IN
 * ones — a member holding a custom role (`pages` is sent only for one) is not offered it, even when the role works like Manager.
 */
export const mayHold = (role: string | null | undefined, pages?: object | null): boolean => !pages && (role == null || role === 'owner' || role === 'manager');

/**
 * Fix pass (review-api-expiry #4, owner default) — a batch on hold (a recall) can be thrown away even while in date: it has units on
 * the shelf, a date (the API takes only a dated batch), and its product is still there. The caller asks the role (`mayHold`).
 */
export const mayDiscardHeld = (b: { heldAt: string | null; onShelf: number; expiresOn: string | null; productGone: boolean }): boolean =>
  b.heldAt !== null && b.onShelf > 0 && b.expiresOn !== null && !b.productGone;

/** FR-03 — the file of customers: the owner's alone (the API refuses a manager). */
export const mayExport = (role: string | null | undefined): boolean => role == null || role === 'owner';

/** A file name safe on every phone: the number's letters and digits, else "batch". */
export const csvName = (q: string): string =>
  `batch-${q.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'batch'}.csv`;
