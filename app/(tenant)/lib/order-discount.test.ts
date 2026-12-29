import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { billOff, namedOffers, orderDiscountMinor, orderLineAmounts } from './order-discount';

const line = (qty: number, price: number, paid: number, swappedFromId: string | null = null) => ({ qty, priceMinor: String(price), paidMinor: String(paid), swappedFromId });

describe('the discount an order screen names (QA 2026-11-15)', () => {
  it('₹240 of food charged ₹200 is ₹40 off', () => {
    expect(orderDiscountMinor([line(1, 18000, 15000), line(2, 3000, 5000)])).toBe(4000);
  });

  it('is what was given at the sale, whatever came back later', () => {
    // 2 Tikka at ₹180, 10% off = ₹324; one came back — the bill still had ₹36 off.
    expect(orderDiscountMinor([line(2, 18000, 32400)])).toBe(3600);
  });

  it('leaves reward points out: they have their own line', () => {
    expect(orderDiscountMinor([line(1, 50000, 47500)], 2500)).toBeNull();
    expect(orderDiscountMinor([line(1, 50000, 42500)], 2500)).toBe(5000);
  });

  it('says nothing when nothing came off, a price was raised, or money is hidden from this viewer', () => {
    expect(orderDiscountMinor([line(1, 18000, 18000)])).toBeNull();
    expect(orderDiscountMinor([line(1, 18000, 20000)])).toBeNull();
    expect(orderDiscountMinor([{ qty: 1, swappedFromId: null }])).toBeNull();
  });

  it('does not count a size swap’s replacement line as a second sale', () => {
    expect(orderDiscountMinor([line(1, 100000, 90000), line(1, 100000, 90000, 'orig')])).toBe(10000);
  });

  it('a price typed on the row is a price, not a discount: what the till drew the line at is what the discount comes off', () => {
    // Football, list ₹899, × 3 at ₹100 typed: ₹300 charged. Then the same with 10% off the bill, and with ₹20 of points too.
    const football = (paid: number, drawn?: number) => ({ ...line(3, 89900, paid), ...(drawn === undefined ? {} : { drawnMinor: String(drawn) }) });
    expect(orderDiscountMinor([football(30000, 30000)])).toBeNull();
    expect(orderDiscountMinor([football(27000, 30000)])).toBe(3000);
    expect(orderDiscountMinor([football(25000, 30000)], 2000)).toBe(3000);
    // Beside a line nobody re-priced, and one that does not say (added by an older dashboard: its own price).
    expect(orderDiscountMinor([football(27000, 30000), { ...line(1, 39900, 35910), drawnMinor: '39900' }])).toBe(6990);
    expect(orderDiscountMinor([football(27000, 30000), line(1, 39900, 39900)])).toBe(3000);
    // A price typed UP, then 10% off: list ₹150, sold at ₹200.
    expect(orderDiscountMinor([{ ...line(1, 15000, 18000), drawnMinor: '20000' }])).toBe(2000);
    // An order from before says nothing, and reads as it did.
    expect(orderDiscountMinor([football(30000)])).toBe(239700);
  });

  it('a dish taken off before the bill was paid was never sold, so its price is not a discount', () => {
    expect(orderDiscountMinor([line(2, 18000, 36000), { ...line(1, 18000, 0), cancelReason: 'Too much' }])).toBeNull();
    expect(orderDiscountMinor([line(2, 18000, 31000), { ...line(1, 18000, 0), drawnMinor: '18000', cancelReason: 'Too much' }])).toBe(5000);
  });

  it('is on the order screen, in the money block, before the total', () => {
    const src = readFileSync(new URL('../orders/[id]/OrderClient.tsx', import.meta.url), 'utf8');
    const money = src.slice(src.indexOf('className="ord-d-money"'));
    expect(money.indexOf("t('detail.discountGiven')")).toBeGreaterThan(-1);
    expect(money.indexOf("t('detail.discountGiven')")).toBeLessThan(money.indexOf("t('detail.total')"));
  });
});

