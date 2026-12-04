import { describe, expect, it } from 'vitest';
import type { DeliveryDetail, Product, SupplierOrderDetail } from '../../lib/api-types';
import { addOne, allCame, findCode, groupOf, groupsFromOrder, groupsOf, isAllCame, parseQty, readDraft, stillOf, withLastPrices } from './delivery-draft';

/** Jira GRW-776 — the "Stock came in" form's rules, without a browser. */
const shirt = {
  id: 'p-shirt',
  name: 'Nike Dri-FIT shirt',
  priceMinor: '99900',
  costMinor: '40000',
  stock: 2,
  barcode: null,
  sku: null,
  sizes: [
    { id: 'v-30', option1: '30', option2: null, priceMinor: null, costMinor: '41000', sku: null, barcode: '2900000000301', stock: 2 },
    { id: 'v-32', option1: '32', option2: null, priceMinor: null, costMinor: null, sku: 'NK-32', barcode: null, stock: 0 },
  ],
} as unknown as Product;
const grip = { id: 'p-grip', name: 'Yonex grip', priceMinor: '15000', costMinor: null, stock: 7, barcode: '8901234567890', sku: null } as unknown as Product;

describe('Jira GRW-776 — the Stock came in form', () => {
  it('a product with sizes gets a row per size, priced at the size cost, else the product cost', () => {
    const g = groupOf(shirt);
    expect(g.sizes.map((s) => [s.variantId, s.label, s.price, s.stock])).toEqual([
      ['v-30', '30', '410', 2],
      ['v-32', '32', '400', 0],
    ]);
    expect(groupOf(grip).sizes).toEqual([{ variantId: null, label: null, qty: '', price: '', priceTouched: false, stock: 7 }]);
  });

  it("AC-01 — 10 × size 30 and 6 × size 32 at ₹420 make ₹6,720 before GST; a blank size is left off", () => {
    let g = groupOf(shirt);
    g = { ...g, sizes: g.sizes.map((s) => ({ ...s, qty: s.variantId === 'v-30' ? '10' : '6', price: '420' })) };
    const read = readDraft([g]);
    expect(read.problems.size).toBe(0);
    expect(read.goodsMinor).toBe(672_000);
    expect(read.lines).toEqual([
      { productId: 'p-shirt', variantId: 'v-30', qty: 10, priceMinor: 42_000 },
      { productId: 'p-shirt', variantId: 'v-32', qty: 6, priceMinor: 42_000 },
    ]);
    const onlyOne = readDraft([{ ...g, sizes: g.sizes.map((s) => (s.variantId === 'v-32' ? { ...s, qty: '' } : s)) }]);
    expect(onlyOne.lines.map((l) => l.variantId)).toEqual(['v-30']);
  });

  it('AC-02 — 0, a minus, a part, or nothing typed at all is "Write how many came"', () => {
    for (const qty of ['0', '-2', '1.5', 'abc']) expect(parseQty(qty), qty).toBeNull();
    expect(parseQty(' 12 ')).toBe(12);
    const g = groupOf(grip);
    expect(readDraft([g]).problems.get(g.key)).toBe('badQty');
    expect(readDraft([{ ...g, sizes: [{ ...g.sizes[0]!, qty: '0', price: '10' }] }]).problems.get(g.key)).toBe('badQty');
  });

  it('a price is needed, and never above ₹10,00,000 a piece', () => {
    const g = groupOf(grip);
    const row = g.sizes[0]!;
    expect(readDraft([{ ...g, sizes: [{ ...row, qty: '2', price: '' }] }]).problems.get(g.key)).toBe('priceNeeded');
    expect(readDraft([{ ...g, sizes: [{ ...row, qty: '2', price: '1000001' }] }]).problems.get(g.key)).toBe('badPrice');
    expect(readDraft([{ ...g, sizes: [{ ...row, qty: '2', price: '0' }] }]).lines).toEqual([{ productId: 'p-grip', variantId: null, qty: 2, priceMinor: 0 }]);
  });

  it('BR-05 — more than 200 lines is refused before it is sent', () => {
    const many = Array.from({ length: 201 }, () => {
      const g = groupOf(grip);
      return { ...g, sizes: [{ ...g.sizes[0]!, qty: '1', price: '1' }] };
    });
    expect(readDraft(many).tooMany).toBe(true);
    expect(readDraft(many.slice(0, 200)).tooMany).toBe(false);
  });

  it("FR-04 — the supplier's last price fills only what nobody typed", () => {
    const g = groupOf(shirt);
    const typed = { ...g, sizes: g.sizes.map((s) => (s.variantId === 'v-32' ? { ...s, price: '399', priceTouched: true } : s)) };
    const filled = withLastPrices(typed, [
      { variantId: 'v-30', priceMinor: 42_000 },
      { variantId: 'v-32', priceMinor: 42_000 },
    ]);
    expect(filled.sizes.map((s) => s.price)).toEqual(['420', '399']);
  });

  it('UX-09 — a scan finds the size or the product by its code, and adds one piece each time', () => {
    expect(findCode([shirt, grip], '2900000000301')).toEqual({ product: shirt, variantId: 'v-30' });
    expect(findCode([shirt, grip], 'NK-32')).toEqual({ product: shirt, variantId: 'v-32' });
    expect(findCode([shirt, grip], '8901234567890')).toEqual({ product: grip, variantId: null });
    expect(findCode([shirt, grip], 'nothing')).toBeNull();
    let groups = addOne([], shirt, 'v-30');
    groups = addOne(groups, shirt, 'v-30');
    groups = addOne(groups, grip, null);
    expect(groups.map((g) => g.sizes.map((s) => s.qty))).toEqual([['2', ''], ['1']]);
  });

  it('a saved delivery opens with its lines, the other sizes blank beside them, and a size no longer sold kept by name', () => {
    const d = {
      lines: [
        { id: 'l1', productId: 'p-shirt', variantId: 'v-32', name: 'Nike Dri-FIT shirt', sizeLabel: '32', qty: 6, priceMinor: 42_000, totalMinor: 252_000, stock: 6 },
        { id: 'l2', productId: 'p-shirt', variantId: 'v-gone', name: 'Nike Dri-FIT shirt', sizeLabel: '34', qty: 1, priceMinor: 42_000, totalMinor: 42_000, stock: 1 },
      ],
    } as unknown as DeliveryDetail;
    const [g] = groupsOf(d, [shirt]);
    expect(g!.sizes.map((s) => [s.variantId, s.qty, s.lineId ?? null, s.priceTouched])).toEqual([
      ['v-30', '', null, false],
      ['v-32', '6', 'l1', true],
      ['v-gone', '1', 'l2', true],
    ]);
    // Clearing a saved size's count takes its line off; the kept one still carries its id.
    const cleared = { ...g!, sizes: g!.sizes.map((s) => (s.lineId === 'l2' ? { ...s, qty: '' } : s)) };
    expect(readDraft([cleared]).lines).toEqual([{ id: 'l1', productId: 'p-shirt', variantId: 'v-32', qty: 6, priceMinor: 42_000 }]);
  });
});

