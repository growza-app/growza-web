/*
 * COPY — do not edit here. Copied from the growza API repo, shared/src/money/offers.ts, at commit f7af382f (Jira GRW-801).
 * The dashboard pins @growza-app/shared 1.0.89, which has no money rules yet; this copy stands in until a published shared has them,
 * then these imports move to '@growza-app/shared' and the folder goes. Change the API's file and copy it again; money-rules.test.ts
 * runs the API's own fixed cases against this copy. The one change: relative imports without '.js'.
 */
import { percentOf, spreadDiscount } from './paise';

/**
 * Jira GRW-735 / GRW-801 — buy-get offers and coupons, as pure arithmetic: the API's payment and quote, and the till with no internet,
 * work a bill out with these and nothing else.
 */

export interface OfferLine {
  productId: string | null;
  qty: number;
  /** What the line was rung up at, before any offer. */
  grossMinor: number;
  /** A dish or product. The service charge is not one: no offer frees it. */
  isItem: boolean;
  /** What the line was typed at, when `grossMinor` is its catalogue price instead (`applyOffers`): of two pieces alike, the one typed lower is freed. */
  typedMinor?: number;
}

export interface BogoRule {
  id: string;
  name: string;
  productId: string;
  buy: number;
  get: number;
}

export interface AppliedOffer {
  /** Null: an offer a till took offline that is not on file (Jira GRW-798). */
  offerId: string | null;
  kind: 'bogo' | 'coupon';
  name: string;
  code: string | null;
  offMinor: number;
}

/** A coupon as the arithmetic needs it: its % in basis points, or its ₹ off. */
export interface CouponTerms {
  id: string;
  name: string;
  code: string;
  offBp: number | null;
  offMinor: number | null;
  minBillMinor: number;
  validFrom: string | null;
  validUntil: string | null;
}

/**
 * What each buy-get offer takes off, line by line. Every unit of the dish on the bill is put in a row, cheapest first (ties: the
 * earlier line); each full set of buy + get frees `get` units from the front (BR-02 of GRW-735: a Large and a Small free the Small).
 * A line whose every unit is freed gives up its whole amount; part of a line gives up its share of it, to the paisa.
 */
export function bogoShares(lines: readonly OfferLine[], rules: readonly BogoRule[]): { perLine: number[]; applied: AppliedOffer[]; byLine: AppliedOffer[][] } {
  const perLine = lines.map(() => 0);
  const byLine: AppliedOffer[][] = lines.map(() => []);
  const applied: AppliedOffer[] = [];
  for (const rule of rules) {
    const units: Array<{ line: number; price: number; typed: number }> = [];
    lines.forEach((l, i) => {
      if (!l.isItem || l.productId !== rule.productId || l.qty <= 0) return;
      // A line already freed whole by an earlier rule is not freed twice.
      const left = l.grossMinor - perLine[i]!;
      if (left <= 0) return;
      for (let u = 0; u < l.qty; u++) units.push({ line: i, price: left / l.qty, typed: (l.typedMinor ?? l.grossMinor) / l.qty });
    });
    const free = Math.floor(units.length / (rule.buy + rule.get)) * rule.get;
    if (free === 0) continue;
    units.sort((a, b) => a.price - b.price || a.typed - b.typed || a.line - b.line);
    const freed = new Map<number, number>();
    for (const u of units.slice(0, free)) freed.set(u.line, (freed.get(u.line) ?? 0) + 1);
    let off = 0;
    for (const [i, k] of freed) {
      const l = lines[i]!;
      const left = l.grossMinor - perLine[i]!;
      const share = k >= l.qty ? left : Math.round((left * k) / l.qty);
      perLine[i]! += share;
      off += share;
      if (share > 0) byLine[i]!.push({ offerId: rule.id, kind: 'bogo', name: rule.name, code: null, offMinor: share });
    }
    if (off > 0) applied.push({ offerId: rule.id, kind: 'bogo', name: rule.name, code: null, offMinor: off });
  }
  return { perLine, applied, byLine };
}

/** A coupon's amount on a bill of `baseMinor`: its % (half up, to the paisa), or its ₹ — never more than the bill. */
export function couponOffMinor(rule: { offBp: number | null; offMinor: number | null }, baseMinor: number): number {
  if (baseMinor <= 0) return 0;
  const off = rule.offBp !== null ? percentOf(baseMinor, rule.offBp) : (rule.offMinor ?? 0);
  return Math.min(off, baseMinor);
}

/** Whether something that runs from–until (`YYYY-MM-DD`, either open) runs on `day` (FR-6: the branch's day of the sale). */
export const runsOn = (rule: { validFrom: string | null; validUntil: string | null }, day: string): boolean =>
  (rule.validFrom === null || rule.validFrom <= day) && (rule.validUntil === null || rule.validUntil >= day);

