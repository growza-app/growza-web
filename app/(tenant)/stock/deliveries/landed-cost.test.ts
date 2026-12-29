import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Product } from '../../lib/api-types';
import { costRows, coversCost, gstInCostDefault, offeredPrice, offeredPrices, parseMarkup, pieceCosts, pricesToSave, pricesToUse, suggestedPrice, priceCuts, pricesForAll } from './landed-cost';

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
  // Bug, 2026-12-29 — "ending in 9" said ₹839 here: ₹1 under the ₹840 the owner asked for. It is the next one up, ₹849.
  it('₹600 + 40% = ₹840; ending in 9 → ₹849; ending in 49 → ₹849', () => {
    expect(suggestedPrice(60_000, 40, 'rupee')).toBe(84_000);
    expect(suggestedPrice(60_000, 40, 'end9')).toBe(84_900);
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

/**
 * Bug, 2026-12-29 — a piece cost ₹45 + ₹8.32 GST = ₹53.32; "Add to cost 40%" with "End in 49 or 99" said "Sells at ₹49":
 * below the cost, and "Use for all" + Save set a ₹120 product to ₹49. The rounding went to the NEAREST matching price. A
 * suggestion is the NEXT matching price at or above cost + the markup, so it is never below the cost.
 */
describe('a suggested price is never below cost + the markup', () => {
  const all = (costMinor: number, pct: number) => (['rupee', 'end9', 'end49'] as const).map((r) => suggestedPrice(costMinor, pct, r));

  it('the case seen: ₹45 + ₹8.32 GST = ₹53.32, + 40% = ₹74.65 → ₹75, ₹79, ₹99', () => {
    const [piece] = pieceCosts([{ qty: 25, priceMinor: 4_500 }], { gstMinor: 20_800, transportMinor: null, gstInCost: true });
    expect(piece).toMatchObject({ gstMinor: 832, costMinor: 5_332 });
    expect(all(piece!.costMinor, 40)).toEqual([7_500, 7_900, 9_900]);
  });
  it('a target under ₹49: ₹20 + 40% = ₹28 → ₹28, ₹29, ₹49', () => {
    expect(all(2_000, 40)).toEqual([2_800, 2_900, 4_900]);
  });
  it('a target under ₹9: ₹5 + 40% = ₹7 → ₹7, ₹9, ₹49; ₹0.50 + 0% → ₹1, ₹9, ₹49', () => {
    expect(all(500, 40)).toEqual([700, 900, 4_900]);
    expect(all(50, 0)).toEqual([100, 900, 4_900]);
  });
  it('an exact hit stays: ₹35 + 40% = ₹49.00; ₹90 + 10% = ₹99.00', () => {
    expect(all(3_500, 40)).toEqual([4_900, 4_900, 4_900]);
    expect(all(9_000, 10)).toEqual([9_900, 9_900, 9_900]);
  });
  it('one paisa over a hit goes to the next one: ₹49.01 → ₹50, ₹59, ₹99; ₹99.01 → ₹100, ₹109, ₹149', () => {
    expect(all(4_901, 0)).toEqual([5_000, 5_900, 9_900]);
    expect(all(9_901, 0)).toEqual([10_000, 10_900, 14_900]);
  });
  it('0%: still at or above the cost — ₹53.32 → ₹54, ₹59, ₹99; a cost of ₹49.00 stays ₹49', () => {
    expect(all(5_332, 0)).toEqual([5_400, 5_900, 9_900]);
    expect(all(4_900, 0)).toEqual([4_900, 4_900, 4_900]);
  });
  it('large amounts: ₹600 + 40% = ₹840 → ₹840, ₹849, ₹849; ₹1,234.56 + 37.5% = ₹1,697.52 → ₹1,698, ₹1,699, ₹1,699', () => {
    expect(all(60_000, 40)).toEqual([84_000, 84_900, 84_900]);
    expect(all(123_456, 37.5)).toEqual([169_800, 169_900, 169_900]);
  });
  it('worked in whole numbers: ₹590 + 10% is ₹649.00 exactly (590 × 1.1 is a hair over in a computer) and stays ₹649', () => {
    expect(59_000 * (1 + 10 / 100)).toBeGreaterThan(64_900);
    expect(all(59_000, 10)).toEqual([64_900, 64_900, 64_900]);
  });
  it('every cost and markup: at or above the target, on a matching price, and the NEXT one — not one further up', () => {
    const step = { rupee: 100, end9: 1_000, end49: 5_000 } as const;
    for (let cost = 1; cost <= 30_000; cost += 97) {
      for (const pct of [0, 0.01, 12.5, 40, 100, 999.99]) {
        // cost × (1 + pct%) in paise × 10,000, in whole numbers.
        const target = cost * (10_000 + Math.round(pct * 100));
        for (const r of ['rupee', 'end9', 'end49'] as const) {
          const p = suggestedPrice(cost, pct, r)!;
          const at = `${cost} + ${pct}% ${r} → ${p}`;
          expect(p * 10_000 >= target, at).toBe(true);
          expect(p >= cost, at).toBe(true);
          expect((p - step[r]) * 10_000 < target, at).toBe(true);
          expect(p % 100, at).toBe(0);
          if (r === 'end9') expect((p / 100) % 10, at).toBe(9);
          if (r === 'end49') expect((p / 100) % 50, at).toBe(49);
        }
      }
    }
  });
  it('the top of the range: ₹9,99,999.50 goes up to ₹10,00,000, the most a price may be; the next ending is over it', () => {
    expect(suggestedPrice(99_999_950, 0, 'rupee')).toBe(100_000_000);
    expect(suggestedPrice(99_999_950, 0, 'end9')).toBeNull();
  });
});

// The second guard on "Use": a price BELOW the piece cost is not offered. A price equal to the cost is not a loss: offered.
describe('a suggestion below the piece cost is not offered', () => {
  it('below the cost: no; equal to the cost (0% on a ₹49.00 cost) and one paisa above: yes', () => {
    expect(coversCost(4_900, 5_332)).toBe(false);
    expect(coversCost(4_899, 4_900)).toBe(false);
    expect(coversCost(suggestedPrice(4_900, 0, 'end49')!, 4_900)).toBe(true);
    expect(coversCost(4_901, 4_900)).toBe(true);
  });
  it('the case seen is offered at ₹99, and 0% on ₹53.32 at ₹54', () => {
    expect(coversCost(suggestedPrice(5_332, 40, 'end49')!, 5_332)).toBe(true);
    expect(coversCost(suggestedPrice(5_332, 0, 'rupee')!, 5_332)).toBe(true);
  });
});

// A choice made before the bill changed: "Use ₹75", then the bill price, GST tick, transport or quantity moves the piece cost.
describe('a chosen price the piece cost has gone above is dropped', () => {
  const row = (productId: string, costMinor: number) => ({ productId, cost: { costMinor } });
  it('chosen ₹75, the cost goes to ₹90: dropped — the old price is kept and nothing below cost is sent', () => {
    expect([...pricesToUse([row('tube', 9_000)], new Map([['tube', 7_500]]))]).toEqual([]);
  });
  it('chosen ₹99, the cost goes to ₹90: kept', () => {
    expect([...pricesToUse([row('tube', 9_000)], new Map([['tube', 9_900]]))]).toEqual([['tube', 9_900]]);
  });
  it('a price equal to the cost is kept; one paisa under it is dropped (boundary)', () => {
    expect([...pricesToUse([row('tube', 9_000)], new Map([['tube', 9_000]]))]).toEqual([['tube', 9_000]]);
    expect([...pricesToUse([row('tube', 9_001)], new Map([['tube', 9_000]]))]).toEqual([]);
  });
  it('only that row is dropped; a choice for a product not on the bill now is left as it was (Save sends only what is on the bill)', () => {
    const kept = pricesToUse([row('tube', 9_000), row('ball', 5_332)], new Map([['tube', 7_500], ['ball', 7_500], ['gone', 100]]));
    expect([...kept]).toEqual([['ball', 7_500], ['gone', 100]]);
  });
  it('from the bill: ₹45 + ₹8.32 GST, "Use ₹75"; then the bill says ₹80 a piece → ₹88.32, and ₹75 is dropped', () => {
    const bill = { gstMinor: 20_800, transportMinor: null, gstInCost: true };
    const tube = { id: 'tube', name: 'Tube', priceMinor: '12000' } as unknown as Product;
    const chosen = new Map([['tube', suggestedPrice(5_332, 40, 'rupee')!]]);
    const before = costRows([{ productId: 'tube', variantId: null, qty: 25, priceMinor: 4_500 }], [tube], bill, new Map());
    expect(pricesToUse(before, chosen).get('tube')).toBe(7_500);
    const after = costRows([{ productId: 'tube', variantId: null, qty: 25, priceMinor: 8_000 }], [tube], bill, new Map());
    expect(after[0]!.cost.costMinor).toBe(8_832);
    expect(pricesToUse(after, chosen).has('tube')).toBe(false);
    // And nothing is left to warn about: a dropped choice is not a "less than now" cut.
    expect(priceCuts(after, pricesToUse(after, chosen)).size).toBe(0);
  });
});

/**
 * Code review, 2026-12-29 — the rules the sheet runs, as pure functions: what Save sends, what a row offers, what "Use for
 * all" takes. The sheet only calls them (pinned at the end), so a rule cannot be lost in the JSX without a test going red.
 */
describe('what Save sends, what a row offers, what "Use for all" takes', () => {
  const tube = { id: 'tube', name: 'Tube', priceMinor: '12000' } as unknown as Product;
  const ball = { id: 'ball', name: 'Ball', priceMinor: '79900' } as unknown as Product;
  const kurta = { id: 'kurta', name: 'Kurta', priceMinor: '30000', variantCount: 3 } as unknown as Product;
  const gift = { id: 'gift', name: 'Free keyring', priceMinor: '2000' } as unknown as Product;
  const bill = { gstMinor: 20_800, transportMinor: null, gstInCost: true };
  const tubes = (qty: number, priceMinor = 4_500) => costRows([{ productId: 'tube', variantId: null, qty, priceMinor }], [tube], bill, new Map());

  // The review's steps: 25 pieces at ₹45, ₹208 GST in cost → ₹53.32; "Use ₹75"; then the count is typed again: "2", then "20".
  it('a cost that is high for one keystroke does not lose the choice: 25 → ₹53.32, "2" → ₹149, "20" → ₹55.40', () => {
    const chosen = new Map([['tube', 7_500]]);
    expect(tubes(25)[0]!.cost.costMinor).toBe(5_332);
    expect(pricesToSave(tubes(25), chosen)).toEqual([{ productId: 'tube', priceMinor: 7_500 }]);
    // Half typed: the whole GST sits on 2 pieces. Not kept, not sent — and the choice itself is not touched.
    expect(tubes(2)[0]!.cost.costMinor).toBe(14_900);
    expect(pricesToUse(tubes(2), chosen).has('tube')).toBe(false);
    expect(pricesToSave(tubes(2), chosen)).toEqual([]);
    expect([...chosen]).toEqual([['tube', 7_500]]);
    // Typed in full: ₹75 covers ₹55.40 again, so it is kept and sent, with no second tap.
    expect(tubes(20)[0]!.cost.costMinor).toBe(5_540);
    expect(pricesToUse(tubes(20), chosen).get('tube')).toBe(7_500);
    expect(pricesToSave(tubes(20), chosen)).toEqual([{ productId: 'tube', priceMinor: 7_500 }]);
  });

  it('Save sends only a price for a product on the bill, without sizes, that is not below its piece cost', () => {
    const rows = costRows(
      [
        { productId: 'tube', variantId: null, qty: 10, priceMinor: 9_000 },
        { productId: 'ball', variantId: null, qty: 10, priceMinor: 50_000 },
        { productId: 'kurta', variantId: 'xl', qty: 10, priceMinor: 20_000 },
      ],
      [tube, ball, kurta],
      { gstMinor: null, transportMinor: null, gstInCost: false },
      new Map(),
    );
    const chosen = new Map([['tube', 7_500], ['ball', 69_900], ['kurta', 29_900], ['gone', 100]]);
    // The tube's ₹75 is below its ₹90; the kurta has sizes; "gone" is not on the bill.
    expect(pricesToSave(rows, chosen)).toEqual([{ productId: 'ball', priceMinor: 69_900 }]);
    // A price equal to the cost is sent: it is not a loss.
    expect(pricesToSave(rows, new Map([['tube', 9_000]]))).toEqual([{ productId: 'tube', priceMinor: 9_000 }]);
    expect(pricesToSave(rows, new Map())).toEqual([]);
  });

  const mixed = costRows(
    [
      { productId: 'tube', variantId: null, qty: 10, priceMinor: 5_332 },
      { productId: 'ball', variantId: null, qty: 10, priceMinor: 57_071 },
      { productId: 'kurta', variantId: 'xl', qty: 10, priceMinor: 20_000 },
      { productId: 'gift', variantId: null, qty: 5, priceMinor: 0 },
    ],
    [tube, ball, kurta, gift],
    { gstMinor: null, transportMinor: null, gstInCost: false },
    new Map(),
  );

  it('a row offers its suggestion; none for sizes, a free piece, or no markup', () => {
    expect(mixed.map((r) => offeredPrice(r, 40, 'end49'))).toEqual([9_900, 79_900, null, null]);
    expect(mixed.map((r) => offeredPrice(r, null, 'end49'))).toEqual([null, null, null, null]);
  });
  it('the free product is not counted (it was: a bill with one priced and one free product showed "Use for all")', () => {
    const two = costRows(
      [
        { productId: 'tube', variantId: null, qty: 10, priceMinor: 5_332 },
        { productId: 'gift', variantId: null, qty: 5, priceMinor: 0 },
      ],
      [tube, gift],
      { gstMinor: null, transportMinor: null, gstInCost: false },
      new Map(),
    );
    expect([...offeredPrices(two, 40, 'rupee')]).toEqual([['tube', 7_500]]);
    expect([...offeredPrices(mixed, 40, 'end49')]).toEqual([['tube', 9_900], ['ball', 79_900]]);
  });
  it('"Use for all" takes every offer that changes the price: the ball already sells at ₹799, so it is left out', () => {
    expect([...pricesForAll(mixed, 40, 'end49')]).toEqual([['tube', 9_900]]);
    // + 50%: ₹53.32 → ₹80, ₹570.71 → ₹857. Both change the price, so both are taken; the kurta (sizes) and the free keyring never.
    expect([...pricesForAll(mixed, 50, 'rupee')]).toEqual([['tube', 8_000], ['ball', 85_700]]);
    expect(pricesForAll(mixed, null, 'rupee').size).toBe(0);
  });
  it('nothing "Use for all" takes is below its piece cost, on any markup or rounding', () => {
    for (const pct of [0, 12.5, 40, 250]) {
      for (const r of ['rupee', 'end9', 'end49'] as const) {
        for (const [id, p] of pricesForAll(mixed, pct, r)) expect(p >= mixed.find((x) => x.productId === id)!.cost.costMinor, `${id} ${pct}% ${r}`).toBe(true);
      }
    }
  });

  it('the sheet calls them: Save, the rows, the count and "Use for all" — and never changes a choice because the cost moved', () => {
    const sheet = readFileSync(join(__dirname, 'DeliverySheet.tsx'), 'utf8');
    expect(sheet).toContain('pricesToSave(costList, newPrices)');
    expect(sheet).toContain('pricesToUse(costList, newPrices)');
    expect(sheet).toContain('offeredPrice(r, markupPct, rounding)');
    expect(sheet).toContain('offeredPrices(costList, markupPct, rounding).size > 1');
    expect(sheet).toContain('setNewPrices(() => pricesForAll(costList, markupPct, rounding))');
    // Save reads nothing else: no price straight from the chosen ones.
    expect(sheet).not.toMatch(/newPrices\.get\(r\.productId\);\s+if \(priceMinor === undefined/);
    // The chosen prices change on a tap only (Use, Use for all, Keep the old price) — never in an effect.
    const writes = [...sheet.matchAll(/setNewPrices\(/g)].map((m) => sheet.slice(m.index! - 140, m.index!));
    expect(writes.length).toBeGreaterThan(2);
    for (const before of writes) expect(before).toMatch(/onClick=\{\(\) =>\s*$/);
    // A choice that is not kept now is said on its row, in both languages.
    expect(sheet).toContain("t('choiceBelowCost'");
    // It can come back into use, so the words say "while", and the way out of it is on the same row (code review, 2026-12-29).
    expect(sheet).toMatch(/t\('choiceBelowCost'[\s\S]{0,260}\{use\}\s*\{keep\}/);
    expect(readFileSync(join(__dirname, '../../../../messages/en.json'), 'utf8')).toContain('It will not be used while the cost is above it.');
    for (const lang of ['en', 'hi']) {
      const words = JSON.parse(readFileSync(join(__dirname, '../../../../messages', `${lang}.json`), 'utf8'));
      const found = JSON.stringify(words).match(/"choiceBelowCost":"[^"]*\{price\}[^"]*\{cost\}[^"]*"/);
      expect(found, lang).not.toBeNull();
    }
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
