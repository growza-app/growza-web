import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MONEY_RULES_VERSION, type TillMoneyRules } from '@growza-app/shared';
import { taxInsideOfLines } from '../../lib/bill-number';
import { localQuote, takenOf } from '../../lib/offline-money';
import { totalForDue } from './paid-amount';

/**
 * Code review of Jira GRW-801, 2026-12-31 — four places where the till, its receipt and View bill did not say the same money.
 *
 * 1. A bill kept with no internet said "Price before GST ₹1,000 / GST included ₹180" at an unregistered or composition shop, from its
 *    products' rates; online the same bill says no tax. Offline must match online.
 * 2. The Total is the money taken (₹260 after a ₹50 coupon), but its keypad changed the bill before the coupon (₹310): typing 250
 *    took ~₹200. Now the keypad opens on the money taken, and the figure typed is what is paid: worked back to the bill's own total.
 * 3. View bill drew "Price before GST / GST included" (the bill after returns) above Refunded: the rows did not add up in order.
 * 4. The phone till's tray showed ₹310 on a bill with a ₹50 coupon while How to pay said "Total ₹260".
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const till = read('./PayFlow.tsx');
const offers = read('../../lib/use-bill-offers.ts');
const summary = read('../../components/BookingSummary.tsx');
const words = (l: string) => JSON.parse(read(`../../../../messages/${l}.json`)).payFlow;
const LINES = [{ taxableMinor: 100_000, taxMinor: 18_000 }];

describe('1 — offline, a bill says the GST inside its prices only at a GST-registered business', () => {
  it('registered: ₹1,180 at 18% is ₹1,000 + ₹180; not registered: nothing, whatever the rates', () => {
    expect(taxInsideOfLines(LINES, true)).toEqual({ taxableMinor: 100_000, taxMinor: 18_000 });
    expect(taxInsideOfLines(LINES, false)).toBeNull();
  });
  it('the till asks its copy of the rules, which says the registration', () => {
    expect(offers).toContain('registered: (rules?.gst as { registered?: boolean } | undefined)?.registered === true,');
    expect(till).toContain('taxInsideOfLines(billOffers.lineGst, billOffers.registered)');
  });
});

describe('2 — the figure typed on the Total is what the customer pays', () => {
  // The server's arithmetic, in short: ₹310 of lines, a ₹40 buy-get offer, ₹20 of points; a total typed is the bill's own total.
  const plain = (total: number) => Math.max(0, total - 4_000 - 2_000);
  it('₹310 with ₹50 off shows ₹260: typing ₹250 is a bill total that takes exactly ₹250, with the offers and the points kept', () => {
    expect(plain(totalForDue(25_000, plain, 31_000))).toBe(25_000);
    expect(totalForDue(25_000, plain, 31_000)).toBe(31_000);
  });
  it('a 10% coupon is no sum for the cashier: typing ₹250 takes ₹250', () => {
    const none = (total: number) => total;
    expect(totalForDue(25_000, none, 31_000)).toBe(25_000);
  });
  it('GST on top, 5%: ₹250 is taken to the paisa where it can be, else the nearer paisa, and of two as near the lower', () => {
    const onTop = (total: number) => total + Math.round(total * 0.05);
    expect(onTop(totalForDue(21_000, onTop, 31_000))).toBe(21_000);
    expect(onTop(totalForDue(25_000, onTop, 31_000))).toBe(24_999);
  });
  it('₹0 typed is a free bill, and more than the bill is taken too', () => {
    expect(totalForDue(0, plain, 31_000)).toBe(0);
    expect(plain(totalForDue(40_000, plain, 31_000))).toBe(40_000);
  });
  it('both keypads open on the money taken and take it back through the same sum; a coupon gives way to the total typed', () => {
    expect(till).toContain('onClick={() => setKeypad(rupeesText(shown))}');
    expect(till).toContain('onClick={() => setKeypad(rupeesText(dueMinor))}');
    expect(till.match(/\} else if \(ok\) takeTotal\(Math\.round\(rupees \* 100\)\);/g) ?? []).toHaveLength(2);
    expect(till).toContain('const own = billOffers.dueAt(offersAskAt(atMinor, false));');
    expect(till).toContain('if (couponCode !== null) dropCoupon();');
    expect(till).not.toContain('keypadTitleBeforeOff');
    expect(words('en').keypadTitle).toBe('Total to take');
  });
});

// Review of GRW-801 (#2, HIGH) — with GST inside the prices the till's quote is the bill before the points: worked back without them, a
// typed total took the points off twice (₹50 of points, 250 typed: ₹200 paid). The money taken takes them off once.
describe('2b — GST inside and points: the total typed is what is paid, the points off once', () => {
  const rules: TillMoneyRules = {
    version: MONEY_RULES_VERSION, timeZone: 'Asia/Kolkata', bogo: [], coupons: [], couponSalt: 'branch',
    gst: { taxOnTop: false, registered: true, rates: { dine_in: null, takeaway: null, delivery: null } },
  };
  const ask = (total: number) => ({ products: [{ productId: 'serum', qty: 1, paidMinor: total, drawnMinor: 31_000 }], rates: [1800], couponCode: null, discountMinor: Math.max(0, 31_000 - total), redeemMinor: 5_000 });
  const takenAt = (total: number) => takenOf(localQuote(rules, ask(total), new Date()), 5_000);
  it('₹310, ₹50 of points: 250 typed is a ₹300 bill, and ₹250 is taken', () => {
    const at = totalForDue(25_000, takenAt, 62_000);
    expect(takenAt(at)).toBe(25_000);
    expect(at).toBe(30_000);
  });
  it('the quote with GST inside is before the points, so they come off; with GST on top it is already after them', () => {
    expect(takenOf({ dueMinor: 30_000, taxOnTop: false }, 5_000)).toBe(25_000);
    expect(takenOf({ dueMinor: 26_250, taxOnTop: true }, 5_000)).toBe(26_250);
    expect(takenOf({ dueMinor: 3_000, taxOnTop: false }, 5_000)).toBe(0);
  });
  it('the till works a typed total back with the money taken', () => {
    expect(offers).toContain("return own ? takenOf(own, other && 'redeemMinor' in other ? (other.redeemMinor ?? 0) : 0) : null;");
  });
});

describe('3 — View bill: what the Total holds comes after Refunded, just above the Total', () => {
  it('Refunded, then Price before GST and GST included, then the Total', () => {
    const refunded = summary.indexOf("{t('refunded')}");
    const before = summary.indexOf("{t('beforeGst')}");
    const total = summary.indexOf('summary-line summary-line-total');
    expect(refunded).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(refunded);
    expect(total).toBeGreaterThan(before);
  });
});

describe('4 — the phone tray shows the money taken, as the wide till does', () => {
  it('after a coupon, offers and points, and with GST on top', () => {
    expect(till).toContain('<strong className="pf-total-figure">{money(dueMinor)}</strong>');
  });
});
