import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Size } from '../lib/api-types';
import { asTyped, FOLLOW, ownPrices, priceRows, readRupees, shownText, sizeChanges } from './size-prices';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const sheet = read('ProductSheet.tsx');
const grid = read('[id]/sizes/SizesGrid.tsx');
const en = JSON.parse(read('../../../messages/en.json'));
const hi = JSON.parse(read('../../../messages/hi.json'));

let n = 0;
const size = (option1: string, over: Partial<Size> = {}): Size => ({
  id: `v${++n}`,
  productId: 'p1',
  option1,
  option2: null,
  priceMinor: null,
  costMinor: null,
  sku: null,
  barcode: null,
  active: true,
  stock: 3,
  ...over,
});

describe('price by size: the lines (owner, 26 Dec 2026)', () => {
  it('one line a size, all its colours together, when they share a price and a cost', () => {
    const rows = priceRows([size('9', { option2: 'Black' }), size('9', { option2: 'White' }), size('10', { priceMinor: '279900' })]);
    expect(rows.map((r) => [r.label, r.variantIds.length, r.priceMinor])).toEqual([
      ['9', 2, null],
      ['10', 1, 279900],
    ]);
  });

  it('colours of one size at different prices each keep their own line, so a save never flattens them', () => {
    const rows = priceRows([size('11', { option2: 'Black', priceMinor: '279900' }), size('11', { option2: 'White' })]);
    expect(rows.map((r) => r.label)).toEqual(['11 / Black', '11 / White']);
  });

  it('a size off sale is not offered', () => {
    expect(priceRows([size('8', { active: false }), size('9')]).map((r) => r.label)).toEqual(['9']);
  });

  it('every box is filled in: what was typed, else the size’s own price, else the Sell price', () => {
    const [own, plain] = priceRows([size('12', { priceMinor: '279900' }), size('9')]);
    expect(shownText(own!, 'price', {}, '2499')).toBe('2799');
    expect(shownText(plain!, 'price', {}, '2499')).toBe('2499');
    expect(shownText(plain!, 'price', { [plain!.key]: '26' }, '2499')).toBe('26');
  });

  it('a price is rupees from 0 with at most two decimals; anything else is refused', () => {
    expect(readRupees('2799')).toBe(279900);
    expect(readRupees(' 2799.5 ')).toBe(279950);
    for (const bad of ['', 'abc', '-1', '1.234', '1,999', '2000000']) expect(readRupees(bad), bad).toBeNull();
  });
});

describe('price by size: what Save sends', () => {
  const base = 249900;

  it('a box changed to its own price sends that price for every colour of the size', () => {
    const rows = priceRows([size('12', { option2: 'Black' }), size('12', { option2: 'White' })]);
    const { changes, bad } = sizeChanges(rows, { [rows[0]!.key]: '2799' }, {}, base, null);
    expect(bad).toBe(false);
    expect(changes.map((c) => c.priceMinor)).toEqual([279900, 279900]);
  });

  it('a box at the Sell price saves "follow the product" (null), so a later Sell price carries it', () => {
    const rows = priceRows([size('12', { priceMinor: '279900' })]);
    expect(sizeChanges(rows, { [rows[0]!.key]: '2499' }, {}, base, null).changes).toEqual([{ variantId: rows[0]!.variantIds[0], priceMinor: null }]);
  });

  it('nothing is sent for a box left as it was, or typed back to its saved figure', () => {
    const rows = priceRows([size('12', { priceMinor: '279900' }), size('9')]);
    expect(sizeChanges(rows, {}, {}, base, null).changes).toEqual([]);
    expect(sizeChanges(rows, { [rows[0]!.key]: '2799', [rows[1]!.key]: '2499' }, {}, base, null).changes).toEqual([]);
  });

  it('a bad box holds Save back and sends nothing for it', () => {
    const rows = priceRows([size('12')]);
    expect(sizeChanges(rows, { [rows[0]!.key]: '27OO' }, {}, base, null)).toEqual({ changes: [], bad: true });
  });

  it('a corrected bought-for goes with the price in one request a size', () => {
    const rows = priceRows([size('12', { costMinor: '175000' })]);
    const { changes } = sizeChanges(rows, { [rows[0]!.key]: '2799' }, { [rows[0]!.key]: '1800' }, base, 180000);
    // 1800 is the product's cost: the size follows it again.
    expect(changes).toEqual([{ variantId: rows[0]!.variantIds[0], priceMinor: 279900, costMinor: null }]);
  });

  it('the closed line names the sizes that sell for more, grouped by price', () => {
    const rows = priceRows([size('11', { priceMinor: '279900' }), size('12', { priceMinor: '279900' }), size('13', { priceMinor: '299900' }), size('9')]);
    expect(ownPrices(rows)).toEqual([
      { labels: ['11', '12'], priceMinor: 279900 },
      { labels: ['13'], priceMinor: 299900 },
    ]);
  });
});

