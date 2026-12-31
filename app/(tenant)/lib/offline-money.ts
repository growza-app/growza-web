import { DateTime } from 'luxon';
import { workOutFromCopy, type OfflineCouponNo, type TillMoneyRules } from '@growza-app/shared';
import type { BillOffersQuote } from './api-types';

/**
 * Jira GRW-801 — the till's own answer to "what does this bill come to?", from its copy of the money rules and the shared arithmetic
 * (`@growza-app/shared` › money), in the shape of the server's quote. Online it is shown at once and the server's answer confirms it
 * (FR-3); with no internet it is the answer (FR-4). Plain functions, so the sums are tested without a browser.
 */

/** A bill not rung up yet, as the till asks about it. `rates`: each product line's own GST rate, in the order of `products`. */
export interface LocalAsk {
  products: ReadonlyArray<{ productId: string; qty: number; paidMinor: number; drawnMinor?: number }>;
  rates: ReadonlyArray<number | null>;
  /** Security review of GRW-801 (#4) — each line's pieces at their catalogue price: a buy-get offer frees no more than that, as on the server. */
  lists?: ReadonlyArray<number>;
  couponCode: string | null;
  discountMinor: number;
  redeemMinor?: number;
  orderType?: 'dine_in' | 'takeaway' | 'delivery';
}

export type LocalQuote = BillOffersQuote & {
  /** Why a typed code is not taken here, for the till to say in its own words (FR-7). */
  couponNo: OfflineCouponNo | null;
  /** Each line's GST figures, kept with an offline bill (FR-4). */
  lineGst: Array<{ rateBp: number | null; taxableMinor: number; taxMinor: number }>;
  /** The version of the rules that worked it out. */
  rulesVersion: number;
};

/** FR-7 — the till's own reason, in the API's words (`bill-offers.ts couponWords`), so `localiseApiMessage` says it in Hindi too. */
export const COUPON_NEEDS_INTERNET = 'This coupon needs the internet. Bill without it, or try again later.';
const rupees = (minor: number) => `₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: minor % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(minor / 100)}`;
export function couponWords(no: OfflineCouponNo): string {
  const day = (iso: string) => DateTime.fromISO(iso).toFormat('d LLL');
  if (no.why === 'needs_internet') return COUPON_NEEDS_INTERNET;
  return no.why === 'ended' ? `That code ended on ${day(no.on)}` : no.why === 'starts' ? `That code starts on ${day(no.on)}` : `This code needs a bill of ${rupees(no.minMinor)}`;
}

export function localQuote(rules: TillMoneyRules, ask: LocalAsk, at: Date): LocalQuote {
  const out = workOutFromCopy(rules, {
    lines: ask.products.map((p, i) => ({ productId: p.productId, qty: p.qty, paidMinor: p.paidMinor, ...(p.drawnMinor !== undefined ? { drawnMinor: p.drawnMinor } : {}), ...(ask.lists?.[i] !== undefined ? { listMinor: ask.lists[i] } : {}), dishRateBp: ask.rates[i] ?? null })),
    couponCode: ask.couponCode,
    discountMinor: ask.discountMinor,
    pointsMinor: ask.redeemMinor ?? 0,
    orderType: ask.orderType ?? null,
    at,
  });
  const charged = out.lines.reduce((s, l) => s + l.chargedMinor, 0);
  return {
    bogo: out.bogo.map((o) => ({ name: o.name, offMinor: o.offMinor })),
    coupon: out.coupon ? { code: out.coupon.code, name: out.coupon.name, offMinor: out.coupon.offMinor } : null,
    couponRefusal: out.couponNo ? couponWords(out.couponNo) : null,
    kept: out.kept,
    lineOffers: out.lines.map((l) => l.offers.map(({ offerId, kind, offMinor }) => ({ offerId, kind, offMinor }))),
    billMinor: out.billMinor,
    // As the server's quote says it: with GST on top, all the guest pays; with GST inside, the bill after its offers, before points.
    dueMinor: out.taxOnTop ? out.dueMinor : charged,
    ...(out.taxOnTop ? { taxOnTop: true, taxMinor: out.taxMinor } : {}),
    couponNo: out.couponNo,
    lineGst: out.lines.map((l) => ({ rateBp: l.rateBp, taxableMinor: l.taxableMinor, taxMinor: l.taxMinor })),
    rulesVersion: rules.version,
  };
}

/**
 * Review of GRW-801 (#2) — the money taken on a quote. With GST on top the quote is all the guest pays, after the points; with GST inside
 * prices it is the bill after its offers, BEFORE the points (as the server's quote says it), so the points still come off — as the till's
 * own `dueMinor` takes them. Without this a typed total took the points off twice (₹50 of points, 250 typed: ₹200 paid).
 */
export function takenOf(quote: Pick<LocalQuote, 'dueMinor' | 'taxOnTop'>, redeemMinor: number): number {
  return quote.taxOnTop ? quote.dueMinor : Math.max(0, quote.dueMinor - Math.max(0, redeemMinor));
}

/** Whether the server's answer and the till's say the same: what the guest pays, the GST, and each offer. A difference is logged (FR-3). */
export function sameQuote(server: BillOffersQuote, local: LocalQuote): boolean {
  const offers = (q: BillOffersQuote) => JSON.stringify([q.bogo, q.coupon?.offMinor ?? 0, q.kept]);
  return server.dueMinor === local.dueMinor && (server.taxMinor ?? 0) === (local.taxMinor ?? 0) && Boolean(server.taxOnTop) === Boolean(local.taxOnTop) && offers(server) === offers(local);
}
