import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { taxInsideOfLines } from '../../lib/bill-number';
import { totalKeypadTitle } from './paid-amount';

/**
 * Code review of Jira GRW-801, 2026-12-31 — four places where the till, its receipt and View bill did not say the same money.
 *
 * 1. A bill kept with no internet said "Price before GST ₹1,000 / GST included ₹180" at an unregistered or composition shop, from its
 *    products' rates; online the same bill says no tax. Offline must match online.
 * 2. The wide till's Total is the money taken (₹260 after a ₹50 coupon), but its keypad changes the bill before the coupon (₹310):
 *    typing 250 took ~₹200. The keypad says plainly which figure it takes.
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

describe('2 — the keypad on the Total says which figure it changes', () => {
  it('the bill before the coupon, offers and points when they come off; before GST when it goes on top', () => {
    expect(totalKeypadTitle({ offMinor: 5_000, gstOnTop: false })).toBe('keypadTitleBeforeOff');
    expect(totalKeypadTitle({ offMinor: 5_000, gstOnTop: true })).toBe('keypadTitleBeforeOffNoGst');
    expect(totalKeypadTitle({ offMinor: 0, gstOnTop: true })).toBe('keypadTitleNoGst');
    expect(totalKeypadTitle({ offMinor: 0, gstOnTop: false })).toBe('keypadTitle');
  });
  it('both keypads (wide and phone) use it, in English and Hindi', () => {
    expect(till.match(/t\(totalKeypadTitle\(\{ offMinor: offBeforeTotal, gstOnTop: offersHere && billOffers\.taxOnTopLast \}\)\)/g) ?? []).toHaveLength(2);
    expect(words('en').keypadTitleBeforeOff).toBe('Total before the coupon, offers and points');
    expect(words('en').keypadTitleBeforeOffNoGst).toBe('Total before the coupon, offers, points and GST');
    expect(words('hi').keypadTitleBeforeOff).toBe('कूपन, ऑफ़र और पॉइंट्स से पहले की कुल रकम');
    expect(words('hi').keypadTitleBeforeOffNoGst).toBe('कूपन, ऑफ़र, पॉइंट्स और GST से पहले की कुल रकम');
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
