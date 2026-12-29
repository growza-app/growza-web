import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { Product, Size, StockMovement } from '../lib/api-types';
import { StockHistoryList } from './StockHistory';
import { addBody, clampRemove, countBody, readCount, removeBody, shownCount, SIZE_REMOVE_KINDS, sizesOnSale, splitAnswer, undoBody, withSize } from './size-stock';
import { badNewCount, countKey, countOf, countRows, inSizeOrder, newSizeGrid, NEW_SIZE_SETS, readNewCount, sizeChoicesFor, sizeKindFor } from './new-sizes';
import { rememberSheet, takeSheet } from './shelf-fresh';
import { shelfWorthMinor } from './ProductsList';
import { SIZE_PRESET_GROUPS } from './[id]/sizes/grid-model';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const sheet = read('ProductSheet.tsx');
const rows = read('SizeStockRows.tsx');
const list = read('ProductsList.tsx');
const grid = read('[id]/sizes/SizesGrid.tsx');
const page = read('[id]/sizes/page.tsx');
const css = read('../styles/99-size-stock.css');
const globals = read('../globals.css');
const en = JSON.parse(read('../../../messages/en.json'));
const hi = JSON.parse(read('../../../messages/hi.json'));

const size = (over: Partial<Size> = {}): Size => ({
  id: 'v1',
  productId: 'p1',
  option1: '9',
  option2: null,
  priceMinor: null,
  sku: null,
  barcode: null,
  active: true,
  stock: 5,
  ...over,
});

describe('the count of each size, changed on the Stock tab (owner, 26 Dec 2026)', () => {
  it('stock that came in is one "received" line, however many taps made it', () => {
    expect(addBody('v1', 3, 'k1')).toEqual({ kind: 'received', qty: 3, variantId: 'v1', idempotencyKey: 'k1' });
    expect(addBody('v1', 2, 'k2', [{ qty: 2, expiresOn: '2027-03-01' }])).toMatchObject({ kind: 'received', batches: [{ qty: 2, expiresOn: '2027-03-01' }] });
  });

  it('stock that went down carries its reason; only "Count was wrong" is sent as a minus', () => {
    expect(SIZE_REMOVE_KINDS).toEqual(['damaged', 'used', 'adjusted']);
    expect(removeBody('v1', 'damaged', 2, 'k')).toEqual({ kind: 'damaged', qty: 2, variantId: 'v1', idempotencyKey: 'k' });
    expect(removeBody('v1', 'used', 1, 'k')).toEqual({ kind: 'used', qty: 1, variantId: 'v1', idempotencyKey: 'k' });
    expect(removeBody('v1', 'adjusted', 3, 'k')).toEqual({ kind: 'adjusted', qty: -3, variantId: 'v1', idempotencyKey: 'k' });
  });

  it('a recount sends the count itself, so a sale since the sheet opened is not undone', () => {
    expect(countBody('v1', 7, 'k')).toEqual({ kind: 'adjusted', count: 7, variantId: 'v1', idempotencyKey: 'k' });
  });

  it('Undo puts back exactly what moved, both ways, with a note', () => {
    expect(undoBody('v1', 2, 'Undo', 'k')).toEqual({ kind: 'adjusted', qty: -2, note: 'Undo', variantId: 'v1', idempotencyKey: 'k' });
    expect(undoBody('v1', -1, 'Undo', 'k')).toMatchObject({ qty: 1 });
  });

  it('a take-off names at least 1 and never more than the size holds', () => {
    expect(clampRemove(0, 5)).toBe(1);
    expect(clampRemove(9, 5)).toBe(5);
    expect(clampRemove(2.7, 5)).toBe(2);
    expect(clampRemove(3, -2)).toBe(1);
  });

  it('a typed recount is a whole number from 0; anything else is refused', () => {
    expect(readCount(' 12 ')).toBe(12);
    expect(readCount('0')).toBe(0);
    for (const bad of ['', ' ', '2.5', '-1', 'ten', '1e3', '2000000']) expect(readCount(bad)).toBeNull();
  });

  it('the rows show the sizes on sale, with taps not sent yet added on', () => {
    expect(sizesOnSale([size(), size({ id: 'v2', active: false })]).map((s) => s.id)).toEqual(['v1']);
    expect(shownCount(size(), undefined)).toBe(5);
    expect(shownCount(size(), 2)).toBe(7);
  });

  it('the answer splits into the product (for the list) and the size (for the row)', () => {
    const answer = { id: 'p1', name: 'Badminton Shoes', stock: 41, variant: size({ stock: 7 }) } as unknown as Product & { variant: Size };
    const { product, variant } = splitAnswer(answer);
    expect(product).not.toHaveProperty('variant');
    expect(product.stock).toBe(41);
    expect(variant?.stock).toBe(7);
    expect(withSize([size(), size({ id: 'v2', stock: 1 })], size({ stock: 7 })).map((s) => s.stock)).toEqual([7, 1]);
  });

  it('the Stock tab of a product with sizes draws the rows, not a sentence and a link', () => {
    const block = sheet.slice(sheet.indexOf("counted && part === 'stock' && product && sizeCount > 0"), sheet.indexOf("counted && part === 'stock' && product ? ("));
    expect(block).toContain('<SizeStockRows product={product} onChanged={onSaved} reread={batchesChanged + reread} />');
    expect(block).not.toContain("ts('stockOnSizes')");
    // The link to set sizes up stays, and remembers the sheet so Back opens it again.
    expect(block).toContain('onClick={() => rememberSheet(product.id)}');
  });

  it('every change goes through the per-size movement, with a request id, and a read-only viewer gets no buttons', () => {
    expect(rows).toContain('api.moveStock(product.id, body)');
    expect(rows.match(/newRequestKey\(\)/g)?.length).toBeGreaterThanOrEqual(5);
    expect(rows).toContain('const writable = useWritable();');
    expect(rows).toContain('{writable ? (');
    // A product kept by date asks the date before stock comes in (the API refuses a receive without one, Jira GRW-783).
    expect(rows).toContain("if (product.hasExpiry) {\n      setPanel({ id: s.id, mode: 'dated'");
    // A refusal shows the counts as they are now.
    expect(rows).toContain('void load();');
  });

  it('the buttons are 44px, the status line stays on screen, and the sheet is loaded', () => {
    expect(css).toMatch(/\.pss-btn \{[^}]*width: 2\.75rem;[^}]*height: 2\.75rem;/);
    expect(css).toMatch(/\.pss-toast \{[^}]*position: sticky;/);
    expect(globals).toContain("@import './styles/99-size-stock.css';");
  });
});

