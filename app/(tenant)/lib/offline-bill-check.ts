import type { PaymentMode } from './api-types';
import type { SlipSent } from './print/offline-slips';

/**
 * Jira GRW-796 — what a bill kept on this device looks like, whether one may be kept, and whether one can still be read.
 * Plain functions: `offline-bills.ts` is the only file that opens the store.
 */

export interface OfflineOrderBody {
  [key: string]: unknown;
  idempotencyKey: string;
  location: string;
  /** `takenBy`: the login that took it; another may send it. */
  offline: {
    deviceKey: string; tokenNo: number; takenAt: string; takenBy?: string; bill?: PaperOfBill;
    /** Jira GRW-803 (FR-1, FR-3) — who took the money, and the till's signature of the bill with that person's key on this device. */
    soldBy?: string; signature?: string;
    /**
     * Review of GRW-803 round 3 (M2) — the sale's second signature, with the customer removed: it takes the place of `signature` once their
     * name and phone are let go of, and the bill then says `customerRemoved`.
     */
    bareSignature?: string;
    customerRemoved?: true;
    /** Jira GRW-808 (FR-4, FR-5) — the kitchen slips the till printed for it, or that the kitchen did not get. Not signed: no money. */
    slips?: SlipSent[];
  };
}

/** What one line was given, and by which offer, as the server's quote said it: a return needs to know which line was free. */
export interface LineOffer {
  offerId: string | null;
  kind: 'bogo' | 'coupon';
  offMinor: number;
}

/** Jira GRW-801 — one line's GST: its rate (null: none set), what it is charged on, and the GST in it or on top of it. */
export interface LineGst {
  rateBp: number | null;
  taxableMinor: number;
  taxMinor: number;
}

/** Jira GRW-798 — what the customer's paper says: the server saves this, and puts what it makes of the bill beside it. */
export interface PaperOfBill {
  totalMinor: number;
  offMinor: number;
  /** What was added to the lines; GST inside the prices adds nothing. */
  taxMinor: number;
  taxOnTop: boolean;
  /** As the body's `products`, in their order: a product deleted since is saved by its name. */
  lines: Array<{ name: string; size?: string; offers?: LineOffer[]; rateBp?: number | null; taxableMinor?: number; taxMinor?: number }>;
  /** Jira GRW-801 — the version of the shared money rules the till worked it out with. */
  rulesVersion?: number;
  /** Security review of GRW-801 (#1) — the paper said "GST included", from the till's copy: the server judges it by its own registration. */
  gstShown?: boolean;
  /** Jira GRW-805 — a salon's bill: one line per service, in the body's order, with the copy's price and minutes. */
  services?: Array<{ name: string; listMinor?: number; minutes?: number }>;
}

/** Jira GRW-805 — one service on a salon's kept bill, as the till's copy had it. */
export interface KeptService {
  serviceId: string;
  name: string;
  minutes: number;
  listMinor: number;
  paidMinor: number;
  offerId?: string;
}