describe('Jira GRW-779 — Stock came in against an order', () => {
  const order = {
    id: 'o-1',
    number: 1,
    receipts: 1,
    lines: [
      { id: 'l-30', productId: 'p-shirt', variantId: 'v-30', name: 'Nike Dri-FIT shirt', sizeLabel: '30', qty: 20, priceMinor: 43_000, stillSold: true, came: 12 },
      { id: 'l-grip', productId: 'p-grip', variantId: null, name: 'Yonex grip', sizeLabel: null, qty: 10, priceMinor: null, stillSold: true, came: 10 },
      { id: 'l-gone', productId: 'p-gone', variantId: null, name: 'Old cap', sizeLabel: null, qty: 4, priceMinor: 9_000, stillSold: false, came: 0 },
    ],
  } as unknown as SupplierOrderDetail;

  it('FR-01 — filled with what is still to come and the expected price; a size not asked for and one that has all come stay blank', () => {
    const groups = groupsFromOrder(order, [shirt, grip]);
    expect(groups.map((g) => [g.name, g.fromOrder])).toEqual([
      ['Nike Dri-FIT shirt', true],
      ['Yonex grip', true],
      ['Old cap', true],
    ]);
    expect(groups[0]!.sizes.map((s) => [s.variantId, s.qty, s.price, s.ordered, s.came])).toEqual([
      ['v-30', '8', '430', 20, 12],
      ['v-32', '', '400', undefined, undefined],
    ]);
    // All 10 grips came: blank, priced at the cost (none) — nothing to fill.
    expect(groups[1]!.sizes.map((s) => [s.qty, s.ordered, s.came])).toEqual([['', 10, 10]]);
    // A product no longer in the list keeps the order's name, and no shelf count.
    expect(groups[2]!.sizes).toEqual([{ variantId: null, label: null, qty: '4', price: '90', priceTouched: true, stock: null, ordered: 4, came: 0 }]);
    expect(isAllCame(groups)).toBe(true);
  });

  it('a size left at 0 did not come: left off, never "Write how many came"; every size at 0 reads as nothing to send', () => {
    const groups = groupsFromOrder(order, [shirt, grip]).map((g) => ({ ...g, sizes: g.sizes.map((s) => ({ ...s, qty: s.qty === '' ? '' : '0' })) }));
    const read = readDraft(groups);
    expect(read.problems.size).toBe(0);
    expect(read.lines).toEqual([]);
    expect(isAllCame(groups)).toBe(false);
  });

  it('"All came" puts every ordered size back to what is still to come, and keeps an item added that is not on the order', () => {
    const groups = groupsFromOrder(order, [shirt, grip]);
    const changed = [{ ...groups[0]!, sizes: groups[0]!.sizes.map((s) => ({ ...s, qty: s.variantId === 'v-30' ? '5' : '1' })) }, groups[1]!, groups[2]!, { ...groupOf(grip), key: 'extra' }];
    const back = allCame(changed);
    expect(back[0]!.sizes.map((s) => s.qty)).toEqual(['8', '']);
    expect(back[3]).toBe(changed[3]);
    expect(readDraft(back).lines).toEqual([
      { productId: 'p-shirt', variantId: 'v-30', qty: 8, priceMinor: 43_000 },
      { productId: 'p-gone', variantId: null, qty: 4, priceMinor: 9_000 },
    ]);
  });

  it('a minus is still refused on an order', () => {
    const groups = groupsFromOrder(order, [shirt, grip]);
    groups[0] = { ...groups[0]!, sizes: groups[0]!.sizes.map((s) => (s.variantId === 'v-30' ? { ...s, qty: '-2' } : s)) };
    expect(readDraft(groups).problems.get(groups[0]!.key)).toBe('badQty');
  });

  it('still to come never goes below 0 (an extra piece of one line pays for no other)', () => {
    expect(stillOf({ qty: 10, came: 12 })).toBe(0);
    expect(stillOf({ qty: 10 })).toBe(10);
  });
});