describe('Back from the Sizes page opens the product again (owner, 26 Dec 2026)', () => {
  it('the note is taken once, and dropped after ten minutes', () => {
    rememberSheet('p1', 1_000);
    expect(takeSheet(2_000)).toBe('p1');
    expect(takeSheet(3_000)).toBeNull();
    rememberSheet('p2', 0);
    expect(takeSheet(10 * 60 * 1000 + 1)).toBeNull();
  });

  it('the list opens that product on its Stock tab when it comes back', () => {
    expect(list).toContain('const back = takeSheet();');
    expect(list).toContain("if (from) openDish(from, 'stock');");
    // Also on the first list of a page load: a Sizes page opened by its address, then "Open its stock" (QA, 29 Dec 2026).
    expect(list.indexOf('const back = takeSheet();')).toBeLessThan(list.indexOf('if (firstShelfOfLoad()) return;'));
    expect(sheet).toContain("initialPart === 'stock' && counted && product ? 'stock'");
  });
});

describe('counts typed on Add a product (owner, 26 Dec 2026)', () => {
  it('each size × colour gets the count typed for it; a blank or bad box is 0', () => {
    const counts = { [countKey('6', 'Black')]: '10', [countKey('8', 'White')]: ' 2 ', [countKey('7', 'Black')]: 'x' };
    const g = newSizeGrid(['6', '7', '8'], ['Black', 'White'], counts)!;
    const stock = Object.fromEntries(g.cells.map((c) => [`${c.option1}/${c.option2}`, c.stock]));
    expect(stock).toMatchObject({ '6/Black': 10, '8/White': 2, '7/Black': 0, '6/White': 0 });
    expect(countOf(counts, ' 6', 'black')).toBe(10);
  });

  it('number sizes go smallest first; letters keep the order picked', () => {
    expect(inSizeOrder(['6', '4', '12', '5'])).toEqual(['4', '5', '6', '12']);
    expect(inSizeOrder(['M', 'S', 'L'])).toEqual(['M', 'S', 'L']);
    expect(newSizeGrid(['10', '9'], [])!.axes[0]!.values).toEqual(['9', '10']);
    expect(countRows(['8', '6'], ['Black']).map((r) => r.option1)).toEqual(['6', '8']);
  });

  it('the form draws a count row per size, saves them, reads the product again, and opens nothing after', () => {
    expect(sheet).toContain('{newCountGroups.map((g) => (');
    expect(sheet).toContain('const fresh = await api.productsAll(saved.locationId ?? branchId)');
    expect(sheet).not.toContain("t('saveAndCount')");
    expect(sheet).toMatch(/await api\.saveSizeGrid\(saved\.id, grid\)\.catch\(\(\) => api\.saveSizeGrid\(saved\.id, grid\)\);[\s\S]{0,700}\} catch \{\n\s*openSizesAfter = true;/);
  });

  it('QA 2026-12-29: a long size name wraps beside its count, so + stays inside the card at 344px', () => {
    // A `.pss-size` that did not shrink: "Extra long 46 inch" pushed + to the edge of the screen and the form slid sideways.
    expect(css).toMatch(/\.pss-size \{[^}]*flex: 0 1 auto;/);
    // The Stock tab has words between the name and the buttons: they keep their width ("9 left" was 12px beside a long name).
    expect(css).toMatch(/\.pss-count \{[^}]*flex: 1 1 auto;[^}]*min-width: min-content;/);
    expect(css).toMatch(/\.pss-size \{[^}]*overflow-wrap: anywhere;/);
    expect(css).toMatch(/\.prd-new-counts-group \{[^}]*overflow-wrap: anywhere;/);
  });

  it('shoe and ball sizes are a tap away on both screens', () => {
    expect(SIZE_PRESET_GROUPS.find((g) => g.id === 'shoe')?.values).toEqual(['4', '5', '6', '7', '8', '9', '10', '11', '12']);
    expect(SIZE_PRESET_GROUPS.find((g) => g.id === 'ball')?.values).toEqual(['3', '4', '5']);
    expect(NEW_SIZE_SETS.map((g) => g.id)).toEqual(['shoe', 'ball']);
    expect(grid).toContain("t('presetShoe')");
  });
});

