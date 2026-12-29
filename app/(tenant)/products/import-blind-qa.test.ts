import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ProductImportResult, ShelfSize } from '../lib/api-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { ImportProductDone } from './ImportProductDone';
import { ImportProductReview } from './ImportProductReview';
import {
  buildDrafts,
  costChange,
  csvHeadings,
  datesNotSaved,
  datesWaiting,
  fieldsRead,
  hasStockToChoose,
  hiddenColumns,
  isNewSizeRow,
  matchHeaders,
  newSizeStock,
  notImportedCsv,
  notOffered,
  onShelfNow,
  refusedAsThere,
  rematch,
  rowLoss,
  SAMPLE_CSV,
  SAMPLE_MENU_CSV,
  SAMPLE_SIZED_CSV,
  sampleFor,
  stockNotApplied,
  stockToAdd,
  suggest,
  toItems,
  type ProductDraft,
} from './product-import';

/**
 * Retail QA 2026-12-29 — black-box QA of the product import, twelve points. Each `describe` is one of them: what the screen
 * said or did, and what it does now. Sharma Sports (Aminabad) for the shop, Annapurna Bhojnalaya for the kitchen.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Hockey Stick 36 inch', priceMinor: '89900', currency: 'INR', stock: 6, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: '61000',
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const draft = (over: Partial<ProductDraft>): ProductDraft => ({
  row: 1, skipReason: null, name: 'X', brand: '', size: '', colour: '', price: '10', stock: '', barcode: '', sku: '', category: '', supplier: '', gst: '', hsn: '', cost: '', lowStock: '', expiry: '', batch: '', existing: null, skip: false, ...over,
});
const size = (over: Partial<ShelfSize>): ShelfSize => ({ id: 'v1', productId: 'shoe', option1: '8', option2: 'White', active: true, sku: null, barcode: null, priceMinor: '219900', costMinor: '150000', ...over });
const shoe = product({ id: 'shoe', name: 'Canvas Shoe', priceMinor: '219900', costMinor: '150000', variantCount: 2, optionAxes: [{ name: 'Size', values: ['8', '9'] }, { name: 'Colour', values: ['White', 'Black'] }] });
const bottle = product({ id: 'bottle', name: 'Water Bottle', priceMinor: '45000', costMinor: '30000', variantCount: 2, optionAxes: [{ name: 'Size', values: ['500 ml', '1 L'] }] });
const shoeSizes = [size({ id: 'v8w', option1: '8' }), size({ id: 'v9w', option1: '9', priceMinor: '229900', costMinor: '158000' })];
const bottleSizes = [size({ id: 'b5', productId: 'bottle', option1: '500 ml', option2: null, priceMinor: '45000', costMinor: '30000' }), size({ id: 'b1', productId: 'bottle', option1: '1 L', option2: null, priceMinor: '60000', costMinor: '9000' })];

const words = en.products.import;
const inIntl = (locale: 'en' | 'hi', child: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC', children: child }));
const review = (drafts: ProductDraft[], shelf: Product[], sizes: ShelfSize[], over: Partial<Parameters<typeof ImportProductReview>[0]> = {}, locale: 'en' | 'hi' = 'en') =>
  inIntl(locale, createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf, sizes, categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, sizesOn: true, onBack: () => {}, onImported: () => {}, ...over }));
const src = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('1 — a file whose products were added by someone else while it was being checked', () => {
  const file = [draft({ row: 1, name: 'Hockey Stick 36 inch', price: '899' }), draft({ row: 2, name: 'Cricket Ball Leather', price: '349' }), draft({ row: 3, name: 'Badminton Shuttle Box', price: '540' }), draft({ row: 4, name: 'Skipping Rope', price: '120' })];

  it('reads EVERY row the API says is already there, with its name, not one row', () => {
    const body = { error: 'Row 1: "Hockey Stick 36 inch" is already on this branch\'s shelf', row: 1, field: 'name', reason: 'name_on_shelf', rows: [1, 2, 3] };
    expect(refusedAsThere(body, file)).toEqual([
      { row: 1, name: 'Hockey Stick 36 inch' },
      { row: 2, name: 'Cricket Ball Leather' },
      { row: 3, name: 'Badminton Shuttle Box' },
    ]);
  });

  it('the race the database caught (409, one row) is the same thing; any other refusal is not', () => {
    expect(refusedAsThere({ error: 'Row 2: Something by that name is already on your list', row: 2, reason: 'name_taken' }, file)).toEqual([{ row: 2, name: 'Cricket Ball Leather' }]);
    expect(refusedAsThere({ error: 'Row 2: An HSN code is 4 to 8 digits', row: 2, field: 'hsn' }, file)).toBeNull();
    expect(refusedAsThere({ reason: 'name_on_shelf', rows: [] }, file)).toBeNull();
    expect(refusedAsThere(undefined, file)).toBeNull();
  });

  it('"Check again" reads the shelf afresh: the rows become products already on the shelf, and what was typed is kept', () => {
    const typed = file.map((d, i) => (i === 0 ? { ...d, price: '925' } : d));
    const shelf = [product({ id: 'a' }), product({ id: 'b', name: 'cricket ball leather' }), product({ id: 'c', name: 'Badminton Shuttle Box' })];
    const again = rematch(typed, shelf);
    expect(again.map((d) => d.existing?.id ?? null)).toEqual(['a', 'b', 'c', null]);
    expect(again[0]!.price).toBe('925');
    // A product somebody deleted meanwhile is a new one again.
    expect(rematch(again, []).every((d) => d.existing === null)).toBe(true);
    // "8 / White" for a product now known to have two options is its size and its colour, as when the file is first read.
    const [split] = rematch([draft({ name: 'Canvas Shoe', size: '8 / White' })], [shoe]);
    expect([split!.size, split!.colour]).toEqual(['8', 'White']);
  });

  it('the screen says it beside the Import button, with a "Check again", and reads the shelf on Check and on the file again', () => {
    const screen = src('./ImportProductReview.tsx');
    // In the footer that stays on screen: the refusal was drawn 1,098px down a 760px phone, under that footer.
    expect(screen).toMatch(/<div className="modal-actions rv-actions">[\s\S]{0,900}?\{!error && !sizesBlind && stockNote && \([^)]*\)\}\s*\{error && \(\s*<div ref=\{alertRef\} role="alert" tabIndex=\{-1\} className="field-error rv-refusal">/);
    expect(screen).toContain('alertRef.current?.focus()');
    expect(screen).toContain("t('checkAgain')");
    expect(screen).toContain('await onRecheck()');
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toContain('api.productsAll(branchId)');
    expect(dialog).toContain('setDrafts((prev) => rematch(prev, list, known))');
    expect(dialog).toContain('onRecheck={recheck}');
    expect(dialog).toContain('shelf={shelfNow}');
    const css = src('../styles/47-price-list-import.css');
    expect(css).toMatch(/\.modal-actions\.rv-actions \{[^}]*flex-wrap: wrap;/);
    for (const m of [en, hi]) for (const k of ['alreadyThere', 'alreadyThereUncounted', 'rowName', 'checkAgain', 'checking', 'recheckFailed', 'showRow'] as const) expect(m.products.import[k], k).toBeTruthy();
  });
});

describe('1 — the words of that refusal, in both languages', () => {
  const say = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products.import' });

  it('names the rows, says who did it and what "Check again" does', () => {
    const t = say('en');
    const names = [t('rowName', { name: 'Hockey Stick 36 inch', row: 1 }), t('rowName', { name: 'Cricket Ball Leather', row: 2 }), t('alreadyThereMore', { count: 12 })].join(', ');
    expect(t('alreadyThere', { count: 14, names })).toBe(
      '14 rows of this file are already on your shelf: Hockey Stick 36 inch (row 1), Cricket Ball Leather (row 2), and 12 more. Someone added them while you were checking. Press Check again, and they will be updated, not added twice.',
    );
    expect(t('alreadyThere', { count: 1, names: 'Gel (row 3)' })).toContain('1 row of this file is already on your shelf: Gel (row 3). Someone added it while you were checking.');
    expect(t('alreadyThereUncounted', { count: 1, names: 'Dal Tadka (row 3)' })).toContain('already on your menu');
    expect(t('showRow', { row: 7 })).toBe('Show row 7');
  });

  it('in Hindi there is no English left in it', () => {
    const t = say('hi');
    const said = t('alreadyThere', { count: 3, names: [1, 2, 3].map((row) => t('rowName', { name: 'गेंद', row })).join(', ') });
    expect(said).toContain('इस फ़ाइल की 3 पंक्तियाँ आपकी शेल्फ़ पर पहले से हैं: गेंद (पंक्ति 1), गेंद (पंक्ति 2), गेंद (पंक्ति 3)।');
    expect(said).toContain('"फिर जाँचें"');
    for (const text of [said, t('alreadyThereUncounted', { count: 1, names: 'x' }).replace('x', ''), t('checkAgain'), t('checking'), t('recheckFailed'), t('showRow', { row: 2 }), t('newSize'), t('newSizeStock', { count: 2, units: 9 }), t('alreadyThereMore', { count: 4 })])
      expect(text, text).not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe('2 — a NEW size of a product on the shelf opens with the count in the file, and the review says so', () => {
  const rows = [
    draft({ row: 1, name: 'Water Bottle', size: '500 ml', price: '450', stock: '4', existing: bottle }),
    draft({ row: 2, name: 'Water Bottle', size: '1 L', price: '600', stock: '6', existing: bottle }),
    draft({ row: 3, name: 'Water Bottle', size: '2 L', price: '950', stock: '8', existing: bottle }),
  ];

  it('knows the new size by the branch\u2019s own sizes, a new pair of known values too', () => {
    expect(rows.map((d) => isNewSizeRow(d, bottleSizes))).toEqual([false, false, true]);
    // 9 and Black are both values of the shoe, and 9 / Black is no size of it yet.
    expect(isNewSizeRow(draft({ name: 'Canvas Shoe', size: '9', colour: 'Black', existing: shoe }), shoeSizes)).toBe(true);
    expect(isNewSizeRow(draft({ name: 'Canvas Shoe', size: '9', colour: 'White', existing: shoe }), shoeSizes)).toBe(false);
    expect(isNewSizeRow(draft({ name: 'Plain', existing: product({}) }), [])).toBe(false);
    expect(isNewSizeRow(draft({ name: 'New thing', size: 'M' }), [])).toBe(false);
  });

  it('"not used" is about what is on the shelf only; the new size\u2019s pieces are counted apart', () => {
    expect(stockNotApplied(rows, false, bottleSizes)).toBe(1);
    expect(newSizeStock(rows, bottleSizes)).toEqual({ count: 1, units: 8 });
    expect(stockToAdd(rows, bottleSizes)).toEqual({ count: 1, units: 10 });
    expect(hasStockToChoose(rows, bottleSizes)).toBe(true);
    // A pair of known values that is a new size: it was counted as "not used" (the values were on the product).
    const pair = [draft({ name: 'Canvas Shoe', size: '9', colour: 'Black', stock: '3', existing: shoe })];
    expect(stockNotApplied(pair, false, shoeSizes)).toBe(0);
    expect(hasStockToChoose(pair, shoeSizes)).toBe(false);
    expect(newSizeStock(pair, shoeSizes)).toEqual({ count: 1, units: 3 });
  });

  it('the row of the new size shows its pieces, says "New size", and its count can be typed; the others stay locked', () => {
    const html = review(rows, [bottle], bottleSizes);
    expect(html).toContain('Size 2 L · ₹950 · 8 in stock');
    expect(html).toContain('New size — will be added');
    expect(html).not.toContain('Size 1 L · ₹600 · 6 in stock');
    expect(html).toContain('1 product is already on your shelf, so the stock in your file is not used for it.');
    expect(html).toContain('1 new size opens with the count in your file — 8 in all.');
    const screen = src('./ImportProductReview.tsx');
    expect(screen).toContain("const locked = !!d.existing && ((f.key === 'name' && !mine?.renames) || (f.key === 'stock' && !adding && !fresh));");
  });

  it('whichever stock choice is made, the new size is sent the count it opens with', () => {
    for (const adding of [false, true]) {
      const [item] = toItems(rows, adding);
      expect(item!.sizes!.find((z) => z.option1 === '2 L')!.stock, String(adding)).toBe(8);
    }
    // "Leave counts as they are": nothing is added to a size that is on the shelf. (The API opens a new size with `stock`, and
    // adds `addStock` only to a size that is already there: an-import-review-is-told-what-is-on-the-shelf, in the API.)
    expect(toItems(rows, false)[0]!.sizes!.every((z) => !('addStock' in z))).toBe(true);
    expect(toItems(rows, true)[0]!.sizes!.find((z) => z.option1 === '1 L')).toMatchObject({ addStock: 6 });
  });
});

describe('3 — the review names what changes: the size\u2019s own price, a new size, and the cost', () => {
  it('a size is "on your shelf at" its OWN price, not the product\u2019s', () => {
    const d = draft({ name: 'Canvas Shoe', size: '9', colour: 'White', price: '2399', existing: shoe });
    expect(onShelfNow(d, shoeSizes)).toMatchObject({ kind: 'size', priceMinor: 229_900, costMinor: 158_000 });
    const html = review([d], [shoe], shoeSizes);
    expect(html).toContain('On your shelf at ₹2,299 — will be updated');
    expect(html).not.toContain('₹2,199');
  });

  it('a new size does not say "on your shelf at … will be updated"', () => {
    const d = draft({ name: 'Canvas Shoe', size: '9', colour: 'Black', price: '2399', existing: shoe });
    expect(onShelfNow(d, shoeSizes)).toMatchObject({ kind: 'newSize', priceMinor: null, costMinor: null });
    const html = review([d], [shoe], shoeSizes);
    expect(html).toContain('New size — will be added');
    expect(html).not.toContain('On your shelf at');
  });

  it('a changed cost is named with what it was: "Bought for ₹90 → ₹95"', () => {
    const oil = product({ id: 'oil', name: 'Grip Tape', priceMinor: '15000', costMinor: '9000' });
    const d = draft({ name: 'Grip Tape', price: '150', cost: '95', existing: oil });
    expect(costChange(d, [])).toEqual({ from: 9_000, to: 9_500 });
    expect(costChange({ ...d, cost: '90' }, [])).toBeNull();
    expect(costChange({ ...d, cost: '' }, [])).toBeNull();
    expect(costChange({ ...d, existing: null }, [])).toBeNull();
    // A size: against the size's own cost. A product with no cost yet: only the new one.
    expect(costChange(draft({ name: 'Water Bottle', size: '1 L', cost: '95', existing: bottle }), bottleSizes)).toEqual({ from: 9_000, to: 9_500 });
    expect(costChange(draft({ name: 'Whistle', cost: '12', existing: product({ id: 'w', name: 'Whistle', costMinor: null }) }), [])).toEqual({ from: null, to: 1_200 });
    const html = review([d], [oil], []);
    expect(html).toContain('Bought for ₹90 → ₹95');
    expect(review([d], [oil], [], {}, 'hi')).toContain('खरीद दाम ₹90 → ₹95');
  });

  it('one who is not sent what things cost is told nothing about cost', () => {
    const oil = product({ id: 'oil', name: 'Grip Tape', priceMinor: '15000', costMinor: '9000' });
    const d = draft({ name: 'Grip Tape', price: '150', cost: '95', existing: oil });
    const without = notOffered({ sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: false });
    expect(review([d], [oil], [], { without })).not.toContain('Bought for');
  });

  it('an API a deploy behind (no price on a size) says the product\u2019s price, as it did', () => {
    const old = shoeSizes.map(({ priceMinor: _p, costMinor: _c, ...z }) => z);
    const d = draft({ name: 'Canvas Shoe', size: '9', colour: 'White', price: '2399', cost: '1600', existing: shoe });
    expect(onShelfNow(d, old)).toMatchObject({ kind: 'size', priceMinor: 219_900, costMinor: null });
    expect(costChange(d, old)).toBeNull();
  });
});

describe('4 · 12 — the first screen names what is read here, and the sample file has those columns', () => {
  const all = { sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: true };

  it('a shop is told about expiry date and batch; a kitchen about HSN; neither about a field that is not offered', () => {
    expect(fieldsRead(notOffered(all))).toEqual(['brand', 'category', 'supplier', 'barcode', 'sku', 'cost', 'stock', 'lowStock', 'gst', 'hsn', 'expiry', 'batch']);
    expect(fieldsRead(notOffered({ ...all, expiryOn: false, suppliersOn: false }))).toEqual(['brand', 'category', 'barcode', 'sku', 'cost', 'stock', 'lowStock', 'gst', 'hsn']);
    expect(fieldsRead(notOffered({ sizesOn: false, suppliersOn: false, expiryOn: false, counted: false, seesCost: true }))).toEqual(['category', 'cost', 'gst', 'hsn']);
  });

  it('one who is not sent what things cost: no "bought for" in the words, and no such column in the sample', () => {
    expect(fieldsRead(notOffered({ ...all, seesCost: false }))).not.toContain('cost');
    for (const kind of [{ counted: true, sizesOn: false }, { counted: true, sizesOn: true }, { counted: false, sizesOn: false }]) {
      const head = sampleFor({ ...kind, seesCost: false }).split('\n')[0]!.split(',');
      expect(head.join(), JSON.stringify(kind)).not.toMatch(/bought|cost/i);
      const rows = sampleFor({ ...kind, seesCost: false }).trim().split('\n').map((l) => l.split(','));
      for (const r of rows) expect(r).toHaveLength(head.length);
    }
    // The cost cells went with their heading: no row kept a ₹300 where the stock should be.
    const sample = sampleFor({ counted: true, sizesOn: false, seesCost: false }).split('\n').map((l) => l.split(','));
    expect(sample[1]![sample[0]!.indexOf('Stock')]).toBe('12');
    expect(sample[1]).not.toContain('300');
  });

  it('one who is sent cost gets the sample as it was', () => {
    expect(sampleFor({ counted: true, sizesOn: false, seesCost: true })).toBe(SAMPLE_CSV);
    expect(sampleFor({ counted: true, sizesOn: true, seesCost: true })).toBe(SAMPLE_SIZED_CSV);
    expect(sampleFor({ counted: false, sizesOn: false, seesCost: true })).toBe(SAMPLE_MENU_CSV);
  });

  it('the screen builds its sentence from that list, in both languages', () => {
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toContain("t(counted ? 'pickRows' : 'pickRowsUncounted', { also: fieldsRead(without)");
    expect(dialog).toContain('sampleFor({ counted, sizesOn, seesCost })');
    for (const m of [en, hi]) {
      const w = m.products.import as Record<string, unknown>;
      expect(w.pickColumns).toBeUndefined();
      expect(w.pickColumnsUncounted).toBeUndefined();
      for (const k of ['pickRows', 'pickRowsUncounted']) expect(String(w[k])).toContain('{also}');
      expect(w.pickSizes).toBeTruthy();
      expect(String(w.pickRows) + String(w.pickRowsUncounted)).not.toMatch(/bought|cost|लागत|खरीद/i);
    }
  });
});

describe('7 — a new product with a date and no pieces: the Done screen says what the review said', () => {
  const rows = [draft({ row: 1, name: 'Amul Butter 500 g', stock: '0', expiry: '2027-05-31' }), draft({ row: 2, name: 'Amul Dahi 400 g', stock: '', expiry: '2027-03-31' }), draft({ row: 3, name: 'Team Jersey', size: 'M', stock: '4', expiry: '2027-03-31' })];
  const result: ProductImportResult = { created: 3, updated: 0, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [], datesSaved: 0 };

  it('counts those rows apart from the dates that are written on the product afterwards', () => {
    expect(datesWaiting(rows)).toBe(2);
    expect(datesNotSaved(rows)).toBe(3);
  });

  it('says "Write the date when the stock comes in", and "Open the product" only for the row that has such a place', () => {
    const html = inIntl('en', createElement(ImportProductDone, { result, drafts: rows, addStock: false, headers: ['Name'], map: suggest(['Name']), onClose: () => {} }));
    expect(html).toContain('2 rows had an expiry date and no stock, so the date was not saved. Write the date when the stock comes in.');
    expect(html).toContain('The expiry date of 1 row was not saved. Open the product and write the date there.');
    expect(words.notes.expiryNoPieces).toContain('Write the date when the stock comes in.');
    const hindi = inIntl('hi', createElement(ImportProductDone, { result, drafts: rows.slice(0, 2), addStock: false, headers: ['Name'], map: suggest(['Name']), onClose: () => {} }));
    expect(hindi).toContain('स्टॉक आने पर तारीख़ लिखें।');
    expect(hindi).not.toContain('प्रोडक्ट खोलें और तारीख़ वहाँ लिखें');
  });
});

describe('9 — the "not imported" file keeps the columns the shop never matched, and guards every cell', () => {
  const headings = csvHeadings((f) => words.fields[f], words.csvRow, words.csvError);
  const labels = { columns: headings, reason: () => words.problems.priceNotNumber };
  const skip = (drafts: ProductDraft[]) => drafts.map((d) => ({ ...d, skip: true, skipReason: 'problem' as const, skipProblem: 'priceNotNumber' as const }));
  /** A small CSV reader (quotes, doubled quotes, commas in a cell): what a spreadsheet, and the importer, read back. */
  const read = (csv: string): string[][] =>
    csv.replace(/^\uFEFF/, '').replace(/\r\n$/, '').split('\r\n').map((line) => {
      const cells: string[] = [];
      let cell = '';
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
          else if (c === '"') quoted = false;
          else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { cells.push(cell); cell = ''; }
        else cell += c;
      }
      cells.push(cell);
      return cells;
    });

  it('"Rack no" and "Notes" come back at the end, under their own headings, with their own cells', () => {
    const headers = ['Product', 'Rack no', 'MRP', 'Notes', 'Seen by', ''];
    const rows = [['Hockey Stick 36 inch', 'R-12', '899', 'ask Ravi, he knows', '', ''], ['Cricket Ball Leather', 'R-03', 'abc', 'red, "Kookaburra"', '', '']];
    const map = suggest(headers);
    const drafts = buildDrafts(rows, map, []).map((d, i) => (i === 1 ? skip([d])[0]! : d));
    const [head, line, ...rest] = read(notImportedCsv(drafts, labels, { headers, rows, map, without: [], hidden: {} }));
    expect(rest).toEqual([]);
    // A headed column with nothing in it yet is the shop's too ("Seen by"); a column with no heading and nothing in it is not one.
    expect(head!.slice(-4)).toEqual([words.csvError, 'Rack no', 'Notes', 'Seen by']);
    expect(line!.slice(-4)).toEqual([words.problems.priceNotNumber, 'R-03', 'red, "Kookaburra"', '']);
    expect(head).toHaveLength(18 + 3);
  });

  it('the file read again is not given its own "Row" and "Problem" columns a second time', () => {
    const headers = ['Row', 'Product name', 'Sell price (₹)', 'Problem', 'Rack no'];
    const rows = [['2', 'Cricket Ball Leather', 'abc', 'Sell price must be a number', 'R-03']];
    const map = suggest(headers);
    const [head] = read(notImportedCsv(skip(buildDrafts(rows, map, [])), labels, { headers, rows, map, without: [], hidden: {} }));
    expect(head!.filter((h) => h === 'Row')).toHaveLength(1);
    expect(head!.filter((h) => h === 'Problem')).toHaveLength(1);
    expect(head!.at(-1)).toBe('Rack no');
    // A shop's own "Row" column (the rack's row), in a file that is not this one come back, is kept like any other.
    const own = ['Product', 'MRP', 'Row'];
    const ownRows = [['Cricket Ball Leather', 'abc', 'B-2']];
    const ownMap = suggest(own);
    const [h, l] = read(notImportedCsv(skip(buildDrafts(ownRows, ownMap, [])), labels, { headers: own, rows: ownRows, map: ownMap, without: [], hidden: {} }));
    expect([h!.at(-1), l!.at(-1)]).toEqual(['Row', 'B-2']);
  });

  it('security check — a heading or a cell that starts with a tab, a return, = + - or @ is written as text', () => {
    const headers = ['Product', 'MRP', '\t=cmd|\' /C calc\'!A0', '\r@SUM(1+1)', 'Bought for'];
    const rows = [['Cricket Ball Leather', 'abc', '\t=HYPERLINK("http://x.example","Click")', '\r+1+1', '-2+3']];
    const without = notOffered({ sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: false });
    const who = { without };
    const { map } = matchHeaders(headers, null, who);
    const hidden = hiddenColumns(headers, null, who);
    const csv = notImportedCsv(skip(buildDrafts(rows, map, [])), labels, { headers, rows, map, without, hidden });
    const [head, line] = read(csv);
    // Every cell a spreadsheet would run starts with an apostrophe; none starts with the character itself.
    for (const cell of [...head!, ...line!]) expect(cell, JSON.stringify(cell)).not.toMatch(/^[=+@\t\r]/);
    expect(head).toContain("'\t=cmd|' /C calc'!A0");
    expect(head).toContain("'\r@SUM(1+1)");
    expect(line).toContain('\'\t=HYPERLINK("http://x.example","Click")');
    expect(line).toContain("'\r+1+1");
    // The not-offered cost column, written as the file had it: guarded too ("-2+3" is no number).
    expect(line![head!.indexOf('Bought for')]).toBe("'-2+3");
    // One guard for the whole dashboard: a tab and a return were let through by this file's own copy.
    expect(src('./product-import.ts')).toContain("import { csvCell } from '../lib/csv';");
    expect(src('./product-import.ts')).not.toMatch(/^function csvCell/m);
  });

  it('an ordinary file opens in the importer again with nothing changed', () => {
    const headers = ['Product', 'Brand', 'MRP', 'Bought for', 'Qty', 'Rack no'];
    const rows = [['Amul Butter, 500 g', 'Amul "Taaza"', 'abc', '252.50', '-3', 'R-12'], ["O'Neil Cap", '', 'xyz', '48', '8', '']];
    const map = suggest(headers);
    const [head, ...lines] = read(notImportedCsv(skip(buildDrafts(rows, map, [])), labels, { headers, rows, map, without: [], hidden: {} }));
    const again = suggest(head!);
    const back = buildDrafts(lines, again, []);
    const first = buildDrafts(rows, map, []);
    for (const k of ['name', 'brand', 'price', 'cost', 'stock'] as const) expect(back.map((d) => d[k]), k).toEqual(first.map((d) => d[k]));
    expect(lines.map((l) => l[head!.indexOf('Rack no')])).toEqual(['R-12', '']);
  });
});

