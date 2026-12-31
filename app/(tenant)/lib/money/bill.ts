/*
 * COPY — do not edit here. Copied from the growza API repo, shared/src/money/bill.ts, at commit f7af382f (Jira GRW-801).
 * The dashboard pins @growza-app/shared 1.0.89, which has no money rules yet; this copy stands in until a published shared has them,
 * then these imports move to '@growza-app/shared' and the folder goes. Change the API's file and copy it again; money-rules.test.ts
 * runs the API's own fixed cases against this copy. The one change: relative imports without '.js'.
 */
import { applyOffers, couponRefusal, runsOn, type AppliedOffer, type BogoRule, type CouponNo, type CouponTerms } from './offers';
import { lineGst, rateFor, type GstRules } from './gst';
import { spreadDiscount } from './paise';
import { couponCodeHash } from './code-hash';

/**
 * Jira GRW-801 — a whole bill of products rung up and paid at once, worked out the one way: the API's quote and payment, and the till
 * with no internet. BR-1 — whole paise, one rounding rule, one order: the row's price (typed for one piece, BR-4), then the buy-get
 * offers, then the bill's discount or the coupon (they do not stack: the larger stays), then the points, then the GST. The till sends
 * each line with its share of the discount in `paidMinor` and its price before it in `drawnMinor`; `applyOffers` puts the discount after
 * the offers.
 */

/**
 * The version of this arithmetic. A bill kept offline says which one worked it out (`rulesVersion`), so a server with a newer one
 * knows the figures were not its own. Goes up whenever a rule here changes what a bill comes to.
 */
export const MONEY_RULES_VERSION = 1;

export interface BillLineIn {
  productId: string;
  qty: number;
  /** What the line comes to before any offer: its pieces at their price, less its share of the bill's discount. */
  paidMinor: number;
  /** Its pieces at their price, before that share (`applyOffers`). */
  drawnMinor?: number;
  /** Its pieces at their catalogue price: the most a buy-get offer frees of it (`applyOffers`). */
  listMinor?: number;
  /** The GST rate it is rung up at (`rateFor`); null: none. */
  rateBp: number | null;
}

export interface BillLineOut {
  /** What its offers and the coupon take off it. */
  offerMinor: number;
  offers: AppliedOffer[];
  /** What it is charged after them. */
  chargedMinor: number;
  /** And after the points: what the GST is worked out on. */
  netMinor: number;
  rateBp: number | null;
  taxableMinor: number;
  taxMinor: number;
}

export interface BillOut {
  lines: BillLineOut[];
  bogo: AppliedOffer[];
  /** The coupon as it was taken; null when there is none, or the discount was kept instead (`kept`). */
  coupon: AppliedOffer | null;
  kept: 'coupon' | 'discount' | null;
  /** What the lines come to after their buy-get offers, before the coupon: what a coupon's minimum is measured against. */
  billMinor: number;
  /** What the offers and the coupon take off. */
  offersMinor: number;
  /** GST: added on top, or inside the prices (then `dueMinor` does not grow by it). */
  taxMinor: number;
  taxOnTop: boolean;
  /** What the guest pays. Lines − offers − points + GST on top, to the paisa. */
  dueMinor: number;
}

export function workOutBill(input: {
  lines: readonly BillLineIn[];
  bogo: readonly BogoRule[];
  /** A coupon judged good for this bill (`couponRefusal`), with no use counted per guest. */
  coupon?: Pick<CouponTerms, 'id' | 'name' | 'code' | 'offBp' | 'offMinor'> | null;
  /**
   * The bill's own discount. In the lines already (`drawnMinor` less `paidMinor`) when no coupon is typed; with one typed the till asks with
   * the lines at their prices, and the discount comes off here unless the coupon is the one kept.
   */
  discountMinor?: number;
  /** A code was typed, judged good or not: the lines are at their prices, and the discount is not in them. */
  couponTyped?: boolean;
  pointsMinor?: number;
  taxOnTop: boolean;
}): BillOut {
  const discountMinor = Math.max(0, input.discountMinor ?? 0);
  const plain = applyOffers(input.lines, input.bogo, null);
  const bogo = plain.applied;
  const billMinor = plain.paidMinor.reduce((s, p) => s + p, 0) - plain.offMinor;
  let offers = plain;
  let kept: BillOut['kept'] = null;
  if (input.coupon) {
    const withCoupon = applyOffers(input.lines, input.bogo, input.coupon);
    const couponMinor = withCoupon.coupon?.offMinor ?? 0;
    kept = discountMinor > 0 ? (couponMinor >= discountMinor ? 'coupon' : 'discount') : null;
    if (kept !== 'discount') offers = withCoupon;
  }
  let charged = offers.paidMinor.map((p, i) => p - offers.perLine[i]!);
  // Review of GRW-801 (#1) — what of the discount is not in the lines yet comes off after the offers, unless the coupon is kept instead: the
  // discount kept over a coupon, and one beside a coupon refused (it needs the internet, it ended, the bill is too small).
  const inLines = input.lines.every((l) => l.drawnMinor !== undefined)
    ? input.lines.reduce((n, l) => n + l.drawnMinor! - l.paidMinor, 0)
    : input.coupon || input.couponTyped ? 0 : discountMinor;
  const pending = Math.max(0, discountMinor - Math.max(0, inLines));
  if (kept !== 'coupon' && pending > 0) charged = spreadDiscount(charged, pending);
  const net = spreadDiscount(charged, Math.max(0, input.pointsMinor ?? 0));
  const lines = input.lines.map((l, i): BillLineOut => {
    const gst = lineGst(net[i]!, l.rateBp, input.taxOnTop);
    return {
      offerMinor: offers.perLine[i]!,
      offers: offers.byLine[i]!,
      chargedMinor: charged[i]!,
      netMinor: net[i]!,
      rateBp: l.rateBp,
      ...gst,
    };
  });
  const taxMinor = lines.reduce((s, l) => s + l.taxMinor, 0);
  const netMinor = net.reduce((s, n) => s + n, 0);
  return {
    lines,
    bogo,
    coupon: kept === 'discount' ? null : offers.coupon,
    kept,
    billMinor,
    offersMinor: offers.offMinor,
    taxMinor,
    taxOnTop: input.taxOnTop,
    dueMinor: netMinor + (input.taxOnTop ? taxMinor : 0),
  };
}

