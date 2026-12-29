import { describe, expect, it } from 'vitest';
import type { Product } from '../../lib/api-types';
import { changesFor, marginPct, newPrice, priceForMargin, priceRows, roundPrice, roundPriceUp } from './price-math';

/** Owner, 2026-11-29 — change prices by margin and demand. Worked by hand; amounts in paise. */
describe('margin', () => {
  it('a ₹799 ball that cost ₹500 has a 37% margin; no cost, no margin', () => {
    expect(marginPct(79_900, 50_000)).toBe(37);
    expect(marginPct(79_900, null)).toBeNull();
    expect(marginPct(0, 50_000)).toBeNull();
  });
  it('a 40% margin on a ₹500 cost is ₹833.33; 100% is impossible', () => {
    expect(priceForMargin(50_000, 40)).toBeCloseTo(83_333.33, 1);
    expect(priceForMargin(50_000, 100)).toBeNull();
  });
});

describe('rounding', () => {
  it('to the rupee, ending in 9, ending in 49/99', () => {
    expect(roundPrice(83_333, 'rupee')).toBe(83_300);
    expect(roundPrice(83_333, 'end9')).toBe(82_900);
    expect(roundPrice(83_333, 'end49')).toBe(84_900);
    expect(roundPrice(87_890, 'end9')).toBe(87_900);
    expect(roundPrice(300, 'end9')).toBe(900);
  });
});

// Bug, 2026-12-29 — Stock came in suggested ₹49 for a piece that cost ₹53.32: it used the NEAREST price. A price that has to
// cover a cost uses the NEXT one at or above. Change prices keeps the nearest (a 10% cut on ₹799 is ₹719, not ₹729).
describe('rounding up: the next price at or above', () => {
  it('₹74.65 → ₹75, ₹79, ₹99', () => {
    expect(roundPriceUp(7_465, 'rupee')).toBe(7_500);
    expect(roundPriceUp(7_465, 'end9')).toBe(7_900);
    expect(roundPriceUp(7_465, 'end49')).toBe(9_900);
  });
  it('an exact hit stays; one paisa over goes to the next', () => {
    expect(roundPriceUp(4_900, 'rupee')).toBe(4_900);
    expect(roundPriceUp(4_900, 'end9')).toBe(4_900);
    expect(roundPriceUp(4_900, 'end49')).toBe(4_900);
    expect(roundPriceUp(9_900, 'end49')).toBe(9_900);
    expect(roundPriceUp(4_901, 'rupee')).toBe(5_000);
    expect(roundPriceUp(4_901, 'end9')).toBe(5_900);
    expect(roundPriceUp(4_901, 'end49')).toBe(9_900);
  });
  it('small amounts: ₹3 → ₹3, ₹9, ₹49; nothing → ₹0, ₹9, ₹49', () => {
    expect(roundPriceUp(300, 'rupee')).toBe(300);
    expect(roundPriceUp(300, 'end9')).toBe(900);
    expect(roundPriceUp(300, 'end49')).toBe(4_900);
    expect(roundPriceUp(0, 'rupee')).toBe(0);
    expect(roundPriceUp(0, 'end9')).toBe(900);
    expect(roundPriceUp(-500, 'end49')).toBe(4_900);
  });
  it('₹840 → ₹840, ₹849, ₹849', () => {
    expect(roundPriceUp(84_000, 'rupee')).toBe(84_000);
    expect(roundPriceUp(84_000, 'end9')).toBe(84_900);
    expect(roundPriceUp(84_000, 'end49')).toBe(84_900);
  });
  it('the nearest price is left as it was, for Change prices: a cut may go down', () => {
    expect(roundPrice(7_465, 'end49')).toBe(4_900);
    expect(newPrice(79_900, null, { kind: 'pctDown', value: 10, rounding: 'end9' })).toBe(71_900);
    expect(newPrice(12_000, null, { kind: 'pctDown', value: 50, rounding: 'end49' })).toBe(4_900);
  });
});

describe('a rule on a price', () => {
  const r = (kind: Parameters<typeof newPrice>[2]['kind'], value: number, rounding: 'rupee' | 'end9' | 'end49' = 'rupee') => ({ kind, value, rounding });
  it('+10%, −10%, +₹50, −₹50', () => {
    expect(newPrice(79_900, null, r('pctUp', 10))).toBe(87_900);
    expect(newPrice(79_900, null, r('pctDown', 10))).toBe(71_900);
    expect(newPrice(79_900, null, r('rupeesUp', 50))).toBe(84_900);
    expect(newPrice(79_900, null, r('rupeesDown', 50))).toBe(74_900);
  });
  it('to a 40% margin, ending in 9: ₹500 cost → ₹829', () => {
    expect(newPrice(79_900, 50_000, r('margin', 40, 'end9'))).toBe(82_900);
  });
  it('refuses what cannot be: a margin with no cost, −100%, below ₹0, above ₹10,00,000, a negative value', () => {
    expect(newPrice(79_900, null, r('margin', 40))).toBeNull();
    expect(newPrice(79_900, null, r('pctDown', 100))).toBeNull();
    expect(newPrice(79_900, null, r('rupeesDown', 900))).toBeNull();
    expect(newPrice(99_000_000, null, r('pctUp', 50))).toBeNull();
    expect(newPrice(79_900, null, r('pctUp', -5))).toBeNull();
  });
});

