import { describe, expect, it } from 'vitest';
import type { Product } from './api-types';
import { expiredOnDay, lessSold } from './till-copy';
import { groupProductLines, QUICK_LINE_ID, QUICK_PREFIX } from './till-sizes';
import { flagWords } from '../reports/needs-checking/flag-words';
import { ledgerKindKey } from '../products/throw-away-words';
import { readQuickItem } from '../appointments/new/QuickItemSheet';

/** Jira GRW-804 — a shop's till with no internet: its own counts, expiry by the day of sale, quick items and pieces counted by hand. */
const bar = (more: Partial<Product> = {}): Product =>
  ({ id: 'bar', name: 'Protein bar', priceMinor: '9900', stock: 6, gstRateBp: 1800, ...more }) as unknown as Product;
const jersey = (): Product =>
  ({
    id: 'jersey',
    name: 'India cricket jersey',
    priceMinor: '79900',
    stock: 3,
    sizes: [
      { id: 'm', option1: 'M', stock: 3 },
      { id: 'l', option1: 'L', stock: 1 },
    ],
  }) as unknown as Product;

describe('the till stock maths (FR-1, FR-9)', () => {
  it('AC-1 — 3 jerseys in M, 2 sold offline: the size picker shows 1', () => {
    const [j] = lessSold([jersey()], [{ productId: 'jersey', variantId: 'm', qty: 2 }]);
    expect(j!.sizes!.find((s) => s.id === 'm')!.stock).toBe(1);
    expect(j!.sizes!.find((s) => s.id === 'l')!.stock).toBe(1);
  });

  it('never goes below 0 (BR-1), however many were sold', () => {
    expect(lessSold([bar({ stock: 1 })], [{ productId: 'bar', qty: 2 }])[0]!.stock).toBe(0);
  });

  it('two bills of the same piece add up', () => {
    expect(lessSold([bar()], [{ productId: 'bar', qty: 2 }, { productId: 'bar', qty: 3 }])[0]!.stock).toBe(1);
  });

  it('never more past their date than are left on the shelf', () => {
    const [p] = lessSold([bar({ stock: 4, expired: { qty: 4, on: '2026-12-29', since: '2026-12-29' } })], [{ productId: 'bar', qty: 3 }]);
    expect(p!.stock).toBe(1);
    expect(p!.expired!.qty).toBe(1);
  });

  it('a product nobody sold is the same object', () => {
    const p = bar();
    expect(lessSold([p], [])[0]).toBe(p);
  });
});

describe('expired by the day of the sale (FR-3, D7)', () => {
  const withBatches = bar({ stock: 6, batches: [{ on: '2026-12-29', qty: 4 }, { on: '2027-03-01', qty: 2 }] });

  it('AC-3 — a batch good on 28 Dec is past its date on 30 Dec', () => {
    expect(expiredOnDay([withBatches], '2026-12-28')[0]!.expired).toBeUndefined();
    expect(expiredOnDay([withBatches], '2026-12-30')[0]!.expired).toEqual({ qty: 4, on: '2026-12-29', since: '2026-12-29' });
  });

  it('a batch is good on its own date', () => {
    expect(expiredOnDay([withBatches], '2026-12-29')[0]!.expired).toBeUndefined();
  });

  it('a batch on hold is off the shelf whatever its date', () => {
    const p = bar({ stock: 6, batches: [{ on: '2027-03-01', qty: 2, held: true }] });
    expect(expiredOnDay([p], '2026-12-28')[0]!.expired).toEqual({ qty: 2, on: null, since: null, held: 2 });
  });

  it('never more than are left', () => {
    const p = bar({ stock: 2, batches: [{ on: '2026-12-01', qty: 5 }] });
    expect(expiredOnDay([p], '2026-12-30')[0]!.expired!.qty).toBe(2);
  });

  it('a product with no batches keeps what the server said', () => {
    const p = bar({ expired: { qty: 1, on: '2026-12-01', since: '2026-12-01' } });
    expect(expiredOnDay([p], '2026-12-30')[0]).toBe(p);
  });

  it('judges a size by its own batches', () => {
    const p = { ...jersey(), sizes: [{ id: 'm', option1: 'M', stock: 3, batches: [{ on: '2026-12-29', qty: 1 }] }] } as unknown as Product;
    expect(expiredOnDay([p], '2026-12-30')[0]!.sizes![0]!.expired).toEqual({ qty: 1, on: '2026-12-29', since: '2026-12-29' });
  });
});

