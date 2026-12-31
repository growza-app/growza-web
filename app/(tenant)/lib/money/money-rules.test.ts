/*
 * COPY — the API's own fixed cases for the money rules (growza test/unit/money-rules.test.ts at commit f7af382f), run against this folder's copy of
 * shared/src/money. Same cases, same figures: if the copy and the API's rules part, this fails. The one change: the imports. When the API's
 * file changes, copy it here again with the rules.
 */
import { describe, expect, it } from 'vitest';
import {
  applyOffers, couponRefusal, dayIn, gstRulesOf, isFreeBill, largeAmountCeiling, lineGst, MONEY_RULES_VERSION, percentOf, spreadDiscount, taxIncludedIn, taxOn,
  couponCodeHash, sha256Hex, workOutBill, workOutFromCopy, type BogoRule, type CouponTerms, type TillMoneyRules,
} from './index';
// The API reads these through its own modules (bill-offers, order-tax, spread-discount), which hand on the shared ones; here, the copy's.
import { bogoShares, couponOffMinor, rateFor, spreadDiscount as apiSpread } from './index';

/**
 * Jira GRW-801 — the money rules of a bill, in @growza-app/shared: the API and the till with no internet work a bill out with these
 * alone. Rounding, the order of the steps, and the acceptance criteria that are pure arithmetic (AC-1, 2, 3, 5, 7, 8).
 */

const BOGO: BogoRule = { id: 'b1', name: 'Cold Drink — buy 1 get 1', productId: 'drink', buy: 1, get: 1 };
const COUPON: CouponTerms = { id: 'c1', name: 'TEN', code: 'TEN', offBp: 1000, offMinor: null, minBillMinor: 0, validFrom: null, validUntil: null };
const line = (productId: string, qty: number, paidMinor: number, rateBp: number | null = null) => ({ productId, qty, paidMinor, rateBp });

describe('rounding (BR-1: whole paise, one rule)', () => {
  it('GST on top is half away from zero, to the paisa', () => {
    expect(taxOn(10_000, 500)).toBe(500);
    expect(taxOn(12_345, 1800)).toBe(2222); // 2222.1
    expect(taxOn(250, 1800)).toBe(45);
    expect(taxOn(1, 1800)).toBe(0); // ₹0.01 at 18% is 0.18 paise
    expect(taxOn(3, 1800)).toBe(1); // 0.54 → 1
  });
  it('GST inside a price: taxable + GST is the price exactly (AC-2: ₹1,180 at 18% is ₹1,000 + ₹180)', () => {
    expect(taxIncludedIn(118_000, 1800)).toBe(18_000);
    expect(lineGst(118_000, 1800, false)).toEqual({ taxableMinor: 100_000, taxMinor: 18_000 });
    expect(lineGst(79_900, 1800, false)).toEqual({ taxableMinor: 67_712, taxMinor: 12_188 });
    expect(lineGst(1, 2800, false)).toEqual({ taxableMinor: 1, taxMinor: 0 });
    expect(lineGst(5_000, 0, false)).toEqual({ taxableMinor: 5_000, taxMinor: 0 });
  });
  it('a % is half up', () => {
    expect(percentOf(999, 1000)).toBe(100); // 99.9
    expect(percentOf(995, 1000)).toBe(100); // 99.5
    expect(percentOf(994, 1000)).toBe(99);
  });
  it('a discount is shared so the parts add up to the paisa (BR-2), never below ₹0', () => {
    expect(spreadDiscount([10_000, 10_000, 10_000], 10_000)).toEqual([6_666, 6_667, 6_667]);
    const parts = spreadDiscount([10_000, 10_000, 10_000], 10_000);
    expect(parts.reduce((s, p) => s + p, 0)).toBe(20_000);
    expect(spreadDiscount([500, 300], 2_000)).toEqual([0, 0]);
    expect(spreadDiscount([1, 1, 1], 1)).toEqual([0, 1, 1]);
  });
  it('the API has no copy of its own: its names are the shared functions (FR-1)', () => {
    expect(apiSpread).toBe(spreadDiscount);
    expect(typeof bogoShares).toBe('function');
    expect(couponOffMinor({ offBp: 1000, offMinor: null }, 999)).toBe(100);
  });
});

