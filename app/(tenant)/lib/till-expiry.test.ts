import { describe, expect, it } from 'vitest';
import type { Product, TillSize } from './api-types';
import { expiredRefusal, expiryKey, maySellExpired, noteFor, noteWords, refusedForExpiry, sellableOf, withSellAnyway } from './till-expiry';

/** Jira GRW-785 — what the till does with units past their date. */
const whey = (stock: number, expired?: { qty: number; on: string; since: string }): Product =>
  ({ id: 'whey', name: 'Whey protein 1 kg', stock, priceMinor: '249900', ...(expired ? { expired } : {}) }) as unknown as Product;
const tin = (stock: number, expired?: { qty: number; on: string; since: string }): TillSize =>
  ({ id: 't250', option1: '250 g', option2: null, priceMinor: null, sku: null, barcode: null, stock, ...(expired ? { expired } : {}) }) as TillSize;

describe('AC-01 — only in-date stock goes on the bill', () => {
  const p = whey(5, { qty: 2, on: '2026-12-02', since: '2026-12-02' });

  it('3 in date and 2 expired: the line holds 3; the 4th tap is refused for the date, not for the shelf', () => {
    expect(sellableOf(p, null, false)).toBe(3);
    expect(refusedForExpiry(p, null, 2, false)).toBe(false);
    expect(refusedForExpiry(p, null, 3, false)).toBe(true);
    // Five on the bill already: the shelf itself is out — the ordinary "none left", not a date.
    expect(refusedForExpiry(p, null, 5, false)).toBe(false);
  });

  it('"Sell anyway" lets the line take all 5', () => {
    expect(sellableOf(p, null, true)).toBe(5);
    expect(refusedForExpiry(p, null, 3, true)).toBe(false);
  });

  it('says "Only 3 in date — 2 expired on 2 Dec" (the year only when it is not this one)', () => {
    const n = noteFor(p)!;
    expect(n).toMatchObject({ key: 'p:whey', inDate: 3, expired: 2, date: '2026-12-02', since: false });
    expect(noteWords(n, 'en', '2026')).toEqual({ key: 'only', values: { inDate: 3, expired: 2, date: '2 Dec' } });
    expect(noteWords(n, 'en', '2027').values.date).toBe('2 Dec 2026');
  });

  it('none in date, and units of two past dates ("since" the oldest)', () => {
    const n = noteFor(whey(2, { qty: 2, on: '2026-12-02', since: '2026-11-28' }))!;
    expect(noteWords(n, 'en', '2026')).toEqual({ key: 'noneSince', values: { inDate: 0, expired: 2, date: '28 Nov' } });
  });

  it('a product (or size) with nothing expired has no note and sells its whole stock', () => {
    expect(noteFor(whey(4))).toBeNull();
    expect(sellableOf(whey(4), null, false)).toBe(4);
    expect(refusedForExpiry(whey(4), null, 4, false)).toBe(false);
  });

  it('a size carries its own count', () => {
    const shirt = whey(0);
    const size = tin(2, { qty: 2, on: '2026-12-04', since: '2026-12-04' });
    expect(sellableOf(shirt, size, false)).toBe(0);
    expect(refusedForExpiry(shirt, size, 0, false)).toBe(true);
    expect(noteFor(shirt, size)).toMatchObject({ key: 'p:whey:t250', variantId: 't250', inDate: 0 });
  });
});

describe('FR-03 · BR-02 — Sell anyway', () => {
  it('is offered to the owner and a manager only', () => {
    expect(['owner', 'manager', 'receptionist', 'staff', null].map(maySellExpired)).toEqual([true, true, false, false, false]);
  });

  it('rides on the lines it was said for, and on no other', () => {
    const lines = [{ productId: 'whey', qty: 5, paidMinor: 1 }, { productId: 'bar', qty: 1, paidMinor: 1 }, { productId: 'shirt', variantId: 't250', qty: 1, paidMinor: 1 }];
    expect(withSellAnyway(lines, new Set([expiryKey('whey'), expiryKey('shirt', 't250')]))).toEqual([
      { productId: 'whey', qty: 5, paidMinor: 1, sellExpired: true },
      { productId: 'bar', qty: 1, paidMinor: 1 },
      { productId: 'shirt', variantId: 't250', qty: 1, paidMinor: 1, sellExpired: true },
    ]);
    expect(withSellAnyway(lines, new Set())).toEqual(lines);
  });
});

describe("the server's refusal at save (a batch went off while the bill was open)", () => {
  it('names the product, and the size when there is one', () => {
    expect(expiredRefusal({ reason: 'expired', productId: 'whey', inDate: 3 })).toEqual({ productId: 'whey', variantId: null });
    expect(expiredRefusal({ reason: 'expired', productId: 'shirt', expiredVariantId: 't250' })).toEqual({ productId: 'shirt', variantId: 't250' });
    expect(expiredRefusal({ error: 'Only 2 left of Whey', left: 2 })).toBeNull();
    expect(expiredRefusal(undefined)).toBeNull();
  });
});