describe('10 — a sell price below what was paid (₹0 is one) is marked, as "Add a product" asks about it', () => {
  it('₹0 against a cost of ₹300 loses ₹300 on each; ₹0 with no cost is taken as "Add a product" takes it', () => {
    expect(rowLoss(draft({ name: 'Carry Bag', price: '0', cost: '300' }), [])).toEqual({ priceMinor: 0, costMinor: 30_000, lossMinor: 30_000 });
    expect(rowLoss(draft({ name: 'Carry Bag', price: '0', cost: '' }), [])).toBeNull();
    expect(rowLoss(draft({ name: 'Carry Bag', price: '349', cost: '420' }), [])).toEqual({ priceMinor: 34_900, costMinor: 42_000, lossMinor: 7_100 });
    expect(rowLoss(draft({ name: 'Carry Bag', price: '450', cost: '300' }), [])).toBeNull();
    expect(rowLoss(draft({ name: 'Carry Bag', price: '0', cost: '300', skip: true }), [])).toBeNull();
  });

  it('a product on the shelf: against what it costs there, and only when this file changes the price or the cost', () => {
    const tape = product({ id: 'tape', name: 'Grip Tape', priceMinor: '15000', costMinor: '9000' });
    expect(rowLoss(draft({ name: 'Grip Tape', price: '0', existing: tape }), [])).toEqual({ priceMinor: 0, costMinor: 9_000, lossMinor: 9_000 });
    expect(rowLoss(draft({ name: 'Grip Tape', price: '', cost: '200', existing: tape }), [])).toEqual({ priceMinor: 15_000, costMinor: 20_000, lossMinor: 5_000 });
    // A clearance line already below cost, and the file changes neither: not asked about again.
    const clearance = product({ id: 'c', name: 'Old Stock Cap', priceMinor: '5000', costMinor: '9000' });
    expect(rowLoss(draft({ name: 'Old Stock Cap', price: '50', cost: '90', existing: clearance }), [])).toBeNull();
    // A size: against the size's own price and cost.
    expect(rowLoss(draft({ name: 'Water Bottle', size: '1 L', price: '50', existing: bottle }), bottleSizes)).toEqual({ priceMinor: 5_000, costMinor: 9_000, lossMinor: 4_000 });
  });

  it('the row says it, and the import is not blocked; one who is not sent cost is told nothing', () => {
    const d = draft({ name: 'Carry Bag', price: '0', cost: '300' });
    const html = review([d], [], []);
    expect(html).toContain('Sells for ₹0, bought for ₹300: you lose ₹300 on each one sold.');
    expect(html).toContain('Import 1 product');
    const without = notOffered({ sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: false });
    expect(review([d], [], [], { without })).not.toContain('you lose');
    expect(review([d], [], [], {}, 'hi')).toContain('हर बिक्री पर ₹300 का घाटा');
  });
});

describe('11 — one product with two sizes is ONE product', () => {
  const rows = [
    draft({ row: 1, name: 'Canvas Shoe', size: '8', colour: 'White', stock: '5', existing: shoe }),
    draft({ row: 2, name: 'Canvas Shoe', size: '9', colour: 'White', stock: '2', existing: shoe }),
    draft({ row: 3, name: 'Grip Tape', stock: '10', existing: product({ id: 'tape', name: 'Grip Tape' }) }),
  ];

  it('"not used for 2 products", "2 products get 17 more": products, not rows', () => {
    expect(stockNotApplied(rows, false, shoeSizes)).toBe(2);
    expect(stockToAdd(rows, shoeSizes)).toEqual({ count: 2, units: 17 });
    expect(stockNotApplied(rows.slice(0, 2), false, shoeSizes)).toBe(1);
    const html = review(rows.slice(0, 2), [shoe], shoeSizes);
    expect(html).toContain('1 product is already on your shelf, so the stock in your file is not used for it.');
    expect(review(rows.slice(0, 2), [shoe], shoeSizes, { addStock: true })).toContain('1 product gets 7 more in stock');
  });
});
