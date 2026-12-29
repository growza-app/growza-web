import type { WaitingOnTills } from './tills';
/**
 * Jira GRW-222 — the shapes `/api/v1/home` and `/api/v1/home/day-summary` send.
 *
 * Their own file for the reason `report-types.ts` has one: `api-types.ts` is at
 * the line-count cap, and a screen's wire types sit better beside each other
 * than appended to the end of every other screen's.
 */
export type HomePeriod = 'today' | 'week' | 'month';
export type PaymentModeKey = 'upi' | 'cash' | 'card' | 'other' | 'not_recorded';

export interface PaymentModeSlice {
  mode: PaymentModeKey;
  /** Minor units. */
  revenueMinor: number;
}

export interface HomeOverview {
  /** Jira GRW-799 — bills these figures lack. */
  waitingOnTills?: WaitingOnTills;
  locationId: string | null;
  timezone: string;
  money: {
    period: HomePeriod;
    revenueMinor: number;
    previousRevenueMinor: number;
    /** Null when the previous period took nothing — shown as no badge, never "↑ ∞". */
    deltaPct: number | null;
    bookings: number;
    newCustomers: number;
    cameBackPct: number | null;
    byPaymentMode: PaymentModeSlice[];
    /** What the period's bills took for products. Optional so an older API does not break the Home. */
    products?: { revenueMinor: number; units: number; topName: string | null; topUnits: number };
  };
  /** The graph's span follows the period: this week for Today and Week, this month for Month. */
  week: { span: 'week' | 'month'; revenueMinor: number; days: Array<{ date: string; weekday: string; revenueMinor: number; future: boolean }> };
  attention: { notMarkedDone: number; cancelledToday: number };
  /** Every active branch, primary first. More than one is what "multi-branch" means. */
  branches: Array<{ id: string; name: string; isPrimary: boolean; bookingsToday: number; revenueTodayMinor: number; revenueMinor: number }>;
  hoursToday: { opensAt: string | null; closesAt: string | null; afterClose: boolean };
  /**
   * Jira GRW-406 — today's tokens whatever the period, for the owner Home's "Tokens today" card: the branch asked
   * for (or all), and every open branch. Optional so an older API does not break the Home.
   */
  tokensToday?: TokenCountsToday & { byBranch: Array<TokenCountsToday & { id: string; name: string }> };
}

/**
 * Jira GRW-406 — issued = waiting + served + left + cancelled; served = with a stylist + paid; left = went without
 * being served; cancelled = the visit behind it was cancelled or missed (counted there, not as left).
 */
export interface TokenFigures {
  issued: number;
  /** Review round 2 of Jira GRW-406 — optional only so an older API does not break the screens. */
  waiting?: number;
  served: number;
  paid: number;
  left: number;
  cancelled: number;
}
export interface TokenCountsToday extends TokenFigures {
  waiting: number;
  withStylist: number;
}

/**
 * The end of a SHOP's day — a restaurant, a retail branch, any business with no diary.
 *
 * The same route answers both shapes and says which one it sent (`kind`), because the question is the same
 * question and only the business differs. None of the diary's rows are here: a counter takes no bookings,
 * nobody fails to turn up for one, and the day belongs to what sold rather than to who was on shift.
 */
/** Owner, 2026-11-06 — the day's counter cash: what came in less what was handed back. Can be negative. */
export interface CashDrawerFigure {
  takenMinor: number;
  refundedMinor: number;
  /** Owner decision D23 (Jira GRW-780 fix pass) — cash paid to suppliers today; it left the drawer. Absent from an older API. */
  paidOutMinor?: number;
  inDrawerMinor: number;
}

export interface ShopDaySummary {
  /** Jira GRW-799 — bills these figures lack. */
  waitingOnTills?: WaitingOnTills;
  kind: 'shop';
  date: string;
  locationId: string | null;
  orders: number;
  /** What the bills were paid, net of what came back — the figure Home shows. */
  takingsMinor: number;
  byChannel: Array<{ channel: string; orders: number; billedMinor: number }>;
  /** Billed, not received: the marketplace's commission is not taken off. */
  channelCaveat: string;
  topSellers: Array<{ name: string; sizeLabel: string | null; units: number; takingsMinor: number }>;
  /** What the day's counter bills were charged below their price, and on how many. Absent from an older API. */
  givenAway?: { minor: number; bills: number };
  /** Owner, 2026-11-06 — the day's counter cash (`CashDrawerFigure`). Absent from an older API. */
  cashDrawer?: CashDrawerFigure;
  /** `closed` only on a branch that has been shut since it traded — absent, never false. */
  branches?: Array<{ id: string; name: string; orders: number; takingsMinor: number; closed?: boolean }>;
}