/** QA, 2026-12-29 — Football ₹270, "Discount on the bill −₹30", Total ₹270: the lines did not add up. A line is what the till drew. */
describe('what each line of the order page says', () => {
  type L = Parameters<typeof orderLineAmounts>[0][number];
  const drawn = (qty: number, price: number, paid: number, d: number): L => ({ ...line(qty, price, paid), drawnMinor: String(d) });
  /** The page, added up as a reader does: the lines, less the discount and the points. */
  const adds = (lines: L[], points = 0) => orderLineAmounts(lines, points).reduce<number>((n, a) => n + (a ?? 0), 0) - (orderDiscountMinor(lines, points) ?? 0) - points;

  it('₹100 typed for each of 3, 10% off: ₹300, −₹30, ₹270', () => {
    const lines = [drawn(3, 89900, 27000, 30000)];
    expect(orderLineAmounts(lines)).toEqual([30000]);
    expect(adds(lines)).toBe(27000);
  });

  it('nothing typed, 10% off: ₹2,697, −₹269.70', () => {
    const lines = [drawn(3, 89900, 242730, 269700)];
    expect(orderLineAmounts(lines)).toEqual([269700]);
    expect(adds(lines)).toBe(242730);
  });

  it('a table’s bill: a dish added by an older till is at its own price, one taken off is ₹0, and the service charge and GST add up', () => {
    const lines: L[] = [
      drawn(2, 30000, 36000, 40000),
      line(1, 5000, 4500),
      { ...drawn(1, 30000, 0, 20000), cancelReason: 'Too much' },
      line(1, 4500, 4050),
      line(1, 2228, 2228),
    ];
    expect(orderLineAmounts(lines)).toEqual([40000, 5000, 0, 4500, 2228]);
    expect(adds(lines)).toBe(36000 + 4500 + 4050 + 2228);
  });

  it('a total typed down, a total typed up, and points on their own line', () => {
    expect(adds([drawn(3, 89900, 200000, 269700)])).toBe(200000);
    // Typed up, ₹2,697 to ₹2,800: the line at its price, and the ₹103 on a line of its own.
    expect(orderLineAmounts([drawn(3, 89900, 280000, 269700)])).toEqual([269700]);
    expect(billOff([drawn(3, 89900, 280000, 269700)], 0, [])).toEqual({ offers: [], restMinor: 0, addedMinor: 10300 });
    expect(orderLineAmounts([drawn(3, 30000, 51000, 60000)], 3000)).toEqual([60000]);
    expect(adds([drawn(3, 30000, 51000, 60000)], 3000)).toBe(51000);
  });

  it('an order from before stays as it was: each line what was paid for it', () => {
    expect(orderLineAmounts([line(3, 89900, 27000), line(1, 39900, 39900)])).toEqual([27000, 39900]);
  });

  it('a size swapped in is at what it was charged; and where the lines would come to less than was charged, they are what was paid', () => {
    expect(orderLineAmounts([drawn(1, 60000, 45000, 50000), line(1, 60000, 60000, 'orig')])).toEqual([50000, 60000]);
    expect(orderLineAmounts([drawn(1, 30000, 30000, 30000), line(1, 10000, 15000)])).toEqual([30000, 15000]);
  });

  it('says nothing to a viewer who is not shown money', () => {
    expect(orderLineAmounts([{ qty: 1, swappedFromId: null }])).toEqual([null]);
  });

  it('the order screen draws it, and a return still gives back what was paid', () => {
    const src = readFileSync(new URL('../orders/[id]/OrderClient.tsx', import.meta.url), 'utf8');
    expect(src).toContain('orderLineAmounts(order.lines, pointsMinor)');
    expect(src).toContain('l.paidMinor !== undefined ? <span className="ord-d-line-amount">{money(lineAmounts[i]!)}</span> : null');
    expect(src).toContain('paidMinor: l.paidMinor!,');
  });
});

