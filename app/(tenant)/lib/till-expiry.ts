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
 *
 * Jira GRW-788 — a batch the owner or a manager put on hold is refused the same way (FR-04, "like expired"), and said as held:
 * "Only 3 can be sold — 2 held by the owner". "Sell anyway" is the same tap for the same two roles.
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

/**
 * QA round 3 (#11) — the "N left" a till tile (or a size, or a menu row) says: what the till will let go, so the stock less the units
 * past their date or on hold, unless "Sell anyway" was said for them (`anyway`, by the bill's key). A product with nothing refused
 * says its stock exactly as before. Never below 0.
 */
export function leftToSell(p: Product, size?: TillSize | null, anyway: (key: string) => boolean = () => false): number {
  if (size) return Math.max(0, sellableOf(p, size, anyway(expiryKey(p.id, size.id))));
  const sizes = p.sizes ?? [];
  if (sizes.length === 0) return Math.max(0, sellableOf(p, null, anyway(expiryKey(p.id))));
  let refused = 0;
  for (const z of sizes) if (z.expired && !anyway(expiryKey(p.id, z.id))) refused += Math.min(z.expired.qty, Math.max(0, z.stock));
  return Math.max(0, p.stock - refused);
}

/** A tap that one more cannot take, because only expired units are left for it (not because the shelf is empty). */
export const refusedForExpiry = (p: Product, size: TillSize | null | undefined, onBill: number, sellAnyway: boolean): boolean =>
  !sellAnyway && expiredOf(p, size) !== null && onBill >= sellableOf(p, size, false) && onBill < (size ? size.stock : p.stock);

/** What the line's message says, before words: in date, expired, held, and the date (or the oldest of several). */
export interface ExpiredNote {
  key: string;
  productId: string;
  variantId: string | null;
  inDate: number;
  /** Past their date (and not on hold). */
  expired: number;
  /** Jira GRW-788 — on hold: the owner or a manager stopped the batch (FR-04). 0 when none is. */
  held: number;
  /** YYYY-MM-DD: the date when all expired units share it, else the oldest. '' when only held units are refused. */
  date: string;
  /** More than one past date: "since" rather than "on". */
  since: boolean;
}

export function noteFor(p: Product, size?: TillSize | null): ExpiredNote | null {
  const e = expiredOf(p, size);
  if (!e) return null;
  // Jira GRW-788 — `qty` counts held units too; the dates are the expired ones' only (null when every refused unit is held).
  const held = Math.min(e.qty, Math.max(0, e.held ?? 0));
  const since = e.since ?? e.on ?? '';
  return {
    key: expiryKey(p.id, size?.id),
    productId: p.id,
    variantId: size?.id ?? null,
    inDate: sellableOf(p, size, false),
    expired: e.qty - held,
    held,
    date: since,
    since: e.on !== null && e.since !== null && e.on !== e.since,
  };
}

export type NoteKey = 'only' | 'none' | 'onlySince' | 'noneSince' | 'onlyHeld' | 'noneHeld' | 'onlyHeldExpired' | 'noneHeldExpired';

/** The message key and its values, for `payFlow.expiry.*` in en.json / hi.json. "2 Dec"; the year only when it is not this year's. */
export function noteWords(n: ExpiredNote, locale: string, thisYear: string): { key: NoteKey; values: { inDate: number; expired: number; held: number; date: string } } {
  // "2 Dec 2026" → "2 Dec" in the current year: the till is read in a hurry.
  const full = n.date ? batchDate(n.date, locale) : '';
  const date = n.date.startsWith(`${thisYear}-`) ? full.replace(new RegExp(`\\s*${thisYear}$`), '') : full;
  const some = n.inDate > 0;
  // Jira GRW-788 (AC-03) — a held batch is said as held ("held by the owner"), never as expired.
  const key: NoteKey =
    n.held > 0
      ? n.expired > 0
        ? some ? 'onlyHeldExpired' : 'noneHeldExpired'
        : some ? 'onlyHeld' : 'noneHeld'
      : some
        ? n.since ? 'onlySince' : 'only'
        : n.since ? 'noneSince' : 'none';
  return { key, values: { inDate: n.inDate, expired: n.expired, held: n.held, date } };
}

/**
 * The server's refusal of a bill (400, `reason: 'expired'`): which product (size) it was about, and (Jira GRW-788) whether units on
 * hold were part of it (`held` > 0 in the body). Null for any other refusal.
 */
export function expiredRefusal(body: unknown): { productId: string; variantId: string | null; held: boolean } | null {
  const b = body as { reason?: unknown; productId?: unknown; expiredVariantId?: unknown; held?: unknown } | null | undefined;
  if (!b || b.reason !== 'expired' || typeof b.productId !== 'string') return null;
  return { productId: b.productId, variantId: typeof b.expiredVariantId === 'string' ? b.expiredVariantId : null, held: typeof b.held === 'number' && b.held > 0 };
}

/** The bill's product lines as sent: "Sell anyway" rides on each line it was said for (the server checks who said it). */
export function withSellAnyway(lines: readonly SoldProduct[], anyway: ReadonlySet<string>): Array<SoldProduct & { sellExpired?: true }> {
  if (anyway.size === 0) return [...lines];
  return lines.map((l) => (anyway.has(expiryKey(l.productId, l.variantId)) ? { ...l, sellExpired: true as const } : l));
}

/** Who may say "Sell anyway": the owner and a manager. The server refuses anyone else (403); the till does not offer it. */
export const maySellExpired = (role: string | null | undefined, pages?: object | null): boolean => !pages && (role === 'owner' || role === 'manager');
