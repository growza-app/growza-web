import type { ExpiredOnShelf, Product, TillSize } from './api-types';
import type { SoldProduct } from './till-sizes';
import { productLineKey } from './till-sizes';
import { batchDate } from '../products/expiry-words';

/**
 * Jira GRW-785 (epic GRW-774) — expired stock is stopped at the till; only the owner or a manager can sell it anyway (owner decision
 * D4). The plain rules the till follows, kept apart from the component so a test can read them.
 *
 * The till list says, per product (or size), how many of its units are past their date (`expired`, from the server's own day —
 * never this phone's clock). The till lets a line hold the rest (in date, and "Date not known", which is never expired). One tap
 * more is refused under the line: "Only 3 in date — 2 expired on 2 Dec". The owner and a manager see "Sell anyway" beside it; the
 * desk and staff do not. The server decides again when the bill is saved, so a stale list or an offline till cannot get round it.
 */

/** The bill's key for a product (or size): what "Sell anyway" and a refusal are remembered against. */
export const expiryKey = (productId: string, variantId?: string | null): string => productLineKey(productId, variantId ?? undefined);

/** The units past their date on this product (or size), as the till list sent them. Null when none are. */
export const expiredOf = (p: Product, size?: TillSize | null): ExpiredOnShelf | null => (size ? size.expired : p.expired) ?? null;

/** How many can go on the bill: everything once "Sell anyway" was said for it, else what is not past its date. */
export function sellableOf(p: Product, size: TillSize | null | undefined, sellAnyway: boolean): number {
  const stock = size ? size.stock : p.stock;
  const e = expiredOf(p, size);
  return sellAnyway || !e ? stock : Math.max(0, stock - e.qty);
}

/** A tap that one more cannot take, because only expired units are left for it (not because the shelf is empty). */
export const refusedForExpiry = (p: Product, size: TillSize | null | undefined, onBill: number, sellAnyway: boolean): boolean =>
  !sellAnyway && expiredOf(p, size) !== null && onBill >= sellableOf(p, size, false) && onBill < (size ? size.stock : p.stock);

/** What the line's message says, before words: in date, expired, and the date (or the oldest of several). */
export interface ExpiredNote {
  key: string;
  productId: string;
  variantId: string | null;
  inDate: number;
  expired: number;
  /** YYYY-MM-DD: the date when all expired units share it, else the oldest. */
  date: string;
  /** More than one past date: "since" rather than "on". */
  since: boolean;
}

export function noteFor(p: Product, size?: TillSize | null): ExpiredNote | null {
  const e = expiredOf(p, size);
  if (!e) return null;
  return {
    key: expiryKey(p.id, size?.id),
    productId: p.id,
    variantId: size?.id ?? null,
    inDate: sellableOf(p, size, false),
    expired: e.qty,
    date: e.on === e.since ? e.on : e.since,
    since: e.on !== e.since,
  };
}

/** The message key and its values, for `payFlow.expiry.*` in en.json / hi.json. "2 Dec"; the year only when it is not this year's. */
export function noteWords(n: ExpiredNote, locale: string, thisYear: string): { key: 'only' | 'none' | 'onlySince' | 'noneSince'; values: { inDate: number; expired: number; date: string } } {
  const full = batchDate(n.date, locale);
  // "2 Dec 2026" → "2 Dec" in the current year: the till is read in a hurry.
  const date = n.date.startsWith(`${thisYear}-`) ? full.replace(new RegExp(`\\s*${thisYear}$`), '') : full;
  const key = n.inDate > 0 ? (n.since ? 'onlySince' : 'only') : n.since ? 'noneSince' : 'none';
  return { key, values: { inDate: n.inDate, expired: n.expired, date } };
}

/** The server's refusal of a bill (400, `reason: 'expired'`): which product (size) it was about. Null for any other refusal. */
export function expiredRefusal(body: unknown): { productId: string; variantId: string | null } | null {
  const b = body as { reason?: unknown; productId?: unknown; expiredVariantId?: unknown } | null | undefined;
  if (!b || b.reason !== 'expired' || typeof b.productId !== 'string') return null;
  return { productId: b.productId, variantId: typeof b.expiredVariantId === 'string' ? b.expiredVariantId : null };
}

/** The bill's product lines as sent: "Sell anyway" rides on each line it was said for (the server checks who said it). */
export function withSellAnyway(lines: readonly SoldProduct[], anyway: ReadonlySet<string>): Array<SoldProduct & { sellExpired?: true }> {
  if (anyway.size === 0) return [...lines];
  return lines.map((l) => (anyway.has(expiryKey(l.productId, l.variantId)) ? { ...l, sellExpired: true as const } : l));
}

/** Who may say "Sell anyway": the owner and a manager. The server refuses anyone else (403); the till does not offer it. */
export const maySellExpired = (role: string | null | undefined): boolean => role === 'owner' || role === 'manager';