export interface DaySummary {
  /** Jira GRW-799 — bills these figures lack. */
  waitingOnTills?: WaitingOnTills;
  kind?: 'diary';
  date: string;
  locationId: string | null;
  revenueMinor: number;
  bookings: number;
  done: number;
  notDone: number;
  byPaymentMode: PaymentModeSlice[];
  /**
   * Jira GRW-363 — `key: 'unassigned'` marks the no-stylist row; its `name` is English, so Home words it.
   *
   * Jira GRW-450 — `locationId` is the stylist's own branch, sent only on the all-branches summary, where the
   * list mixes them. Absent on a branch's own summary and on the no-stylist row.
   */
  staff: Array<{ id: string; name: string; bookings: number; revenueMinor: number; key?: 'unassigned'; locationId?: string | null }>;
  /** What the day's bills took for products (with a visit or alone); the staff rows are services only. Absent from an older API. */
  productsMinor?: number;
  /** Owner, 2026-11-06 — what the day's bills were charged below their price, and on how many. Absent from an older API. */
  givenAway?: { minor: number; bills: number };
  /** Jira GRW-222 — who the day was for. */
  clients: {
    served: number;
    newClients: number;
    newNames: Array<{ id: string; name: string | null; phone?: string }>;
    cameBack: number;
    rebooked: number;
    noShows: number;
    noShowNames: Array<{ id: string; name: string | null; phone?: string }>;
    walkedOut: number;
    topSpenders: Array<{ id: string; name: string | null; phone?: string; revenueMinor: number }>;
    byChannel: { whatsapp: number; counter: number };
    tomorrowBookings: number;
  };
  /** Jira GRW-406 — today's tokens. Optional so an older API does not break the sheet. */
  tokens?: TokenFigures;
  /**
   * Jira GRW-450 — how each branch did, sent only when no branch was asked for and there is more than one.
   *
   * Absent is the normal case: a branch's own summary, and every one-branch business.
   */
  branches?: Array<{ id: string; name: string; bookings: number; revenueMinor: number; done: number; closed?: boolean }>;
}

/** Jira GRW-222 — one walk-in waiting to be seen, first come first served. */
export interface QueueEntry {
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  /** Owner, 2026-12-29 — a client who is a number alone, where this login may see it. Read through `queueName`. */
  customerNumber?: string;
  /** Review, 2026-12-29 — there IS a client on file, a number alone, and this login is not sent the number. */
  guestOnFile?: boolean;
  serviceIds: string[];
  serviceNames: string[];
  offerId: string | null;
  /** QA 2026-12-29 — the package it was issued with: its name, and its price and services as they were then. Absent from an older API. */
  offerTitle?: string | null;
  comboPriceMinor?: string | null;
  offerServiceIds?: string[] | null;
  /** When they were added — which is when they arrived. */
  addedAt: string;
  /** Jira GRW-284 — the number the client is told, per branch per day. */
  tokenNo: number | null;
  /** Jira GRW-379 — the branch they wait at. Optional so an older API does not break the list. */
  locationId?: string;
}

/**
 * Jira GRW-403 (epic GRW-283) — where a token is. Derived on the server from its visit (`TOKEN_STATE_SQL`), never
 * stored: waiting, with a stylist, paid, or left without being served.
 */
export type TokenState = 'waiting' | 'with_stylist' | 'paid' | 'left' | 'cancelled';

/** Jira GRW-403 — one token of the day, with the visit behind it once there is one. */
export interface TokenRow {
  id: string;
  tokenNo: number | null;
  state: TokenState;
  customerId: string | null;
  /** Null when the client gave neither a name nor a number (GRW-403 review): show a translated "No name". */
  customerName: string | null;
  customerPhone: string | null;
  /** Owner, 2026-12-29 — a client who is a number alone, where this login may see it. Read through `queueName`. */
  customerNumber?: string;
  /** Review, 2026-12-29 — there IS a client on file, a number alone, and this login is not sent the number. */
  guestOnFile?: boolean;
  serviceIds: string[];
  serviceNames: string[];
  offerId: string | null;
  addedAt: string;
  locationId: string;
  appointmentId: string | null;
  /** Jira GRW-405 — issued when a client with a booking arrived; the visit's time is the booked time. */
  booked: boolean;
  /** Every leg of the visit, earliest first. */
  legIds: string[];
  providerId: string | null;
  providerName: string | null;
  visitStartAt: string | null;
  /** Minor units; null until paid. */
  paidMinor: number | null;
  paymentMode: string | null;
}

export interface TokenBoard {
  date: string;
  counts: { issued: number; waiting: number; withStylist: number; paid: number; left: number; cancelled: number };
  tokens: TokenRow[];
}