describe('the sizes offered follow the category (owner, 26 Dec 2026)', () => {
  it('a shoe category gets shoe sizes, in English or Hindi; a ball category ball sizes; anything else clothes sizes', () => {
    for (const name of ['Shoes', 'Footwear', 'Running shoes', 'Chappal & sandals', 'जूते', 'Spikes']) expect(sizeKindFor(name), name).toBe('shoe');
    for (const name of ['Balls', 'Cricket balls', 'गेंद']) expect(sizeKindFor(name), name).toBe('ball');
    // "Football" is a sport, not a ball: its boots and jerseys come in more than 3, 4, 5.
    for (const name of ['Football', 'Sportswear', 'Cricket', '', null, undefined]) expect(sizeKindFor(name), String(name)).toBe('clothes');
  });

  it('shoes: India / UK 4 to 12 as chips, with whole US and EU sets; balls: 3, 4, 5; clothes: as before', () => {
    const shoe = sizeChoicesFor('shoe');
    expect(shoe.chips).toEqual(['4', '5', '6', '7', '8', '9', '10', '11', '12']);
    expect(shoe.sets.map((g) => g.id)).toEqual(['shoe', 'shoeUs', 'shoeEu']);
    expect(shoe.chips).not.toContain('S');
    expect(sizeChoicesFor('ball').chips).toEqual(['3', '4', '5']);
    expect(sizeChoicesFor('clothes').chips).toContain('XL');
  });

  it('a US or EU size carries its name, and sorts by its number', () => {
    expect(SIZE_PRESET_GROUPS.find((g) => g.id === 'shoeUs')?.values[0]).toBe('US 5');
    expect(SIZE_PRESET_GROUPS.find((g) => g.id === 'shoeEu')?.values.at(-1)).toBe('EU 46');
    expect(inSizeOrder(['US 10', 'US 7', 'US 9'])).toEqual(['US 7', 'US 9', 'US 10']);
    // Two kinds in one list are never sorted into each other.
    expect(inSizeOrder(['US 9', 'EU 40', 'US 7'])).toEqual(['US 9', 'EU 40', 'US 7']);
  });

  it('the form reads the category picked, and the clothes sizes stay one tap away', () => {
    expect(sheet).toContain('const sizeKind = sizeKindFor(categories.find((c) => c.id === categoryId)?.name);');
    expect(sheet).toContain("{t('sizeShowAll')}");
    expect(en.products.sizes.presetShoeUs).toBe('US 5 to 13');
    expect(hi.products.form.sizeShoeHint).toContain('UK');
  });
});