/** FR-10 — a kept bill, whole. Stored as JSON text, so an app update never reshapes one that waits (BR-2). */
export interface KeptBill {
  v: 1;
  /** The dashboard's build that kept it. */
  app: string;
  tenantId: string | null;
  branch: string;
  letter: string;
  tokenNo: number;
  /** The branch's own day: what the token counts by. */
  day: string;
  takenAt: string;
  lines: Array<{
    productId: string; variantId?: string; addons?: string[]; name: string; size?: string; qty: number; listMinor: number; paidMinor: number; offers?: LineOffer[];
    /** Jira GRW-801 (FR-4) — the line's GST as the till worked it out from its copy of the rules. Absent: worked out by the server. */
    gst?: LineGst;
  }>;
  rulesVersion?: number;
  /** Security review of GRW-801 (#1) — the paper printed "GST included" (`taxInsideOfLines`). */
  gstShown?: boolean;
  /** Jira GRW-805 — a salon's walk-in: its services, in the order they were rung up (BR-1). Absent: a bill of products. */
  services?: KeptService[];
  /** Below 0: a total the desk typed up. */
  discountMinor: number;
  offers: { offMinor: number; couponCode?: string };
  /** `quoted` — the server had worked out this bill's offers and GST; without it a shop that adds GST on top has none here. */
  gst: { onTop: boolean; taxMinor: number; quoted: boolean };
  totalMinor: number;
  payments: Array<{ mode: PaymentMode; amountMinor: number }>;
  /** A customer on file: the id alone. A new one, as typed: the server makes them from it. */
  customer: { id?: string; name?: string; phone?: string };
  /** Jira GRW-809 — an order that waits for its money: nothing has been paid. */
  pending?: true;
  /** Jira GRW-809 — a delivery app's order: paid to the app, not at the counter. */
  app_order?: { channel: string; ref: string };
  /** What is sent to the server. */
  body: OfflineOrderBody;
  /**
   * Jira GRW-803 (FR-5) — the customer's name and number, closed with the business's seal key at a sign-out (`till-people.ts`): AES-GCM, base64.
   * Not sent while closed; a login of the same business opens it again.
   */
  /** Review S7 — `keyId`: which of this device's seal keys closed it. */
  sealed?: { iv: string; data: string; keyId?: string };
}

/** A bill to keep. Its token is given in the store, with the bill; `bodyFor` writes it into what is sent. */
export type NewBill = Omit<KeptBill, 'v' | 'app' | 'tokenNo' | 'body'> & { id: string; bodyFor: (tokenNo: number) => OfflineOrderBody };

/** The bill as the store holds it: a few columns to list it by, and the bill itself as text. */
export interface BillRow {
  id: string;
  tenantId: string | null;
  branch: string;
  /** Null for a bill moved from the old store: it did not say. */
  day: string | null;
  tokenNo: number | null;
  token: string;
  takenAt: string;
  totalMinor: number;
  state: 'waiting' | 'refused';
  /** Why the server refused it, in its own words; shown beside Retry. */
  reason?: string;
  /** And its code: `idempotency_key_in_use` — an earlier version of this bill is saved, so Retry can never send it. */
  code?: string;
  /** Jira GRW-797 — the number the sale of this key goes by, when the server said one: this bill is saved already. */
  savedAs?: string;
  /** Jira GRW-798 — the login that gave it to the server unsaved, the first time: a manager does not remove their own. */
  givenBy?: string;
  /** Jira GRW-797 (FR-3) — how often the server failed on it, and when it is sent next (epoch ms). Stored: a reload does not begin the wait again. */
  tries?: number;
  nextAt?: number;
  /** The write that put it here, new each time the till says of it that it is kept: a failed write is taken back by this. */
  write?: string;
  json: string;
}

/** A row or an entry with nothing said of it yet: what the server answered last is written anew, whole. */
export function unsaid<T extends object>(row: T): Omit<T, 'reason' | 'code' | 'savedAs' | 'tries' | 'nextAt'> {
  const { reason: _reason, code: _code, savedAs: _savedAs, tries: _tries, nextAt: _nextAt, ...rest } = row as T & Partial<BillRow>;
  return rest as Omit<T, 'reason' | 'code' | 'savedAs' | 'tries' | 'nextAt'>;
}

export type StoredBill = Omit<BillRow, 'json'> & {
  body: OfflineOrderBody;
  /** Kept by a newer app than this one: shown and counted, never sent by this one. */
  newer: boolean;
  /** Jira GRW-803 — its customer is closed after a sign-out: never sent until a login of this business opens it. */
  sealed?: true;
};

/**
 * A bill of this business, also at a branch closed since: `/me` lists open branches only. One of the old list does not say whose it is:
 * it goes by its branch.
 */
export const ofBusiness = (row: { tenantId?: string | null; branch: string }, who: { tenantId: string | null; branches: readonly string[] }): boolean =>
  row.tenantId && who.tenantId ? row.tenantId === who.tenantId : who.branches.includes(row.branch);