describe('price by size: the screens', () => {
  it('Set up sizes has no price or cost column for a shop; a kitchen’s portions keep their price column', () => {
    expect(grid).toContain("{!counted ? (\n                    <th scope=\"col\" className=\"szg-price-col szg-money-col\">");
    expect(grid).not.toContain("t('costPlaceholder')");
    expect(grid).toContain("t('pricePlaceholderDish')");
  });

  it('the product sheet offers it under Sell price, saves changed sizes after the product, and keeps the sheet open on a failure', () => {
    expect(sheet).toContain('{sizePricesBlock}');
    expect(sheet).toContain('await api.updateSize(saved.id, variantId, change);');
    expect(sheet).toMatch(/setError\(err instanceof ApiError && err\.status < 500 \? err\.message : t\('sizePricesFailed'\)\);/);
    expect(sheet).toContain('sizeEdit.changes.length > 0\n    : true;');
  });

  it('a new Sell price says which sizes keep their own, with one tap to bring them along', () => {
    expect(sheet).toContain("t('keepOwn', {");
    expect(sheet).toContain("t('keepOwnUse', {");
  });

  it('the cost note opens bought-for correction on the sheet, not a page that no longer has the boxes', () => {
    const note = sheet.slice(sheet.indexOf("ts('ownCostNote'"), sheet.indexOf("ts('ownCostOpen')"));
    expect(note).toContain('setCostFix(true);');
    expect(note).not.toContain('/sizes');
  });

  it('every new word is there in English and Hindi, with the same placeholders', () => {
    for (const k of ['sizePricesOpen', 'sizePricesTitle', 'sizePricesHint', 'sizePriceOf', 'sizeCostOf', 'sizeCostShown', 'costFix', 'sizePricesAllSame', 'sizePricesDone', 'ownPricesLine', 'sizePricesChange', 'keepOwn', 'keepOwnUse', 'sizePriceBad', 'sizePricesFailed']) {
      const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(typeof en.products.form[k], k).toBe('string');
      expect(holes(hi.products.form[k]), k).toEqual(holes(en.products.form[k]));
    }
  });
});

describe('price by size: code review fixes, 26 Dec 2026', () => {
  it('"Same price for all" follows the Sell price at Save, even one corrected after the tap', () => {
    const rows = priceRows([size('12', { priceMinor: '279900' }), size('9')]);
    const typed = Object.fromEntries(rows.map((r) => [r.key, FOLLOW]));
    // The tap was at ₹2,499; the Sell price became ₹2,599 before Save: size 12 follows, size 9 stays following.
    expect(sizeChanges(rows, typed, {}, 259900, null).changes).toEqual([{ variantId: rows[0]!.variantIds[0], priceMinor: null }]);
    expect(shownText(rows[0]!, 'price', typed, '2599')).toBe('2599');
  });

  it('an emptied box follows the product: a blank bought-for clears a size’s own cost', () => {
    const rows = priceRows([size('12', { costMinor: '175000' })]);
    expect(sizeChanges(rows, {}, { [rows[0]!.key]: '  ' }, 249900, null)).toEqual({ changes: [{ variantId: rows[0]!.variantIds[0], costMinor: null }], bad: false });
  });

  it('the closed line shows what Save would leave, not only what is saved', () => {
    const rows = priceRows([size('11', { priceMinor: '279900' }), size('12')]);
    expect(ownPrices(asTyped(rows, { [rows[0]!.key]: FOLLOW, [rows[1]!.key]: '2999' }, 249900))).toEqual([{ labels: ['12'], priceMinor: 299900 }]);
  });

  it('a failed size save keeps what was typed, and a failed re-read puts the saved figures in place', () => {
    const fail = sheet.slice(sheet.indexOf('const done: SizeChange[] = [];'), sheet.indexOf("if (!(await reloadSizes(saved.id))) applySaved(done);\n        setTypedPrice({});"));
    expect(fail).toContain("t('sizePricesFailed')");
    expect(fail).not.toContain('setTypedPrice({})');
    expect(sheet).toContain('if (!(await reloadSizes(saved.id))) applySaved(done);');
  });

  it('each box says its own error, and the one-tap links are 44px', () => {
    expect(sheet).toContain("aria-describedby={priceBad ? `${errBase}-p` : undefined}");
    expect(sheet).toContain("aria-describedby={costBad ? `${errBase}-c` : undefined}");
    expect(sheet.match(/className="link-btn prd-size-prices-link"/g)?.length).toBe(4);
  });
});