describe('rows and what Apply sends', () => {
  const base = { currency: 'INR', imageUrl: null, locationId: 'l', sold: 0, lowStockAt: 0, categoryId: null, sku: null, barcode: null, gstRateBp: null, hsn: null, stock: 5 };
  const products = [
    { ...base, id: 'ball', name: 'Football', priceMinor: '79900', costMinor: '50000', active: true, categoryName: 'Football' },
    {
      ...base, id: 'jersey', name: 'Team Jersey', priceMinor: '89900', costMinor: null, active: true, categoryName: 'Sportswear',
      sizes: [
        { id: 'S', option1: 'S', option2: null, priceMinor: null, sku: null, barcode: null, stock: 3 },
        { id: 'XL', option1: 'XL', option2: null, priceMinor: '99900', sku: null, barcode: null, stock: 3 },
      ],
    },
    { ...base, id: 'old', name: 'Old Guard', priceMinor: '29900', costMinor: null, active: false, categoryName: null },
  ] as unknown as Product[];

  it('a row per product, plus each size with a price of its own; retired products are left out', () => {
    expect(priceRows(products).map((x) => x.key)).toEqual(['ball', 'jersey', 'jersey|XL']);
  });

  it('sends only rows that change, with the price each was when read', () => {
    const rows = priceRows(products);
    const all = new Set(rows.map((x) => x.key));
    expect(changesFor(rows, all, { kind: 'margin', value: 40, rounding: 'end9' })).toEqual([{ productId: 'ball', variantId: null, fromMinor: 79_900, toMinor: 82_900 }]);
    expect(changesFor(rows, new Set(['jersey|XL']), { kind: 'pctUp', value: 10, rounding: 'end9' })).toEqual([{ productId: 'jersey', variantId: 'XL', fromMinor: 99_900, toMinor: 109_900 }]);
  });
  // 0222 — a running shoe at ₹2,999 bought for ₹1,500; size 10 is bought for ₹1,800 and sells at the shoe's price.
  const shoe = [
    {
      ...base, id: 'shoe', name: 'Running Shoe', priceMinor: '299900', costMinor: '150000', active: true, categoryName: 'Shoes',
      sizes: [
        { id: '6', option1: '6', option2: null, priceMinor: null, costMinor: null, sku: null, barcode: null, stock: 4 },
        { id: '10', option1: '10', option2: null, priceMinor: null, costMinor: '180000', sku: null, barcode: null, stock: 3 },
      ],
    },
  ] as unknown as Product[];

  it('a size with its own cost is a row of its own, at the product’s price, with its own cost', () => {
    const rows = priceRows(shoe);
    expect(rows.map((x) => [x.key, x.priceMinor, x.fromMinor, x.costMinor])).toEqual([
      ['shoe', 299_900, 299_900, 150_000],
      ['shoe|10', 299_900, null, 180_000],
    ]);
  });

  it('a 40% margin: the shoe goes to ₹2,499 on ₹1,500, and size 10 keeps ₹2,999 on its ₹1,800 — sent, or it would follow the shoe down', () => {
    const rows = priceRows(shoe);
    expect(changesFor(rows, new Set(rows.map((x) => x.key)), { kind: 'margin', value: 40, rounding: 'end9' })).toEqual([
      { productId: 'shoe', variantId: null, fromMinor: 299_900, toMinor: 249_900 },
      { productId: 'shoe', variantId: '10', fromMinor: null, toMinor: 299_900 },
    ]);
  });

  it('up 10%: size 10 lands where the shoe does, so it is not sent and keeps following the shoe', () => {
    const rows = priceRows(shoe);
    expect(changesFor(rows, new Set(rows.map((x) => x.key)), { kind: 'pctUp', value: 10, rounding: 'end9' })).toEqual([{ productId: 'shoe', variantId: null, fromMinor: 299_900, toMinor: 329_900 }]);
    // Size 10 alone, the shoe left as it is: it is given a price of its own.
    expect(changesFor(rows, new Set(['shoe|10']), { kind: 'pctUp', value: 10, rounding: 'end9' })).toEqual([{ productId: 'shoe', variantId: '10', fromMinor: null, toMinor: 329_900 }]);
  });
});
