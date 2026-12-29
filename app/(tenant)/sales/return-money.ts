import type { ReturnQuote } from '../lib/api-types';
import type { ReturnSelectedLine } from './sales-helpers';

/** What a return gives back, as the return screen says it. */
export interface ReturnMoney {
  totalMinor: number;
  /** The GST added on top that is in the total. */
  taxMinor: number;
  /** The service charge's share, which is no item's. */
  chargeMinor: number;
  /** By `lineReturnId`: what goes back for the item with its GST, and — for a buy-get offer the pieces kept no longer make up — how many the free ones stay with. */
  rows: Record<string, { minor: number; taxMinor: number; onlyWith: number | null; free: number }>;
}

/**
 * QA, 2026-12-29 — the server's own figures (`POST /sales/:id/returns/quote`), the ones the return records. Nothing is worked out
 * here but the service charge: it is what the items, each with its GST, do not come to.
 */
export function moneyFromQuote(q: ReturnQuote): ReturnMoney {
  const rows: ReturnMoney['rows'] = {};
  for (const i of q.items) {
    rows[i.lineId ?? i.productId] = { minor: i.refundMinor + i.taxMinor, taxMinor: i.taxMinor, onlyWith: i.offerKept ? i.offerKept.buy + i.offerKept.get : null, free: i.offerKept?.get ?? 0 };
  }
  const itemsMinor = Object.values(rows).reduce((n, r) => n + r.minor, 0);
  return { totalMinor: q.refundMinor, taxMinor: q.taxRefundMinor, chargeMinor: Math.max(0, q.refundMinor - itemsMinor), rows };
}

/** An older API cannot be asked: each piece's share of what was paid for its line, as this screen always worked it out. */
export function moneyWorkedOutHere(lines: readonly ReturnSelectedLine[]): ReturnMoney {
  return {
    totalMinor: lines.reduce((n, l) => n + l.refundMinor, 0),
    taxMinor: 0,
    chargeMinor: 0,
    rows: Object.fromEntries(lines.map((l) => [l.id, { minor: l.refundMinor, taxMinor: 0, onlyWith: null, free: 0 }])),
  };
}