/** Why a coupon is not good on this bill on this day, as a code the API and the till each put in their own words; null: it is good. */
export type CouponNo = { why: 'ended'; on: string } | { why: 'starts'; on: string } | { why: 'minimum'; minMinor: number };

export function couponRefusal(c: Pick<CouponTerms, 'validFrom' | 'validUntil' | 'minBillMinor'>, at: { day: string; baseMinor: number }): CouponNo | null {
  if (c.validUntil && c.validUntil < at.day) return { why: 'ended', on: c.validUntil };
  if (c.validFrom && c.validFrom > at.day) return { why: 'starts', on: c.validFrom };
  // A bill of ₹0 takes no coupon: the smallest minimum said is ₹1.
  if (at.baseMinor < c.minBillMinor || at.baseMinor <= 0) return { why: 'minimum', minMinor: Math.max(c.minBillMinor, 100) };
  return null;
}

/**
 * A bill's offers, in the order of BR-1 (Jira GRW-801): the row's price, then the buy-get offers, then the bill's discount or the coupon.
 *
 * `paidMinor` is what a line comes to as the till sends it: its pieces at their price, less its share of the bill's discount, if any.
 * `drawnMinor`, when every line has it, is the line before that share. Then the buy-get offers are worked out on the drawn prices, and the
 * bill's discount (Σ drawn − Σ paid) is shared over what is left of each line after them: the line's own share of the discount is not the
 * till's any more, and `paidMinor` in the answer says the line's new figure before its offers. Without it the offers are worked out on
 * `paidMinor` as it is (a till before 801).
 *
 * `coupon` is one already judged good (`couponRefusal`), with no use counted per guest: it is shared over what is left after the buy-get
 * offers (BR-2). Each line's share by offer is in `byLine`; `perLine` is what offers take off `paidMinor` of the answer.
 */
export function applyOffers(
  /**
   * `listMinor` — the line's pieces at their catalogue price. Security review of GRW-801 (#4): a buy-get offer frees no more than that, so a
   * row price typed up does not make the free piece worth more.
   */
  lines: ReadonlyArray<{ productId: string; qty: number; paidMinor: number; drawnMinor?: number; listMinor?: number }>,
  bogo: readonly BogoRule[],
  coupon: Pick<CouponTerms, 'id' | 'name' | 'code' | 'offBp' | 'offMinor'> | null,
): { perLine: number[]; byLine: AppliedOffer[][]; applied: AppliedOffer[]; coupon: AppliedOffer | null; offMinor: number; paidMinor: number[] } {
  const paid = lines.map((p) => p.paidMinor);
  const discountMinor = lines.every((p) => p.drawnMinor !== undefined) ? lines.reduce((s, p) => s + p.drawnMinor! - p.paidMinor, 0) : 0;
  const byDrawn = discountMinor > 0;
  const base = (p: (typeof lines)[number]) => {
    const at = byDrawn ? p.drawnMinor! : p.paidMinor;
    return p.listMinor !== undefined && p.listMinor >= 0 ? Math.min(at, p.listMinor) : at;
  };
  const { perLine, applied, byLine } = bogoShares(lines.map((p) => ({ productId: p.productId, qty: p.qty, grossMinor: base(p), typedMinor: byDrawn ? p.drawnMinor! : p.paidMinor, isItem: true })), bogo);
  if (byDrawn && applied.length > 0) {
    // BR-1 — the discount after the offers: over what each line has left, so a line given free gives up no share of it.
    const after = lines.map((p, i) => p.drawnMinor! - perLine[i]!);
    const charged = spreadDiscount(after, Math.min(discountMinor, after.reduce((s, a) => s + a, 0)));
    charged.forEach((c, i) => (paid[i] = c + perLine[i]!));
  }
  let taken: AppliedOffer | null = null;
  if (coupon) {
    const after = paid.map((p, i) => p - perLine[i]!);
    const base = after.reduce((s, a) => s + a, 0);
    taken = { offerId: coupon.id, kind: 'coupon', name: coupon.name, code: coupon.code, offMinor: couponOffMinor(coupon, base) };
    const net = spreadDiscount(after, taken.offMinor);
    for (let i = 0; i < perLine.length; i++) {
      const share = after[i]! - net[i]!;
      perLine[i]! += share;
      if (share > 0) byLine[i]!.push({ offerId: taken.offerId, kind: 'coupon', name: taken.name, code: taken.code, offMinor: share });
    }
  }
  const all = taken ? [...applied, taken] : applied;
  return { perLine, byLine, applied: all, coupon: taken, offMinor: all.reduce((s, o) => s + o.offMinor, 0), paidMinor: paid };
}