/* --------------------------------------------------------------------------------------------- the till's copy */

/** What a till keeps to work a bill out with no internet (FR-2), as `GET /till-pack` sends it. */
export interface TillMoneyRules {
  /** The `MONEY_RULES_VERSION` of the server that wrote it. */
  version: number;
  /** The branch's time zone: an offer's days are the branch's (FR-6). */
  timeZone: string;
  gst: GstRules;
  bogo: Array<BogoRule & { validFrom: string | null; validUntil: string | null }>;
  /**
   * Coupons that count no uses per guest: only these can be judged with no internet (FR-7), and only those running today. Security review of
   * GRW-801 (#3) — no code is in the copy: each is its salted hash (`couponCodeHash(couponSalt, code)`), and the till hashes what is typed.
   */
  coupons: TillCoupon[];
  /** The branch's salt for the coupons' hashes. */
  couponSalt: string;
}

/** A coupon of the till's copy: its terms, and its code's hash in place of the code. */
export type TillCoupon = Omit<CouponTerms, 'code'> & { codeHash: string };

/** The `YYYY-MM-DD` of a moment in a time zone. */
export function dayIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Why a coupon typed with no internet is not taken: the reasons of `couponRefusal`, or one the till cannot judge alone. */
export type OfflineCouponNo = CouponNo | { why: 'needs_internet' };

/**
 * A bill worked out from the till's copy, at the moment it is taken (FR-4, FR-6). A code that is not in the copy is one the till
 * cannot judge (a coupon counted per guest, or one it never heard of): it is not taken, and `couponNo` says why (FR-7).
 */
export function workOutFromCopy(
  rules: TillMoneyRules,
  bill: {
    lines: ReadonlyArray<{ productId: string; qty: number; paidMinor: number; drawnMinor?: number; listMinor?: number; dishRateBp: number | null }>;
    couponCode?: string | null;
    discountMinor?: number;
    /** Points are online only (R5); a till online shows its own figure with them before the server's answer is in (FR-3). */
    pointsMinor?: number;
    orderType: string | null;
    at: Date;
  },
): BillOut & { couponNo: OfflineCouponNo | null } {
  const day = dayIn(rules.timeZone, bill.at);
  const lines = bill.lines.map((l) => ({
    productId: l.productId, qty: l.qty, paidMinor: l.paidMinor, ...(l.drawnMinor !== undefined ? { drawnMinor: l.drawnMinor } : {}), ...(l.listMinor !== undefined ? { listMinor: l.listMinor } : {}), rateBp: rateFor(rules.gst, bill.orderType, l.dishRateBp),
  }));
  const bogo = rules.bogo.filter((r) => runsOn(r, day));
  const code = bill.couponCode?.trim().toUpperCase() || null;
  const hash = code ? couponCodeHash(rules.couponSalt ?? '', code) : null;
  const held = hash ? rules.coupons.find((c) => c.codeHash === hash) : undefined;
  // A coupon named by its code is sent with no name (the name would be the code): it is named by what was typed.
  const found: CouponTerms | undefined = held && code ? { ...held, name: held.name || code, code } : undefined;
  let couponNo: OfflineCouponNo | null = code && !found ? { why: 'needs_internet' } : null;
  let coupon: CouponTerms | null = null;
  if (found) {
    const base = workOutBill({ lines, bogo, taxOnTop: false }).billMinor;
    couponNo = couponRefusal(found, { day, baseMinor: base });
    if (!couponNo) coupon = found;
  }
  return { ...workOutBill({ lines, bogo, coupon, couponTyped: code !== null, discountMinor: bill.discountMinor, pointsMinor: bill.pointsMinor, taxOnTop: rules.gst.taxOnTop }), couponNo };
}

/* ------------------------------------------------------------------------------------------------ other rules */

/** Jira GRW-725 — a bill worth something at its prices that is charged nothing: the owner's, with a reason (BR-3). */
export function isFreeBill(listMinor: number | undefined, chargedMinor: number): boolean {
  return listMinor !== undefined && listMinor > 0 && chargedMinor <= 0;
}

/** Jira GRW-480 — above this the till asks "Is this amount right?": five times the list, and never below ₹10,000 (FR-8). */
export const largeAmountCeiling = (listMinor: number): number => Math.max(5 * listMinor, 10_000_00);

/**
 * One unit's price in a table's area, from its menu price (Jira GRW-734). A fixed price for the dish wins; else the % change, to the
 * whole rupee, half up (₹240 + 10% = ₹264; ₹99 + 10% = ₹108.90 → ₹109). No rule: the menu price, untouched.
 */
export function areaUnitMinor(menuMinor: number, changeBp: number | null, fixedMinor?: number): number {
  if (fixedMinor !== undefined) return fixedMinor;
  if (!changeBp) return menuMinor;
  return Math.floor((menuMinor * (10_000 + changeBp) + 500_000) / 1_000_000) * 100;
}