describe('a bill, worked out', () => {
  it('AC-1 — GST 5% on top of an item of ₹100: the guest pays ₹105, ₹100 + ₹5', () => {
    const out = workOutBill({ lines: [line('tea', 1, 10_000, 500)], bogo: [], taxOnTop: true });
    expect(out.dueMinor).toBe(10_500);
    expect(out.lines[0]).toMatchObject({ taxableMinor: 10_000, rateBp: 500, taxMinor: 500 });
  });
  it('AC-2 — GST inside: ₹1,180 at 18% is paid as ₹1,180 and holds ₹1,000 + ₹180', () => {
    const out = workOutBill({ lines: [line('shirt', 1, 118_000, 1800)], bogo: [], taxOnTop: false });
    expect(out).toMatchObject({ dueMinor: 118_000, taxMinor: 18_000 });
    expect(out.lines[0]).toMatchObject({ taxableMinor: 100_000, taxMinor: 18_000 });
  });
  it('AC-3 — buy 1 get 1, two items of ₹500: ₹500', () => {
    const out = workOutBill({ lines: [line('drink', 2, 100_000)], bogo: [BOGO], taxOnTop: false });
    expect(out.dueMinor).toBe(50_000);
    expect(out.bogo).toEqual([{ offerId: 'b1', kind: 'bogo', name: BOGO.name, code: null, offMinor: 50_000 }]);
  });
  it('the cheaper of two sizes is the free one', () => {
    const out = workOutBill({ lines: [line('drink', 1, 6_000), line('drink', 1, 4_000)], bogo: [BOGO], taxOnTop: false });
    expect(out.lines.map((l) => l.offerMinor)).toEqual([0, 4_000]);
  });
  it('offer, then coupon, then points, then GST on top — mixed rates on one bill', () => {
    const out = workOutBill({
      lines: [line('drink', 2, 20_000, 1200), line('meal', 1, 30_000, 500)],
      bogo: [BOGO], coupon: COUPON, pointsMinor: 1_000, taxOnTop: true,
    });
    // ₹400 after the drink offer; 10% off = ₹40 shared 1:3; ₹10 of points shared after it.
    expect(out.billMinor).toBe(40_000);
    expect(out.coupon?.offMinor).toBe(4_000);
    expect(out.lines.map((l) => l.chargedMinor)).toEqual([9_000, 27_000]);
    expect(out.lines.map((l) => l.netMinor)).toEqual([8_750, 26_250]);
    expect(out.lines.map((l) => l.taxMinor)).toEqual([1_050, 1_313]);
    expect(out.dueMinor).toBe(8_750 + 26_250 + 1_050 + 1_313);
  });
  it('a coupon smaller than the discount is not taken: the discount stays', () => {
    const out = workOutBill({ lines: [line('meal', 1, 10_000)], bogo: [], coupon: COUPON, discountMinor: 2_000, taxOnTop: false });
    expect(out).toMatchObject({ kept: 'discount', coupon: null, dueMinor: 8_000 });
  });
  it('BR-1 — a bill discount and a buy-get offer on one bill: the offer at the row prices, then the discount on what is left', () => {
    // Two drinks of ₹500 (buy 1 get 1) and tape of ₹300, ₹100 off the bill. The till shares the ₹100 by price, as it always did.
    const sent = spreadDiscount([100_000, 30_000], 10_000);
    const out = workOutBill({
      lines: [{ ...line('drink', 2, sent[0]!), drawnMinor: 100_000 }, { ...line('tape', 1, sent[1]!), drawnMinor: 30_000 }],
      bogo: [BOGO], taxOnTop: false,
    });
    // ₹1,300 − ₹500 free − ₹100 = ₹700. Before Jira GRW-801 the offer was worked out on the lines after the discount: ₹738.46.
    expect(out.bogo[0]!.offMinor).toBe(50_000);
    expect(out.dueMinor).toBe(70_000);
    expect(out.lines.map((l) => l.chargedMinor)).toEqual([43_750, 26_250]);
    // The server's own share-out says the same, line by line: what the sale writes is each line before its offer, less the offer.
    const api = applyOffers([{ productId: 'drink', qty: 2, paidMinor: sent[0]!, drawnMinor: 100_000 }, { productId: 'tape', qty: 1, paidMinor: sent[1]!, drawnMinor: 30_000 }], [BOGO], null);
    expect(api.paidMinor.map((p, i) => p - api.perLine[i]!)).toEqual([43_750, 26_250]);
    expect(api.paidMinor.reduce((s, p) => s + p, 0)).toBe(120_000);
    // A till before 801 says nothing of what it drew: the offer on the lines as sent, as before.
    expect(workOutBill({ lines: [line('drink', 2, sent[0]!), line('tape', 1, sent[1]!)], bogo: [BOGO], taxOnTop: false }).dueMinor).toBe(120_000 - Math.round(sent[0]! / 2));
  });
  it('BR-1 — a % coupon is a % of what the offers leave: 10% off two drinks of ₹500 (buy 1 get 1) is ₹50', () => {
    const out = workOutBill({ lines: [line('drink', 2, 100_000)], bogo: [BOGO], coupon: COUPON, taxOnTop: false });
    expect(out).toMatchObject({ billMinor: 50_000, coupon: { offMinor: 5_000 }, dueMinor: 45_000 });
    // The till's % bill discount is the same ₹50 (the dashboard's sheet measures it by what is left), and comes off after the offer.
    const discounted = workOutBill({ lines: [{ ...line('drink', 2, 95_000), drawnMinor: 100_000 }], bogo: [BOGO], taxOnTop: false });
    expect(discounted).toMatchObject({ bogo: [{ offMinor: 50_000 }], dueMinor: 45_000 });
  });
  it('a discount that takes a line below ₹0 leaves it at ₹0, and the bill is free', () => {
    const out = workOutBill({ lines: [line('meal', 1, 10_000)], bogo: [], coupon: { ...COUPON, offBp: null, offMinor: 50_000 }, taxOnTop: true });
    expect(out.lines[0]!.netMinor).toBe(0);
    expect(out.dueMinor).toBe(0);
    expect(isFreeBill(10_000, out.dueMinor)).toBe(true);
  });
  it('the large-amount question: five times the list, never below ₹10,000', () => {
    expect(largeAmountCeiling(100)).toBe(10_000_00);
    expect(largeAmountCeiling(500_000)).toBe(2_500_000);
  });
  it('30 lines in well under 5 ms', () => {
    const lines = Array.from({ length: 30 }, (_, i) => line(i % 3 === 0 ? 'drink' : `p${i}`, 1 + (i % 4), 999 * (i + 1), [0, 500, 1200, 1800, 2800][i % 5]!));
    workOutBill({ lines, bogo: [BOGO], coupon: COUPON, pointsMinor: 777, taxOnTop: true });
    const start = performance.now();
    for (let n = 0; n < 100; n++) workOutBill({ lines, bogo: [BOGO], coupon: COUPON, pointsMinor: 777, taxOnTop: true });
    expect((performance.now() - start) / 100).toBeLessThan(5);
  });
});

