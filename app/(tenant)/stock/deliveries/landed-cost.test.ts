import { describe, expect, it } from 'vitest';
import type { Product } from '../../lib/api-types';
import { costRows, gstInCostDefault, parseMarkup, pieceCosts, suggestedPrice, priceCuts } from './landed-cost';

/** Owner, 2026-12-27 — landed cost on Stock came in: what one piece really cost, and the price a markup suggests. */
describe('what one piece cost you', () => {
  it('20 kurtis at ₹550, ₹550 GST, ₹450 transport: ₹550 + ₹27.50 + ₹22.50 = ₹600', () => {
    expect(pieceCosts([{ qty: 20, priceMinor: 55_000 }], { gstMinor: 55_000, transportMinor: 45_000, gstInCost: true })).toEqual([
      { priceMinor: 55_000, gstMinor: 2_750, transportMinor: 2_250, costMinor: 60_000 },
    ]);
  });
  it('shared by price: the dupatta at ₹900 carries more than the kurti at ₹550, and both match the API (₹598.79, ₹979.84)', () => {
    const [k, d] = pieceCosts([{ qty: 20, priceMinor: 55_000 }, { qty: 5, priceMinor: 90_000 }], { gstMinor: 77_500, transportMinor: 60_000, gstInCost: true });
    expect([k!.costMinor, d!.costMinor]).toEqual([59_879, 97_984]);
    expect(d!.transportMinor).toBeGreaterThan(k!.transportMinor);
  });
  it('GST left out of cost: only transport goes in', () => {
    expect(pieceCosts([{ qty: 20, priceMinor: 55_000 }], { gstMinor: 55_000, transportMinor: 45_000, gstInCost: false })[0]).toMatchObject({ gstMinor: 0, costMinor: 57_250 });
  });
  it('free pieces and an empty bill keep their price', () => {
    expect(pieceCosts([{ qty: 2, priceMinor: 0 }], { gstMinor: 0, transportMinor: 10_000, gstInCost: true })[0]!.costMinor).toBe(0);
    expect(pieceCosts([], { gstMinor: 100, transportMinor: 100, gstInCost: true })).toEqual([]);
  });
});

describe('does GST count in cost, before the owner says', () => {
  it('regular GST claims it back, or not known: off; composition or not registered: on', () => {
    expect(gstInCostDefault('regular')).toBe(false);
    expect(gstInCostDefault('composition')).toBe(true);
    expect(gstInCostDefault('unregistered')).toBe(true);
    // Not known (Settings not readable): off, as the API saves it — never a cost the shop may claim back.
    expect(gstInCostDefault(null)).toBe(false);
    expect(gstInCostDefault(undefined)).toBe(false);
  });
});

describe('the price a markup suggests', () => {
  it('₹600 + 40% = ₹840; ending in 9 → ₹839; ending in 49 → ₹849', () => {
    expect(suggestedPrice(60_000, 40, 'rupee')).toBe(84_000);
    expect(suggestedPrice(60_000, 40, 'end9')).toBe(83_900);
    expect(suggestedPrice(60_000, 40, 'end49')).toBe(84_900);
  });
  it('no cost, a markup out of range, or a price too large: no suggestion', () => {
    expect(suggestedPrice(0, 40, 'rupee')).toBeNull();
    expect(suggestedPrice(60_000, -5, 'rupee')).toBeNull();
    expect(suggestedPrice(90_000_000, 100, 'rupee')).toBeNull();
  });
  it('the box takes 35, 37.5 and "40%"; not text, not more than 1000', () => {
    expect(parseMarkup('35')).toBe(35);
    expect(parseMarkup('37.5')).toBe(37.5);
    expect(parseMarkup(' 40% ')).toBe(40);
    expect(parseMarkup('forty')).toBeNull();
    expect(parseMarkup('1200')).toBeNull();
    expect(parseMarkup('')).toBeNull();
  });
});

describe('the cost the API saves', () => {
  it('a share ending in .49995 rounds as the API rounds: 1 paisa at ₹199.99 + ₹99.99 transport → 2 paise', () => {
    const [a] = pieceCosts([{ qty: 1, priceMinor: 1 }, { qty: 1, priceMinor: 19_999 }], { gstMinor: null, transportMinor: 9_999, gstInCost: false });
    expect(a!.costMinor).toBe(2);
  });
});

describe('the Check list: one row a product', () => {
  it('a product with sizes says no single sell price and offers no Use — even when the in-stock sizes all read ₹300', () => {
    // XL (own price ₹500) has none in stock, so the list's size prices read ₹300 to ₹300: still a product with sizes.
    const kurta = { id: 'q', name: 'Pathani kurta', priceMinor: '30000', variantCount: 3, sizePriceMinMinor: '30000', sizePriceMaxMinor: '30000' } as unknown as Product;
    const [row] = costRows([{ productId: 'q', variantId: 'xl', qty: 10, priceMinor: 40_000 }], [kurta], { gstMinor: null, transportMinor: 6_000, gstInCost: false }, new Map());
    expect(row).toMatchObject({ hasSizes: true, sellsAtMinor: null, belowCost: false, marginPct: null });
  });

  const product = (id: string, name: string, price: number) => ({ id, name, priceMinor: String(price) }) as unknown as Product;
  it('sizes of one product add up and the dearest size is its cost; a sell price under the cost is flagged', () => {
    const rows = costRows(
      [
        { productId: 'k', variantId: 'm', qty: 6, priceMinor: 55_000 },
        { productId: 'k', variantId: 'xl', qty: 4, priceMinor: 60_000 },
        { productId: 's', variantId: null, qty: 2, priceMinor: 200_000 },
      ],
      [product('k', 'Chikankari kurti', 84_900), product('s', 'Silk stole', 199_900)],
      { gstMinor: null, transportMinor: 30_000, gstInCost: true },
      new Map(),
    );
    // The kurti has sizes: no single sell price to set (see below); the stole has none and sells under its cost.
    expect(rows.map((r) => [r.name, r.pieces, r.cost.costMinor, r.hasSizes, r.marginPct, r.belowCost])).toEqual([
      ['Chikankari kurti', 10, 61_856, true, null, false],
      ['Silk stole', 2, 206_186, false, -3, true],
    ]);
  });
});

// Owner, 2026-12-27 — "Use for all" warns when a new price is below what the product sells for now.
describe('priceCuts', () => {
  const rows = [
    { productId: 'tube', sellsAtMinor: 115_000 },
    { productId: 'ball', sellsAtMinor: 79_900 },
    { productId: 'kurta', sellsAtMinor: null },
  ];
  it('names each product whose new price is lower, and by how much', () => {
    const cuts = priceCuts(rows, new Map([['tube', 60_900], ['ball', 94_700]]));
    expect([...cuts]).toEqual([['tube', 54_100]]);
  });
  it('the same price, a higher one, no new price or no sell price (sizes) is never a cut (negative)', () => {
    expect(priceCuts(rows, new Map([['tube', 115_000], ['kurta', 1]])).size).toBe(0);
    expect(priceCuts(rows, new Map()).size).toBe(0);
  });
  it('one paisa lower is a cut (boundary)', () => {
    expect(priceCuts(rows, new Map([['ball', 79_899]])).get('ball')).toBe(1);
  });
});
