import type { TillMoneyRules } from './money';
import type { AddonGroup, Product, ProductCategory } from './api-types';

/** Jira GRW-799 — the tills, as the API says them. */

/**
 * Jira GRW-806 (FR-2) — one leg of today's bookings of a branch, as the till keeps it: time, the guest's name, the service and its price, the
 * stylist, the state. Never a phone number, a note or a form's answer.
 */
export interface TillBookingLeg {
  id: string;
  bookingGroupId: string | null;
  startAt: string;
  endAt: string;
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  customerId: string | null;
  customerName: string | null;
  serviceId: string | null;
  serviceName: string;
  priceMinor: string | null;
  offerId: string | null;
  offerTitle: string | null;
  comboPriceMinor: string | null;
  providerId: string | null;
  providerName: string | null;
  locationId: string;
  /** Jira GRW-806 (review F2) — paid for ahead on an earlier visit (a leg moved to a later day while its money was taken offline): ₹0 here. */
  prepaidMinor?: string | null;
  prepaidAt?: string | null;
}
/** `GET /api/v1/till-pack/bookings`. `shown: false`: this login does not take a booking's payment; the till keeps none. */
export interface TillBookings {
  day: string | null;
  endsAt: string | null;
  /** Review R2 — the branch's zone: "today" for a booking's payment is its day there. Absent from a server before it. */
  zone?: string;
  at: string;
  of?: { user: string | null; tenant: string; branch: string; role?: string | null; rights?: string };
  shown: boolean;
  bookings: TillBookingLeg[];
}

/** Jira GRW-800 — `GET /api/v1/till-pack`: one branch's shelf for a till with no internet, or what changed on it. `check`: the `v` of all its rows, XORed. */
export interface TillPack {
  /** Its first 13 digits: the server's time in ms. */
  version: string;
  /** Jira GRW-804 (FR-1) — when its counts were read, by the server's clock. Absent: a server from before 804. */
  stockAt?: string;
  /** Whose session asked for it, and of which branch. Absent: a server from before it said so. */
  of?: { user: string | null; tenant: string; branch: string; role?: string | null; /** What they may do now, as `/me` says it (`rights`). */ rights?: string };
  full: boolean;
  rows: number;
  check: number;
  products: Array<Product & { v: string }>;
  removed: string[];
  categories?: ProductCategory[];
  addons?: { groups: AddonGroup[]; products: Record<string, string[]> };
  /** Jira GRW-801 (FR-2) — the money rules a till works a bill out with when there is no internet. Absent: as they were, or a server from before. */
  money?: TillMoneyRules;
  /** Jira GRW-802 (FR-1) — what heads the receipt printed with no internet. Sent whole each time. Absent: a server from before 802. */
  paper?: ReceiptHead;
  /** Jira GRW-805 (FR-1) — a business that sells services: the branch's services, packages and staff. Absent: as they were, or none. */
  salon?: TillSalon;
  /** Jira GRW-808 (FR-1) — a kitchen's stations and which category goes to which. Absent: as they were, no kitchen, or a server from before. */
  kitchen?: TillKitchenCopy;
}

/**
 * Jira GRW-808 (FR-1) — a branch's kitchen stations in the owner's order, and the station of each category that has one. A dish of any other
 * category goes to the default station, Kitchen. No stations: one slip, with no station on it, as online.
 */
export interface TillKitchenCopy {
  stations: Array<{ id: string; name: string; sortOrder: number }>;
  categoryStation: Record<string, string>;
}

/**
 * Jira GRW-805 (FR-1) — what a salon's till bills a walk-in's services with when there is no internet. No customer, no booking (D3): the
 * diary is not on the device, so the till cannot say who is free.
 */
export interface TillSalon {
  services: Array<{ id: string; name: string; categoryName: string | null; durationMin: number; priceMinor: string | null; imageUrl: string | null; catalogKey: string | null; locationId: string }>;
  packages: Array<{ id: string; title: string; serviceIds: string[]; comboPriceMinor: string; visibleWeekdays: number[] | null; visibleFrom: string | null; visibleUntil: string | null }>;
  /** Hours: 0 = Sunday, the branch's wall time. */
  staff: Array<{ id: string; displayName: string; title: string | null; photoUrl: string | null; sortOrder: number | null; hours: Array<{ weekday: number; start: string; end: string }> }>;
}