const withoutCode = ({ code: _code, ...terms }: CouponTerms) => terms;

describe('security review #3 — the copy holds no coupon code', () => {
  it('SHA-256 is the standard one', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
  it('a code is found by its salted hash, typed in any case with spaces; the copy says no code', () => {
    const rules: TillMoneyRules = {
      version: MONEY_RULES_VERSION, timeZone: 'Asia/Kolkata', gst: { taxOnTop: false, rates: { dine_in: null, takeaway: null, delivery: null } }, bogo: [],
      coupons: [{ ...withoutCode(COUPON), name: 'Ten off', codeHash: couponCodeHash('s1', 'TEN') }], couponSalt: 's1',
    };
    expect(JSON.stringify(rules)).not.toContain('"TEN"');
    expect(couponCodeHash('s1', 'TEN')).not.toBe(couponCodeHash('s2', 'TEN'));
    const out = workOutFromCopy(rules, { lines: [{ productId: 'meal', qty: 1, paidMinor: 10_000, dishRateBp: null }], couponCode: ' ten ', orderType: null, at: new Date() });
    expect(out).toMatchObject({ couponNo: null, coupon: { code: 'TEN', offMinor: 1_000 }, dueMinor: 9_000 });
  });
});

describe('security review #4 — a buy-get offer frees no more than the catalogue price', () => {
  it('two drinks of ₹500 typed up to ₹5,000 each: the free one is ₹500 off, not ₹5,000', () => {
    const out = applyOffers([{ productId: 'drink', qty: 2, paidMinor: 1_000_000, listMinor: 100_000 }], [BOGO], null);
    expect(out.offMinor).toBe(50_000);
    // Typed down, the typed price stands.
    expect(applyOffers([{ productId: 'drink', qty: 2, paidMinor: 80_000, listMinor: 100_000 }], [BOGO], null).offMinor).toBe(40_000);
  });
});

describe("the till's copy, with no internet", () => {
  const rules: TillMoneyRules = {
    version: MONEY_RULES_VERSION,
    timeZone: 'Asia/Kolkata',
    gst: { taxOnTop: true, rates: { dine_in: null, takeaway: null, delivery: null } },
    bogo: [{ ...BOGO, validFrom: null, validUntil: '2026-12-30' }],
    coupons: [{ ...withoutCode(COUPON), codeHash: couponCodeHash('branch-salt', 'TEN'), validUntil: '2026-12-30' }],
    couponSalt: 'branch-salt',
  };
  const drinks = [{ productId: 'drink', qty: 2, paidMinor: 100_000, dishRateBp: 500 }];

  it('AC-5 — an offer that ends at midnight counts for a bill at 11:50 pm in the branch, whatever the time it is sent', () => {
    const at = new Date('2026-12-30T18:20:00Z'); // 11:50 pm in India
    expect(dayIn('Asia/Kolkata', at)).toBe('2026-12-30');
    expect(workOutFromCopy(rules, { lines: drinks, orderType: null, at }).bogo).toHaveLength(1);
    // Ten minutes after midnight it has ended.
    expect(workOutFromCopy(rules, { lines: drinks, orderType: null, at: new Date('2026-12-30T18:40:00Z') }).bogo).toHaveLength(0);
  });
  it('review #1 — a coupon typed with a discount on the bill, and refused: the discount still comes off (₹1,000, ₹100 off, 5% on top: ₹945)', () => {
    // A coupon typed: the till asks with the lines at their prices, and the discount beside them.
    const ask = { lines: [{ productId: 'meal', qty: 1, paidMinor: 100_000, drawnMinor: 100_000, dishRateBp: 500 }], discountMinor: 10_000, orderType: null, at: new Date('2026-12-30T10:00:00Z') };
    expect(workOutFromCopy(rules, { ...ask, couponCode: 'ONCEEACH' })).toMatchObject({ couponNo: { why: 'needs_internet' }, dueMinor: 94_500, taxMinor: 4_500 });
    expect(workOutFromCopy(rules, { ...ask, couponCode: 'TEN' })).toMatchObject({ couponNo: null, kept: 'coupon', dueMinor: 94_500 });
    expect(workOutFromCopy(rules, { ...ask, discountMinor: 20_000, couponCode: 'TEN' })).toMatchObject({ kept: 'discount', coupon: null, dueMinor: 84_000 });
  });

  it('AC-7 — a code not in the copy (one counted per guest) needs the internet: not taken, and the total does not change', () => {
    const at = new Date('2026-12-30T10:00:00Z');
    const without = workOutFromCopy(rules, { lines: drinks, orderType: null, at });
    const typed = workOutFromCopy(rules, { lines: drinks, orderType: null, at, couponCode: 'ONCEEACH' });
    expect(typed.couponNo).toEqual({ why: 'needs_internet' });
    expect(typed.dueMinor).toBe(without.dueMinor);
    expect(typed.coupon).toBeNull();
  });
  it('a coupon in the copy is taken on its day, and refused after it with the same reason the API gives', () => {
    const on = workOutFromCopy(rules, { lines: drinks, orderType: null, at: new Date('2026-12-30T10:00:00Z'), couponCode: ' ten ' });
    expect(on.coupon?.offMinor).toBe(5_000);
    const after = workOutFromCopy(rules, { lines: drinks, orderType: null, at: new Date('2026-12-31T10:00:00Z'), couponCode: 'TEN' });
    expect(after.couponNo).toEqual({ why: 'ended', on: '2026-12-30' });
    expect(couponRefusal({ validFrom: null, validUntil: null, minBillMinor: 50_000 }, { day: '2026-12-30', baseMinor: 49_999 })).toEqual({ why: 'minimum', minMinor: 50_000 });
  });
  it("the order type's rate wins over the dish's", () => {
    const typed: TillMoneyRules = { ...rules, gst: { taxOnTop: true, rates: { dine_in: 1800, takeaway: null, delivery: null } } };
    const out = workOutFromCopy(typed, { lines: [{ productId: 'meal', qty: 1, paidMinor: 10_000, dishRateBp: 500 }], orderType: 'dine_in', at: new Date() });
    expect(out.lines[0]!.rateBp).toBe(1800);
    expect(out.dueMinor).toBe(11_800);
  });
});

/* ------------------------------------------------------------------------------------------------ AC-8 */

/** A small, seeded random source: the same 10,000 bills on every run. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 2 ** 32;
  };
}

/*
 * Review of GRW-801 (#6) — the figures AC-8 checks against are worked out here by hand, from the rules as the ticket says them, with none of
 * the code under test: exact sharing in BigInt, the buy-get pieces counted one by one, each step in the BR-1 order.
 */
const byHand = {
  /** Largest remainder, exact: the floors, then a paisa each to the largest remainders, ties to the earlier. */
  share(weights: readonly number[], target: number): number[] {
    const total = weights.reduce((s, w) => s + w, 0);
    if (total <= 0 || target <= 0) return weights.map(() => 0);
    const T = BigInt(total);
    const parts = weights.map((w, i) => ({ i, q: (BigInt(w) * BigInt(target)) / T, r: (BigInt(w) * BigInt(target)) % T }));
    let left = target - parts.reduce((s, p) => s + Number(p.q), 0);
    const out = parts.map((p) => Number(p.q));
    for (const p of [...parts].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))) {
      if (left-- <= 0) break;
      out[p.i]! += 1;
    }
    return out;
  },
  /** A sum taken off lines in proportion; never below ₹0; more than all of them takes all. */
  off(amounts: readonly number[], minor: number): number[] {
    const a = amounts.map((x) => Math.max(0, x));
    const total = a.reduce((s, x) => s + x, 0);
    if (minor <= 0 || total <= 0) return a;
    if (minor >= total) return a.map(() => 0);
    const parts = byHand.share(a, minor);
    return a.map((x, i) => x - parts[i]!);
  },
  /** Each rule in turn: its pieces (what is left of each line, a piece at a time), the cheapest `get` of every `buy + get` free. */
  bogo(lines: ReadonlyArray<{ productId: string; qty: number; grossMinor: number }>, rules: readonly BogoRule[]) {
    const per = lines.map(() => 0);
    let applied = 0;
    for (const r of rules) {
      const pieces: Array<{ line: number; price: number }> = [];
      lines.forEach((l, i) => {
        const left = l.grossMinor - per[i]!;
        if (l.productId === r.productId && l.qty > 0 && left > 0) for (let k = 0; k < l.qty; k++) pieces.push({ line: i, price: left / l.qty });
      });
      const free = Math.floor(pieces.length / (r.buy + r.get)) * r.get;
      pieces.sort((a, b) => a.price - b.price || a.line - b.line);
      const freed = new Map<number, number>();
      for (const p of pieces.slice(0, free)) freed.set(p.line, (freed.get(p.line) ?? 0) + 1);
      for (const [i, k] of freed) {
        const left = lines[i]!.grossMinor - per[i]!;
        const part = k >= lines[i]!.qty ? left : Math.round((left * k) / lines[i]!.qty);
        per[i]! += part;
        applied += part;
      }
    }
    return { per, applied };
  },
  coupon: (c: CouponTerms, base: number) => (base <= 0 ? 0 : Math.min(c.offBp !== null ? Math.floor((base * c.offBp + 5_000) / 10_000) : (c.offMinor ?? 0), base)),
  taxOn: (minor: number, bp: number) => Math.round((minor * bp) / 10_000),
  inside: (minor: number, bp: number) => (bp <= 0 ? 0 : minor - Math.round((minor * 10_000) / (10_000 + bp))),
};