export const TOKEN_MAX = 9999;
const MAX_LINES = 30;
/** As the server's paper (`bill.services`). */
const MAX_SERVICES = 20;
const MAX_PAYMENTS = 4;

/** "A12": the letter and the count, two digits at least — the server writes the same. */
export const offlineTokenOf = (letter: string, n: number): string => `${letter}${String(n).padStart(2, '0')}`;

const money = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
const text = (s: unknown): s is string => typeof s === 'string' && s !== '';

/** Why this bill may not be kept — a code, never what is on the bill — or null when it may. */
export function problemOf(b: NewBill): 'id' | 'lines' | 'payments' | 'amount' | 'total' | 'paid' | null {
  if (![b.id, b.branch, b.day].every(text) || Number.isNaN(Date.parse(b.takenAt)) || !/^[A-Z]{1,2}$/.test(b.letter)) return 'id';
  // Jira GRW-805 (Validations) — a salon's bill: one service or more, each from the copy, with its minutes over 0; its products may be none.
  const services = b.services ?? [];
  if (services.length > MAX_SERVICES || services.some((s) => !text(s.serviceId) || !Number.isInteger(s.minutes) || s.minutes < 1)) return 'lines';
  if (b.lines.length + services.length < 1 || b.lines.length > MAX_LINES || b.lines.some((l) => !text(l.productId) || !Number.isInteger(l.qty) || l.qty < 1)) return 'lines';
  // Jira GRW-809 — an order still to be paid, or paid to a delivery app, takes no money at this counter.
  const unpaidHere = Boolean(b.pending || b.app_order);
  if (unpaidHere ? b.payments.length !== 0 : b.payments.length < 1 || b.payments.length > MAX_PAYMENTS) return 'payments';
  const amounts = [b.totalMinor, b.offers.offMinor, b.gst.taxMinor, ...b.lines.flatMap((l) => [l.listMinor, l.paidMinor]), ...services.flatMap((s) => [s.listMinor, s.paidMinor]), ...b.payments.map((p) => p.amountMinor)];
  if (!amounts.every(money) || !Number.isInteger(b.discountMinor)) return 'amount';
  // A service is paid what its share of the bill is: the services and products, as paid, are the total (no GST on top, no offer, as online).
  if (services.length > 0) {
    if (b.offers.offMinor !== 0 || b.gst.taxMinor !== 0 || services.reduce((n, s) => n + s.paidMinor, 0) + b.lines.reduce((n, l) => n + l.paidMinor, 0) !== b.totalMinor) return 'total';
    return b.payments.reduce((n, p) => n + p.amountMinor, 0) === b.totalMinor ? null : 'paid';
  }
  const lines = b.lines.reduce((n, l) => n + l.listMinor, 0);
  if (lines - b.discountMinor - b.offers.offMinor + (b.gst.onTop ? b.gst.taxMinor : 0) !== b.totalMinor) return 'total';
  return unpaidHere || b.payments.reduce((n, p) => n + p.amountMinor, 0) === b.totalMinor ? null : 'paid';
}

/** Two tries of one bill: the same but for the moment and the token. */
export function sameBill(kept: string, bill: NewBill): boolean {
  const { offline: _then, ...was } = (JSON.parse(kept) as KeptBill).body;
  const { offline: _now, ...now } = bill.bodyFor(0);
  return JSON.stringify(was) === JSON.stringify(now);
}

/**
 * What is sent for a kept bill: the body, and what its paper says. Worked out as it is read, so a bill kept before Jira GRW-798 has it too.
 * One of the old list has no record of its lines, and goes without. `public/sw.js` has the same in its own words.
 */
