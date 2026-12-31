import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { couponCodeHash, type TillMoneyRules } from './money';
import { localiseApiMessage } from './api-messages';
import { COUPON_NEEDS_INTERNET, localQuote, sameQuote } from './offline-money';

/**
 * Jira GRW-801 — the till's own figure for a bill, from its copy of the money rules: the same shared arithmetic the server runs, in the
 * shape of the server's quote.
 */
const NOW = new Date('2026-12-30T08:00:00Z');
const rules = (more: Partial<TillMoneyRules> = {}): TillMoneyRules => ({
  version: 1, timeZone: 'Asia/Kolkata', gst: { taxOnTop: false, rates: { dine_in: null, takeaway: null, delivery: null } }, bogo: [], coupons: [], couponSalt: 'mg', ...more,
});
/** A coupon as the copy holds it: its code's hash, never the code (security review of GRW-801, #3). */
const held = (code: string, terms: { offBp: number | null; validUntil: string | null }) => ({ id: 'c1', name: '', codeHash: couponCodeHash('mg', code), offMinor: null, minBillMinor: 0, validFrom: null, ...terms });
const onTop = rules({ gst: { taxOnTop: true, rates: { dine_in: null, takeaway: null, delivery: null } } });
const line = (productId: string, qty: number, paidMinor: number) => ({ productId, qty, paidMinor });
const ask = (products: Array<ReturnType<typeof line> & { drawnMinor?: number }>, rates: Array<number | null>, more: { couponCode?: string; discountMinor?: number } = {}) => ({
  products, rates, couponCode: more.couponCode ?? null, discountMinor: more.discountMinor ?? 0,
});

describe('the till works the bill out itself', () => {
  it('AC-1 — 5% added on top of ₹100: ₹105, ₹5 of it GST, on the line too', () => {
    const q = localQuote(onTop, ask([line('tea', 1, 10_000)], [500]), NOW);
    expect(q).toMatchObject({ dueMinor: 10_500, taxOnTop: true, taxMinor: 500, billMinor: 10_000, rulesVersion: 1 });
    expect(q.lineGst).toEqual([{ rateBp: 500, taxableMinor: 10_000, taxMinor: 500 }]);
  });

  it('AC-2 — ₹1,180 with 18% inside: ₹1,180 to pay, ₹1,000 + ₹180 on the line, nothing added', () => {
    const q = localQuote(rules(), ask([line('shirt', 1, 118_000)], [1800]), NOW);
    expect(q.dueMinor).toBe(118_000);
    expect(q.taxOnTop).toBeUndefined();
    expect(q.lineGst).toEqual([{ rateBp: 1800, taxableMinor: 100_000, taxMinor: 18_000 }]);
  });

  it('AC-3 — buy 1 get 1 on two of ₹500: ₹500, the offer named and on its line', () => {
    const q = localQuote(rules({ bogo: [{ id: 'o1', name: 'Drink 1+1', productId: 'drink', buy: 1, get: 1, validFrom: null, validUntil: null }] }), ask([line('drink', 2, 100_000)], [null]), NOW);
    expect(q).toMatchObject({ dueMinor: 50_000, bogo: [{ name: 'Drink 1+1', offMinor: 50_000 }], lineOffers: [[{ offerId: 'o1', kind: 'bogo', offMinor: 50_000 }]] });
  });

  it('BR-1 — ₹100 off a bill with buy 1 get 1: the offer at the row prices, then the discount: ₹700, not ₹738.46', () => {
    const r = rules({ bogo: [{ id: 'o1', name: 'Drink 1+1', productId: 'drink', buy: 1, get: 1, validFrom: null, validUntil: null }] });
    const products = [{ ...line('drink', 2, 92_308), drawnMinor: 100_000 }, { ...line('tape', 1, 27_692), drawnMinor: 30_000 }];
    expect(localQuote(r, ask(products, [null, null], { discountMinor: 10_000 }), NOW)).toMatchObject({ dueMinor: 70_000, bogo: [{ offMinor: 50_000 }] });
  });

  it('AC-7 — a code the copy does not have needs the internet: said in English and Hindi, and the total does not change', () => {
    const without = localQuote(onTop, ask([line('tea', 1, 10_000)], [500]), NOW);
    const q = localQuote(onTop, ask([line('tea', 1, 10_000)], [500], { couponCode: 'ONCEEACH' }), NOW);
    expect(q.couponNo).toEqual({ why: 'needs_internet' });
    expect(q.coupon).toBeNull();
    expect(q.couponRefusal).toBe(COUPON_NEEDS_INTERNET);
    expect(localiseApiMessage(q.couponRefusal!, 'hi')).toBe('इस कूपन के लिए इंटरनेट चाहिए। इसके बिना बिल करें, या बाद में कोशिश करें।');
    expect(q.dueMinor).toBe(without.dueMinor);
  });

  it('review #1 — a code typed beside a discount and refused: the discount still comes off (₹1,000, ₹100 off, 5% on top: ₹945, not ₹1,050)', () => {
    const meal = [{ ...line('meal', 1, 100_000), drawnMinor: 100_000 }];
    expect(localQuote(onTop, ask(meal, [500], { couponCode: 'ONCEEACH', discountMinor: 10_000 }), NOW)).toMatchObject({ couponNo: { why: 'needs_internet' }, dueMinor: 94_500 });
    const ended = rules({ gst: onTop.gst, coupons: [held('FIVE', { offBp: 500, validUntil: '2026-12-29' })] });
    expect(localQuote(ended, ask(meal, [500], { couponCode: 'FIVE', discountMinor: 10_000 }), NOW)).toMatchObject({ coupon: null, dueMinor: 94_500 });
  });

  it('security review #4 — two drinks of ₹500 (buy 1 get 1) typed up to ₹5,000 each: the free one is ₹500 off, as the server says', () => {
    const r = rules({ bogo: [{ id: 'o1', name: 'Drink 1+1', productId: 'drink', buy: 1, get: 1, validFrom: null, validUntil: null }] });
    expect(localQuote(r, { ...ask([line('drink', 2, 1_000_000)], [null]), lists: [100_000] }, NOW)).toMatchObject({ bogo: [{ offMinor: 50_000 }], dueMinor: 950_000 });
    const pay = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
    expect(pay).toContain('lists: groupProductLines(lines, lines.map((l) => l.priceMinor)).map((p) => p.paidMinor),');
  });

  it('a coupon of the copy that ended is said in the API’s own words', () => {
    const r = rules({ coupons: [held('TENOFF', { offBp: 1000, validUntil: '2026-12-29' })] });
    expect(localQuote(r, ask([line('tea', 1, 10_000)], [null], { couponCode: 'TENOFF' }), NOW).couponRefusal).toBe('That code ended on 29 Dec');
  });

  it('a coupon of the copy is taken, and the larger of it and the discount stands', () => {
    const r = rules({ coupons: [held('TENOFF', { offBp: 1000, validUntil: null })] });
    expect(localQuote(r, ask([line('bag', 1, 100_000)], [null], { couponCode: 'TENOFF' }), NOW)).toMatchObject({ kept: null, coupon: { offMinor: 10_000 }, dueMinor: 90_000 });
    // A ₹50 discount was typed too (the bill came here at ₹950): the ₹95 coupon is larger, and comes off instead.
    expect(localQuote(r, ask([line('bag', 1, 95_000)], [null], { couponCode: 'TENOFF', discountMinor: 5_000 }), NOW)).toMatchObject({ kept: 'coupon' });
    expect(localQuote(r, ask([line('bag', 1, 50_000)], [null], { couponCode: 'TENOFF', discountMinor: 50_000 }), NOW)).toMatchObject({ kept: 'discount' });
  });
});