type HandLine = { productId: string; qty: number; paidMinor: number; drawnMinor?: number; rateBp: number | null };
/** BR-1: row price → buy-get offers → the bill's discount or the coupon, whichever is larger → points → GST. */
function workedByHand(b: { lines: HandLine[]; bogo: BogoRule[]; coupon: CouponTerms | null; couponTyped: boolean; discountMinor: number; pointsMinor: number; taxOnTop: boolean }) {
  // The discount already shared into the lines by the till (no code typed), or beside them (a code typed: the lines at their prices).
  const inLines = !b.couponTyped && b.lines.every((l) => l.drawnMinor !== undefined) ? b.lines.reduce((s, l) => s + l.drawnMinor! - l.paidMinor, 0) : 0;
  const drawn = b.lines.map((l) => (inLines > 0 ? l.drawnMinor! : l.paidMinor));
  const { per } = byHand.bogo(b.lines.map((l, i) => ({ productId: l.productId, qty: l.qty, grossMinor: drawn[i]! })), b.bogo);
  let after = drawn.map((d, i) => d - per[i]!);
  if (inLines > 0) after = byHand.off(after, inLines);
  if (b.couponTyped) {
    const couponMinor = b.coupon ? byHand.coupon(b.coupon, after.reduce((s, a) => s + a, 0)) : 0;
    after = byHand.off(after, b.coupon && couponMinor >= b.discountMinor ? couponMinor : b.discountMinor);
  }
  const net = byHand.off(after, b.pointsMinor);
  const tax = net.map((n, i) => (b.lines[i]!.rateBp ? (b.taxOnTop ? byHand.taxOn(n, b.lines[i]!.rateBp!) : byHand.inside(n, b.lines[i]!.rateBp!)) : 0));
  const taxMinor = tax.reduce((s, t) => s + t, 0);
  return { net, tax, due: net.reduce((s, n) => s + n, 0) + (b.taxOnTop ? taxMinor : 0) };
}