/**
 * Jira GRW-802 (FR-1, BR-5) — the business as its bills name it: the branch's address, its phone, its GSTIN. `collectsTax` false: a business
 * that does not collect GST, whose receipt prints no GST lines.
 */
export interface ReceiptHead {
  name: string;
  legalName: string | null;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  collectsTax: boolean;
  fssai: string | null;
  footer: string | null;
  returnLine?: unknown;
}

/** What a till says it still holds. No name, no phone, no item. */
export interface TillReport {
  location: string;
  waiting: { count: number; amountMinor: number };
  refused: number;
  damaged: number;
  oldestAt: string | null;
  appVersion: string | null;
  freeBytes: number | null;
  /** Its screen is up. */
  open: boolean;
  /** By the till's own day: the last bill number it gave, and how many of that day's bills are still here. */
  tokens: Array<{ day: string; given: number; held: number }>;
}

export interface TillInLine {
  letter: string;
  name: string | null;
  /** Said only when more than one branch is asked for. */
  branch: string | null;
  count: number;
  amountMinor: number;
  lastSeenAt: string;
  timezone: string;
  /** Why it may hold more than it told of: silent with its screen up, not online on a working day, or seen since and silent about what it holds. */
  away: 'last_online' | 'not_today' | 'not_said' | null;
  /** The time to say with `away`. */
  since: string;
}
/** Beside a day's figures: the bills they lack. Absent when no till waits, and for a sign-in that may not see the tills. */
export interface WaitingOnTills {
  count: number;
  amountMinor: number;
  lastSeenAt: string;
  tills: TillInLine[];
}

export interface TokenGap {
  day: string;
  given: number;
  arrived: number;
  held: number;
  missing: number;
  /** Ten at most; none while some are still on the till, for then nobody knows which are which. */
  tokens: string[];
}
export interface TillRow {
  id: string;
  letter: string;
  name: string | null;
  branch: string;
  locationId: string;
  timezone: string;
  lastUsedBy: string | null;
  lastSeenAt: string;
  /** When it last said what it holds; null: never. */
  saidAt: string | null;
  /** Null: it never said. */
  waiting: { count: number; amountMinor: number; oldestAt: string | null } | null;
  refused: number;
  damaged: number;
  appVersion: string | null;
  freeBytes: number | null;
  /** It said what it holds in the last few minutes. */
  online: boolean;
  lost: { at: string; note: string | null; by: string | null } | null;
  gaps: TokenGap[];
  /** Blind QA re-test (Q2, GRW-807) — its check was started again and it has not taken it yet: until when it may. Absent from a server before. */
  checkOpenUntil?: string | null;
}

/** Seen later than this after its last word: it is there, and does not say what it holds. */
const MUTE_MS = 10 * 60_000;
export const isMute = (x: Pick<TillRow, 'online' | 'saidAt' | 'lastSeenAt'>): boolean => !x.online && x.saidAt !== null && Date.parse(x.lastSeenAt) - Date.parse(x.saidAt) > MUTE_MS;

/** When a till was last seen, in its branch's own clock: "4:10 pm" (in Hindi "4:10", for "बजे" follows), and the day unless that is today. */
export function seenAt(iso: string, timeZone: string, locale: string, now = Date.now()): { time: string; day: string | null } {
  const at = Date.parse(iso);
  const dayOf = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(t);
  return {
    time: new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone })
      .formatToParts(at)
      .filter((p) => locale !== 'hi' || p.type !== 'dayPeriod')
      .map((p) => p.value)
      .join('')
      .toLowerCase()
      .replace(/\s/g, ' ')
      .trim(),
    day: dayOf(at) === dayOf(now) ? null : new Intl.DateTimeFormat(`${locale}-IN`, { day: 'numeric', month: 'short', timeZone }).format(at),
  };
}