/** QA, 2026-12-29 — the coupon was inside "Discount on the bill" and named nowhere. */
describe('the offers a bill took, by name', () => {
  const save10 = { name: 'SAVE10', offMinor: 2990 };
  it('each on its own line, and only the rest is the counter’s discount', () => {
    expect(namedOffers(4990, [save10])).toEqual({ offers: [save10], restMinor: 2000 });
    expect(namedOffers(2990, [save10])).toEqual({ offers: [save10], restMinor: 0 });
    expect(namedOffers(4990, [])).toEqual({ offers: [], restMinor: 4990 });
  });
  it('one that is not in what came off (the lines are already at the price after it) is not named, so the page adds up', () => {
    expect(namedOffers(2990, [save10, { name: 'Buy 1 get 1', offMinor: 5000 }])).toEqual({ offers: [save10], restMinor: 0 });
    expect(namedOffers(0, [save10])).toEqual({ offers: [], restMinor: 0 });
  });
  it('the order screen names them above "Discount on the bill"; an older API sends none', () => {
    const src = readFileSync(new URL('../orders/[id]/OrderClient.tsx', import.meta.url), 'utf8');
    expect(src).toContain('const off = billOff(order.lines, pointsMinor, order.offers ?? []);');
    expect(src).toMatch(/off\.offers\.map\([\s\S]{0,250}<dt>\{o\.name\}<\/dt>\s*<dd>−\{money\(o\.offMinor\)\}<\/dd>[\s\S]{0,120}off\.restMinor > 0 \?/);
  });
});

/** QA, 2026-12-29 — a total typed UP, ₹300 to ₹400: the paid screen said "Skipping Rope ₹300, Added ₹100", the order page "Skipping Rope ₹400". */
describe('a total typed up on the order page', () => {
  const rope = (paid: number, more: object = {}) => ({ ...line(1, 30000, paid), drawnMinor: '30000', ...more });
  const save10 = { name: 'SAVE10', offMinor: 4000 };
  it('the line at its price, "Added ₹100", then the coupon and the points', () => {
    expect(orderLineAmounts([rope(40000)])).toEqual([30000]);
    expect(billOff([rope(40000)], 0, [])).toEqual({ offers: [], restMinor: 0, addedMinor: 10000 });
    expect(billOff([rope(33000)], 3000, [save10])).toEqual({ offers: [save10], restMinor: 0, addedMinor: 10000 });
    // Added less than the coupon took: still both, not "Discount ₹20".
    expect(billOff([rope(28000)], 0, [save10])).toEqual({ offers: [save10], restMinor: 0, addedMinor: 2000 });
    expect(billOff([rope(40400), { ...line(1, 400, 400), kind: 'tax' }], 0, [])).toMatchObject({ addedMinor: 10400 });
  });
  it('only where every line says what it was drawn at; a discount, and an order from before, read as they did', () => {
    expect(billOff([line(1, 30000, 40000)], 0, [])).toEqual({ offers: [], restMinor: 0, addedMinor: 0 });
    expect(billOff([rope(40000), line(1, 10000, 10000)], 0, [])).toEqual({ offers: [], restMinor: 0, addedMinor: 0 });
    expect(billOff([rope(26000)], 0, [save10])).toEqual({ offers: [save10], restMinor: 0, addedMinor: 0 });
    expect(billOff([rope(25000)], 0, [save10])).toEqual({ offers: [save10], restMinor: 1000, addedMinor: 0 });
    expect(billOff([{ qty: 1, swappedFromId: null }], 0, [save10])).toEqual({ offers: [], restMinor: 0, addedMinor: 0 });
  });
  const src = readFileSync(new URL('../orders/[id]/OrderClient.tsx', import.meta.url), 'utf8');
  const card = src.slice(src.indexOf('className="ord-d-money"'));
  it('is drawn above the offers', () => {
    expect(card).toMatch(/off\.addedMinor > 0 \?[\s\S]{0,120}t\('detail\.added'\)[\s\S]{0,80}\+\{money\(off\.addedMinor\)\}[\s\S]{0,120}off\.offers\.map/);
  });

  /** QA, 2026-12-29 — lines of ₹547, "Total ₹440.64" and "Given back ₹106.36" below it: the Total was what was left. */
  it('after a return: Total is what the lines come to, then "Given back −", then what the bill is now', () => {
    expect(card).toMatch(/t\('detail\.total'\)\}<\/dt>\s*<dd>\{money\(\(order\.totalMinor \?\? 0\) \+ \(order\.refundedMinor \?\? 0\)\)\}/);
    expect(card).toMatch(/t\('detail\.givenBack'\)\}<\/dt>\s*<dd>−\{money\(order\.refundedMinor\)\}[\s\S]{0,120}t\('detail\.billNow'\)\}<\/dt>\s*<dd>\{money\(order\.totalMinor\)\}/);
    for (const lang of ['en', 'hi']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${lang}.json`, import.meta.url), 'utf8')).orders.detail;
      expect(words.added, lang).toBeTruthy();
      expect(words.billNow, lang).toBeTruthy();
    }
  });
});