export function toSend(kept: KeptBill): OfflineOrderBody {
  if (!Array.isArray(kept.lines) || !kept.gst || !kept.offers || !kept.body.offline) return kept.body;
  const { gst, offers, totalMinor } = kept;
  const lines = kept.lines.map((l) => ({
    name: l.name?.trim().slice(0, 300) || 'Item', ...(l.size?.trim() ? { size: l.size.trim().slice(0, 200) } : {}), ...(l.offers ? { offers: l.offers } : {}),
    ...(l.gst ? { rateBp: l.gst.rateBp, taxableMinor: l.gst.taxableMinor, taxMinor: l.gst.taxMinor } : {}),
  }));
  // Jira GRW-805 — a salon's bill says its services too, as the copy had them.
  const services = Array.isArray(kept.services) && kept.services.length > 0 ? kept.services.map((x) => ({ name: x.name?.trim().slice(0, 300) || 'Service', listMinor: x.listMinor, minutes: x.minutes })) : null;
  const bill = {
    totalMinor, offMinor: offers.offMinor, taxMinor: gst.onTop ? gst.taxMinor : 0, taxOnTop: gst.onTop, lines, ...(kept.rulesVersion ? { rulesVersion: kept.rulesVersion } : {}), ...(kept.gstShown ? { gstShown: true } : {}),
    ...(services ? { services } : {}),
  };
  return { ...kept.body, offline: { ...kept.body.offline, bill } };
}

/** A row of the store as a bill, or null when it cannot be read (FR-9). */
export function readRow(row: unknown): StoredBill | null {
  const r = row as BillRow | null;
  if (!r || ![r.id, r.branch, r.token, r.takenAt, r.json].every(text) || !Number.isFinite(r.totalMinor)) return null;
  if (r.state !== 'waiting' && r.state !== 'refused') return null;
  try {
    const { json, ...rest } = r;
    const kept = JSON.parse(json) as KeptBill | null;
    const newer = (kept?.v ?? 0) > 1;
    if (!newer && (!kept?.body || typeof kept.body !== 'object')) return null;
    return { ...rest, body: newer ? kept!.body : toSend(kept!), newer, ...(kept?.sealed ? { sealed: true as const } : {}) };
  } catch {
    return null;
  }
}

export interface Damaged {
  raw: string;
  branch: string | null;
}
/** The business a damaged record still names, when its text can be read at all. */
export function businessOf({ raw }: Damaged): string | null {
  try {
    const { tenantId } = JSON.parse(raw) as { tenantId?: unknown };
    return text(tenantId) ? tenantId : null;
  } catch {
    return null;
  }
}

/**
 * FR-6 · FR-9 — the old store's one text, taken apart: each bill a row of its own, its text as it was; what cannot be read is
 * set aside by itself, so one bad entry never empties the list.
 */
export function readOldBills(raw: string): { rows: BillRow[]; damaged: Damaged[] } {
  let all: unknown;
  try {
    all = JSON.parse(raw);
  } catch {
    all = null;
  }
  if (!Array.isArray(all)) return { rows: [], damaged: [{ raw, branch: null }] };
  const rows: BillRow[] = [];
  const damaged: Damaged[] = [];
  for (const entry of all as unknown[]) {
    const e = (entry ?? {}) as Record<string, unknown> & { body?: Partial<OfflineOrderBody> };
    const row = {
      id: e.id,
      tenantId: null,
      branch: e.branch,
      day: null,
      tokenNo: e.body?.offline?.tokenNo ?? null,
      token: e.token,
      takenAt: e.takenAt,
      totalMinor: e.totalMinor,
      state: e.state === 'failed' ? 'refused' : 'waiting',
      ...(typeof e.reason === 'string' ? { reason: e.reason } : {}),
      ...(typeof e.code === 'string' ? { code: e.code } : {}),
      ...(typeof e.savedAs === 'string' ? { savedAs: e.savedAs } : {}),
      ...(typeof e.tries === 'number' && typeof e.nextAt === 'number' ? { tries: e.tries, nextAt: e.nextAt } : {}),
      json: JSON.stringify(entry),
    } as BillRow;
    if (readRow(row)) rows.push(row);
    else damaged.push({ raw: JSON.stringify(entry), branch: typeof e.branch === 'string' ? e.branch : null });
  }
  return { rows, damaged };
}