describe('the Set up sizes page (owner, 26 Dec 2026)', () => {
  it('colour chips come with the Colour option, not on the invite card', () => {
    const invite = grid.slice(grid.indexOf('szg-colours-invite'), grid.indexOf('</section>', grid.indexOf('szg-colours-invite')));
    expect(invite).not.toContain('renderColourPresets()');
  });

  it('the default option names read in the reader’s language; a typed name is shown as typed', () => {
    expect(grid).toContain("{t('addValuesLabel', { name: shownName(i) })}");
    expect(grid).toContain('{shownName(0)}');
  });

  it('Marketplace codes leaves the phone header for the foot of the page', () => {
    expect(page).toContain('szg-codes-head');
    expect(page).toContain('szg-codes-foot');
  });
});

describe('the words (owner, 26 Dec 2026)', () => {
  it('every size-stock word is there in English and Hindi, with the same placeholders', () => {
    const keys = Object.keys(en.products.sizeStock);
    expect(Object.keys(hi.products.sizeStock).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(holes(hi.products.sizeStock[k]), k).toEqual(holes(en.products.sizeStock[k]));
    }
  });

  it('the Hindi price box says "same price", and the default names have words of their own', () => {
    expect(hi.products.sizes.pricePlaceholder).toBe('वही दाम');
    expect(hi.products.sizes.axisSize).toBe('साइज़');
    expect(hi.products.sizes.axisColour).toBe('रंग');
  });

  it('the page and its link are "Set up sizes"; a style low on sizes shows its total too', () => {
    expect(en.products.sizes.title).toBe('Set up sizes');
    expect(en.products.sizes.stockOnSizesOpen).toBe('Set up sizes');
    expect(en.products.sizesShort).toContain('{n} left');
    expect(hi.products.sizesShort).toContain('{n} बचे');
    expect(list).toContain("t('sizesShort', { n: p.stock, count: sizesShort(p) })");
  });

  it('the add form no longer promises a count on the next screen', () => {
    expect(en.products.form.sizePickCount).not.toContain('next');
    expect(en.products.form.newCountsTitle).toBe('How many of each?');
  });
});

describe('code review fixes, 26 Dec 2026', () => {
  it('a count box takes Hindi digits, refuses "1O" and "2.5", and blank is 0', () => {
    expect(readNewCount('१०')).toBe(10);
    expect(readNewCount(' 7 ')).toBe(7);
    expect(readNewCount('')).toBe(0);
    for (const bad of ['1O', '2.5', '-1', '2000000']) expect(readNewCount(bad), bad).toBeNull();
    expect(badNewCount({ [countKey('6', null)]: '1O' }, ['6'], [])).not.toBeNull();
    // A bad box for a size taken off again no longer holds Save back.
    expect(badNewCount({ [countKey('6', null)]: '1O' }, ['7'], [])).toBeNull();
    expect(sheet).toContain('&& !barcodeBad && !countsBad && !sizeEdit.bad;');
  });

  it('+ taps not sent yet go when the sheet closes, and stay on the row while they are out', () => {
    expect(rows).toContain('for (const [variantId, n] of Object.entries(pendingRef.current)) {');
    expect(rows).toContain('const waiting = (id: string) => (pending[id] ?? 0) + (flying[id] ?? 0);');
  });

  it('a recount or a take-off waits for the + taps, and each row is busy on its own', () => {
    expect(rows).toContain('disabled={tapsOut || rowBusy}');
    expect(rows).toContain('disabled={n <= 0 || rowBusy || tapsOut}');
    expect(rows).toContain("setBusy((b) => ({ ...b, [s.id]: true }));");
  });

  it('a date the API would refuse is said beside the row before anything is sent', () => {
    expect(rows).toContain('setError({ id: s.id, text: td(read.problem) });');
    expect(rows).toContain('bad={error?.id === s.id}');
  });
});

describe('the usual supplier comes after Price & stock (owner, 26 Dec 2026)', () => {
  it('is drawn after the pricing section and before the codes, not among the basic details', () => {
    const field = sheet.indexOf('<UsualSupplierField');
    expect(sheet.indexOf('<UsualSupplierField', field + 1)).toBe(-1);
    expect(field).toBeGreaterThan(sheet.indexOf("t(counted ? 'secPricing' : 'secPricingUncounted')"));
    expect(field).toBeLessThan(sheet.indexOf("{counted ? t('secCodes') : t('secGst')}"));
  });
});