describe('what the bill sends (FR-2, FR-5)', () => {
  it('a quick item goes as the quick line, with what was typed and the code', () => {
    const id = `${QUICK_PREFIX}one`;
    const quick = { name: 'Cricket ball (red)', gstRateBp: 1200, barcode: '8901234567890' };
    const sold = groupProductLines([{ product: { id, quick } }, { product: { id, quick } }], [35000, 35000]);
    expect(sold).toEqual([{ productId: QUICK_LINE_ID, qty: 2, paidMinor: 70000, quick }]);
  });

  it('two quick items stay two lines', () => {
    const a = { id: `${QUICK_PREFIX}a`, quick: { name: 'Grip tape', gstRateBp: 1800 } };
    const b = { id: `${QUICK_PREFIX}b`, quick: { name: 'Wrist band', gstRateBp: 1800 } };
    expect(groupProductLines([{ product: a }, { product: b }], [5000, 8000]).map((l) => l.quick?.name)).toEqual(['Grip tape', 'Wrist band']);
  });

  it('one piece counted by hand is the row’s word', () => {
    const sold = groupProductLines([{ product: { id: 'bat' } }, { product: { id: 'bat', handCounted: true } }], [120000, 120000]);
    expect(sold).toEqual([{ productId: 'bat', qty: 2, paidMinor: 240000, handCounted: true }]);
  });

  it('a row nobody counted by hand does not say so', () => {
    expect(groupProductLines([{ product: { id: 'bat' } }], [120000])[0]).not.toHaveProperty('handCounted');
  });
});

describe('the quick item sheet’s boxes (validations)', () => {
  it('reads a name, a price in ₹ and pieces', () => {
    expect(readQuickItem('  Shin pads ', '450.50', '2')).toMatchObject({ trimmed: 'Shin pads', priceMinor: 45050, count: 2, nameWrong: false, priceWrong: false, piecesWrong: false });
  });

  it.each([
    ['', '100', '1', 'nameWrong'],
    ['a'.repeat(81), '100', '1', 'nameWrong'],
    ['Cap', '0', '1', 'priceWrong'],
    ['Cap', '12.345', '1', 'priceWrong'],
    ['Cap', 'abc', '1', 'priceWrong'],
    ['Cap', '100', '0', 'piecesWrong'],
    ['Cap', '100', '1000', 'piecesWrong'],
  ] as const)('%j / %j / %j is %s', (name, rupees, pieces, wrong) => {
    expect(readQuickItem(name, rupees, pieces)[wrong]).toBe(true);
  });

  it('80 letters and 999 pieces are allowed', () => {
    const r = readQuickItem('a'.repeat(80), '1', '999');
    expect([r.nameWrong, r.piecesWrong]).toEqual([false, false]);
  });

  it('never more pieces than the bill has room for', () => {
    expect(readQuickItem('Cap', '100', '5', 4)).toMatchObject({ piecesWrong: true, most: 4 });
  });
});

describe('what the owner reads (Needs checking, ledger)', () => {
  const say = { money: (m: number) => `₹${(m / 100).toFixed(2)}`, when: (iso: string) => iso };

  it('a piece counted by hand names the product, to count', () => {
    expect(flagWords({ code: 'hand_counted', detail: { items: [{ name: 'Kookaburra bat', qty: 2 }] } }, say)).toEqual({ key: 'hand_counted', names: ['Kookaburra bat'], values: { n: 2 }, count: { name: 'Kookaburra bat' } });
  });

  it('a quick item says its name, barcode and price', () => {
    const w = flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Cricket ball (red)', qty: 1, unitMinor: 35000, barcode: '8901234567890' }] } }, say);
    expect(w).toEqual({ key: 'unknown_product', names: [], values: { items: 'Cricket ball (red) (8901234567890, ₹350.00)', n: 1 } });
  });

  it('a bill counted after its sale says it took nothing again', () => {
    expect(ledgerKindKey({ kind: 'sold', reason: 'offline_counted' })).toBe('soldCounted');
    expect(ledgerKindKey({ kind: 'sold', reason: 'offline_short' })).toBe('sold');
  });
});