describe('AC-8 — 10,000 made-up bills: the till’s figure is the one worked out by hand, to the paisa', () => {
  it('the hand rules are right on bills small enough to check by eye', () => {
    expect(byHand.share([10_000, 10_000, 10_000], 10_000)).toEqual([3_334, 3_333, 3_333]);
    expect(byHand.off([1, 1, 1], 1)).toEqual([0, 1, 1]);
    // ₹1,000 at 5% on top, ₹100 off, a code refused: ₹945.
    expect(workedByHand({ lines: [{ productId: 'meal', qty: 1, paidMinor: 100_000, drawnMinor: 100_000, rateBp: 500 }], bogo: [], coupon: null, couponTyped: true, discountMinor: 10_000, pointsMinor: 0, taxOnTop: true }).due).toBe(94_500);
    // Two drinks of ₹500 (buy 1 get 1) and tape of ₹300, ₹100 off shared by price: ₹700.
    const sent = byHand.off([100_000, 30_000], 10_000);
    expect(workedByHand({ lines: [{ productId: 'drink', qty: 2, paidMinor: sent[0]!, drawnMinor: 100_000, rateBp: null }, { productId: 'tape', qty: 1, paidMinor: sent[1]!, drawnMinor: 30_000, rateBp: null }], bogo: [BOGO], coupon: null, couponTyped: false, discountMinor: 10_000, pointsMinor: 0, taxOnTop: false }).due).toBe(70_000);
  });
  it('every bill: plain, a discount shared by the till, a coupon, and a coupon typed beside a discount (taken, smaller, or refused)', () => {
    const rnd = seeded(801);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const RATES = [null, 0, 500, 1200, 1800, 2800] as const;
    const kinds = { plain: 0, discounted: 0, coupon: 0, besideTaken: 0, besideKept: 0, besideRefused: 0 };
    for (let n = 0; n < 10_000; n++) {
      const count = 1 + Math.floor(rnd() * 30);
      const lines: HandLine[] = Array.from({ length: count }, () => {
        const qty = 1 + Math.floor(rnd() * 5);
        // ₹0.01 to ₹5,000 a piece, some typed down to nothing.
        const each = rnd() < 0.05 ? 0 : 1 + Math.floor(rnd() * 500_000);
        return { productId: pick(['drink', 'meal', 'shirt', 'pen', 'belt']), qty, paidMinor: each * qty, rateBp: pick(RATES) };
      });
      const sum = lines.reduce((s, l) => s + l.paidMinor, 0);
      const bogo: BogoRule[] = rnd() < 0.5 ? [{ ...BOGO, buy: 1 + Math.floor(rnd() * 3), get: 1 + Math.floor(rnd() * 2) }] : [];
      if (rnd() < 0.3) bogo.push({ id: 'b2', name: 'Pens', productId: 'pen', buy: 2, get: 1 });
      const aCoupon = (): CouponTerms => (rnd() < 0.5 ? { ...COUPON, offBp: 1 + Math.floor(rnd() * 10_000) } : { ...COUPON, offBp: null, offMinor: 100 * (1 + Math.floor(rnd() * 5_000)) });
      let coupon: CouponTerms | null = null;
      let couponTyped = false;
      let discountMinor = 0;
      const roll = rnd();
      if (roll < 0.25) {
        // A discount on the bill, shared by price by the till, with what each line was drawn at (BR-1).
        discountMinor = Math.floor(rnd() * sum);
        const sent = byHand.off(lines.map((l) => l.paidMinor), discountMinor);
        lines.forEach((l, i) => Object.assign(l, { drawnMinor: l.paidMinor, paidMinor: sent[i]! }));
        kinds.discounted += discountMinor > 0 ? 1 : 0;
      } else if (roll < 0.45) {
        coupon = aCoupon();
        couponTyped = true;
        kinds.coupon += 1;
      } else if (roll < 0.75) {
        // A code typed beside a discount: the lines at their prices (and drawn at them), the discount beside; the code good or refused.
        couponTyped = true;
        discountMinor = Math.floor(rnd() * sum);
        if (rnd() < 0.7) lines.forEach((l) => Object.assign(l, { drawnMinor: l.paidMinor }));
        coupon = rnd() < 0.6 ? aCoupon() : null;
      } else kinds.plain += 1;
      const pointsMinor = rnd() < 0.3 ? Math.floor(rnd() * 50_000) : 0;
      const taxOnTop = rnd() < 0.6;

      const till = workOutBill({ lines, bogo, coupon, couponTyped, discountMinor, pointsMinor, taxOnTop });
      const hand = workedByHand({ lines, bogo, coupon, couponTyped, discountMinor, pointsMinor, taxOnTop });
      const at = `bill ${n}`;
      expect(till.lines.map((l) => l.netMinor), at).toEqual(hand.net);
      expect(till.lines.map((l) => l.taxMinor), at).toEqual(hand.tax);
      expect(till.dueMinor, at).toBe(hand.due);
      if (couponTyped && discountMinor > 0) {
        if (!coupon) kinds.besideRefused += 1;
        else if (till.kept === 'coupon') kinds.besideTaken += 1;
        else kinds.besideKept += 1;
        // Never both, never neither: one of the coupon and the discount comes off.
        expect(till.kept === 'coupon' ? till.coupon !== null : till.coupon === null, at).toBe(true);
      }
      expect(till.lines.every((l) => l.netMinor >= 0 && l.taxMinor >= 0 && l.taxableMinor + (taxOnTop ? 0 : l.taxMinor) === l.netMinor), at).toBe(true);
      expect(till.lines.every((l) => l.offers.reduce((s, o) => s + o.offMinor, 0) === l.offerMinor), at).toBe(true);
    }
    // Every kind of bill was tried, many times.
    for (const [kind, seen] of Object.entries(kinds)) expect(seen, kind).toBeGreaterThan(300);
  });
  it('the order-type rate is the same rule on both sides', () => {
    const rules = { taxOnTop: true, rates: { dine_in: 500, takeaway: null, delivery: 1800 } };
    expect(rateFor(rules, 'dine_in', 1200)).toBe(500);
    expect(rateFor(rules, 'takeaway', 1200)).toBe(1200);
    expect(applyOffers([], [], null).offMinor).toBe(0);
  });
});

// Review of GRW-801 (#1) — the till's copy says whether the business is GST-registered, so a bill kept offline shows the GST inside its
// prices only where the same bill online would (a tax invoice): never for an unregistered or composition business.
describe('the copy says who may show GST', () => {
  it('a regular registration may; unregistered, composition and no settings may not', () => {
    expect(gstRulesOf({ status: 'regular' }).registered).toBe(true);
    expect(gstRulesOf({ status: 'regular', tax_on_top: true }).registered).toBe(true);
    expect(gstRulesOf({ status: 'unregistered' }).registered).toBe(false);
    expect(gstRulesOf({ status: 'composition' }).registered).toBe(false);
    expect(gstRulesOf(null).registered).toBe(false);
  });
});