/** QA, 29 Dec 2026 — Kit Bag, Small ₹1,000 x 1 and Large ₹3,000 x 2, raised "Worth at selling price" by ₹3,000; it is ₹7,000. */
describe('Worth at selling price', () => {
  const bag = { active: true, stock: 3, priceMinor: '100000', sizesWorthMinor: '700000' };
  const ball = { active: true, stock: 4, priceMinor: '5000', sizesWorthMinor: null };

  it('counts each size at its own price, and a product with no sizes at the product’s', () => {
    expect(shelfWorthMinor([bag, ball])).toBe(720_000);
    expect(shelfWorthMinor([{ ...bag, active: false }])).toBe(0);
  });

  it('a style whose total is 0 because one size is below zero still has the size that is there', () => {
    expect(shelfWorthMinor([{ ...bag, stock: 0 }])).toBe(700_000);
  });

  it('a size’s price saved on the product sheet reaches the list: the product is read again after its sizes are saved', () => {
    const sizePrices = sheet.slice(sheet.indexOf('await api.updateSize('), sheet.indexOf('onSaved(saved,'));
    expect(sizePrices).toContain('saved = await readAgain(saved);');
    // Some sizes saved, one failed: closing the sheet must not give the list the product as it was before.
    expect(sizePrices).toContain('setPending(await readAgain(saved));');
  });

  it('an API a deploy behind sends no worth: the product’s price, as before', () => {
    expect(shelfWorthMinor([{ active: true, stock: 3, priceMinor: '100000' }])).toBe(300_000);
  });
});

/** QA, 29 Dec 2026 — the Stock tab of a product with sizes had no History, though every movement is recorded with who and which size. */
describe('the history of a product with sizes', () => {
  const move = (over: Partial<StockMovement>): StockMovement => ({ id: 'm1', kind: 'received', qty: 3, stockAfter: 12, note: null, byName: 'Meera', visitKey: null, createdAt: '2026-12-29T10:00:00Z', ...over });
  const draw = (rows: StockMovement[], locale: 'en' | 'hi' = 'en') =>
    renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata' } as never, createElement(StockHistoryList, { rows })));

  it('each line says its size, what happened, who and the count after', () => {
    const html = draw([move({ variantId: 'v1', variantLabel: '30 / Navy' })]);
    expect(html).toContain('<span class="prd-ledger-size">30 / Navy</span>');
    expect(html).toContain('Meera');
    expect(html).toContain('+3');
    expect(draw([move({ variantLabel: '30' })], 'hi')).toContain('<span class="prd-ledger-size">30</span>');
  });

  it('Jira GRW-798 — sold offline, more than there were: how many short, in both languages; 0 when none was there', () => {
    const plain = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const none = draw([move({ kind: 'sold', qty: 0, stockAfter: 0, shortQty: 1 })]);
    expect(plain(none)).toContain('Sold offline, short by 1');
    expect(plain(none)).toMatch(/^ 0 /);
    expect(plain(draw([move({ kind: 'sold', qty: -2, stockAfter: 0, shortQty: 3 })]))).toMatch(/−2 .*Sold offline, short by 3/);
    expect(plain(draw([move({ kind: 'sold', qty: 0, stockAfter: 0, shortQty: 1 })], 'hi'))).toContain('ऑफ़लाइन बिका, 1 कम था');
  });

  it('a product without sizes reads as before', () => {
    expect(draw([move({})])).not.toContain('prd-ledger-size');
  });

  it('is on the Stock tab of both, from one component', () => {
    const sized = sheet.slice(sheet.indexOf("part === 'stock' && product && sizeCount > 0"), sheet.indexOf('<StockPanel'));
    expect(sized).toContain('<StockHistory productId={product.id} stamp={product} />');
    expect(read('StockPanel.tsx')).toContain('<StockHistory productId={product.id} stamp={historyStamp} />');
  });
});

it('"Set up sizes" does not touch the last size card (QA, 29 Dec 2026)', () => {
  expect(css).toMatch(/\.pss \+ \.prd-sizes-open \{\s*margin-top: var\(--sp-4\);/);
});