describe('FR-3 — the server’s answer against the till’s own', () => {
  it('the same figures are the same; another GST is not', () => {
    const q = localQuote(onTop, ask([line('tea', 1, 10_000)], [500]), NOW);
    const server = { bogo: [], coupon: null, couponRefusal: null, kept: null, billMinor: 10_000, dueMinor: 10_500, taxOnTop: true, taxMinor: 500 };
    expect(sameQuote(server, q)).toBe(true);
    expect(sameQuote({ ...server, dueMinor: 11_800, taxMinor: 1_800 }, q)).toBe(false);
  });
});

describe('where the till uses it', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  it('FR-3 — the till’s own figure is shown until the server answers; the server’s stands, and a difference is logged', () => {
    const hook = read('use-bill-offers.ts');
    expect(hook).toContain('const fresh: (BillOffersQuote & Partial<LocalQuote>) | null = answered ?? local;');
    expect(hook).toContain("console.warn('[GRW-801] the till and the server work this bill out differently");
    // The rates and the catalogue prices are the till's: never sent with the question.
    expect(hook).toContain('const { rates: _rates, lists: _lists, ...asked } = ask as NonNullable<OffersAsk> & { rates?: unknown; lists?: unknown };');
  });

  it('review #4 — no answer in time: the till’s own figure decides between the coupon and the discount, so the two never both come off', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toContain('const offersDecided = !billOffers.checking || (billOffers.late && billOffers.worked);');
    expect(pay).toContain('if (!couponOn || !offersDecided || !billOffers.coupon) return;');
  });

  it('review #2 — every sale says it is worked out by the shared money rules, so the server takes its discount after the offers', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toMatch(/const common = \{\n\s+\.\.\.who,\n(\s+\/\/.*\n)+\s+moneyRules: MONEY_RULES_VERSION,/);
  });

  it('review #5 — the order type is the one the server uses: none for a business with no kitchen', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toContain("...(hasOrderQueue(areas) ? { orderType: tablesHere && orderTab === 'dine_in' ? ('dine_in' as const) : ('takeaway' as const) } : {}),");
  });

  it('FR-4 — a bill kept on the till’s own figures carries each line’s GST and the rules’ version', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toContain('const lineGst = ownMoney && !billOffers.quoted ? billOffers.lineGst : undefined;');
    expect(pay).toContain('...(lineGst?.[i] ? { gst: lineGst[i] } : {}),');
    expect(pay).toContain('...(lineGst && billOffers.rulesVersion ? { rulesVersion: billOffers.rulesVersion } : {}),');
  });

  it('security review of GRW-801 (#1) — the paper\'s "GST included" goes with the bill; once saved, Print bill has the server\'s GST rows', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toContain('...(!taxOnTopNow && taxInsideOfLines(lineGst, billOffers.registered) ? { gstShown: true } : {}),');
    expect(pay).toContain('void billFactsWithin(answered.appointmentId, { issue: countedShelf }).then(({ number: no, taxInside: inside, known }) => {');
    // Review #2 — no answer: the till's rows stay, and the server's replace them when it answers.
    expect(pay).toContain('savedAs(answered, no, known ? inside : undefined)');
    expect(pay).toContain('void billFactsOf(answered.appointmentId, { issue: false }).then((later) => {');
    expect(pay).toContain('savedAs(answered, later.number ?? no, later.taxInside)');
    expect(pay).toContain('bill: billOf(r.rewards, { tokenNo: at, billNo: no, taxInside: inside }),');
    expect(pay).toContain('taxInside: no.taxInside === undefined ? taxInside : no.taxInside,');
  });
});
