/*
 * COPY — do not edit here. Copied from the growza API repo, shared/src/money/gst.ts, at commit f7af382f (Jira GRW-801).
 * The dashboard pins @growza-app/shared 1.0.89, which has no money rules yet; this copy stands in until a published shared has them,
 * then these imports move to '@growza-app/shared' and the folder goes. Change the API's file and copy it again; money-rules.test.ts
 * runs the API's own fixed cases against this copy. The one change: relative imports without '.js'.
 */
import { spreadDiscount, taxIncludedIn, taxOn } from './paise';

/**
 * Jira GRW-736 / GRW-801 — the GST of a bill: added on top of the prices, or inside them.
 *
 * Settings › GST may give each order type its own rate; none set, each dish's own rate. With GST on top the bill carries the GST on
 * what each line is charged after its offers, the discount and points — per line, rounded half away from zero, then added.
 */

export type OrderTypeKey = 'dine_in' | 'takeaway' | 'delivery';
export interface GstRules {
  /** GST is added on top (a regular registration that chose it). */
  taxOnTop: boolean;
  rates: Record<OrderTypeKey, number | null>;
  /**
   * Review of GRW-801 (#1) — a regular registration: only then does a bill say the GST its prices hold, offline as online (an
   * unregistered or composition business's bill shows no tax). Optional: a till's copy written before it reads as not registered.
   */
  registered?: boolean;
}

/** The settings as stored (`tenant.settings.gst`), read the one way. */
export interface GstSettings {
  status?: string;
  tax_on_top?: boolean;
  order_type_rates?: Partial<Record<OrderTypeKey, number | null>>;
}

export function gstRulesOf(gst: GstSettings | null | undefined): GstRules {
  const r = gst?.order_type_rates ?? {};
  return {
    taxOnTop: gst?.status === 'regular' && gst?.tax_on_top === true,
    registered: gst?.status === 'regular',
    rates: { dine_in: r.dine_in ?? null, takeaway: r.takeaway ?? null, delivery: r.delivery ?? null },
  };
}

/** The rate a line is rung up at: its order type's, when one is set, else the dish's own. */
export function rateFor(rules: GstRules, orderType: string | null, dishRateBp: number | null): number | null {
  const typed = orderType && orderType in rules.rates ? rules.rates[orderType as OrderTypeKey] : null;
  return typed ?? dishRateBp;
}

/** GST added on top of these lines: each line's own tax, then added. Lines with no rate bear none. */
export function taxOnTopMinor(lines: ReadonlyArray<{ netMinor: number; rateBp: number | null }>): number {
  return lines.reduce((sum, l) => sum + (l.rateBp ? taxOn(Math.max(0, l.netMinor), l.rateBp) : 0), 0);
}

/** One line's taxable amount and GST: on top, the GST on what it is charged; inside, what its price holds. No rate: no GST. */
export function lineGst(chargedMinor: number, rateBp: number | null, onTop: boolean): { taxableMinor: number; taxMinor: number } {
  const charged = Math.max(0, chargedMinor);
  if (!rateBp) return { taxableMinor: charged, taxMinor: 0 };
  if (onTop) return { taxableMinor: charged, taxMinor: taxOn(charged, rateBp) };
  const taxMinor = taxIncludedIn(charged, rateBp);
  return { taxableMinor: charged - taxMinor, taxMinor };
}

/**
 * The GST on top of a bill not rung up yet, as the sale works it out: the points spread over the lines first (in their order), then
 * each line's tax. `lines` are what each is charged after its offers.
 */
export function taxOnTopOfLines(lines: ReadonlyArray<{ chargedMinor: number; rateBp: number | null }>, pointsMinor: number): number {
  const net = spreadDiscount(lines.map((l) => l.chargedMinor), pointsMinor);
  return taxOnTopMinor(lines.map((l, i) => ({ netMinor: net[i]!, rateBp: l.rateBp })));
}

/** The rates a till may use: 0 to 28%, in basis points (the database's own check). */
export const GST_RATE_MAX_BP = 2800;
export const gstRateOk = (rateBp: number | null): boolean => rateBp === null || (Number.isInteger(rateBp) && rateBp >= 0 && rateBp <= GST_RATE_MAX_BP);
