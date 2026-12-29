import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ShelfSize } from '../lib/api-types';
import { ImportProductColumns } from './ImportProductColumns';
import { ADDED_HINTS, buildDrafts, csvHeadings, datesNotSaved, datesSent, fieldAt, FIELDS, hiddenColumns, mappingSummary, notOffered, problemField, rowNote, notImportedCsv, matchedAll, matchExisting, matchHeaders, MATCHER_VERSION, missingRequired, newCategoryNames, notImported, plainCode, plainNumber, plainPercent, reviewProblems, rowProblem, rupeeText, SAMPLE_CSV, SAMPLE_MENU_CSV, SAMPLE_SIZED_CSV, stockNotApplied, stockToAdd, suggest, toItems, toRemembered, withColumnAs, type Field, type ProductDraft } from './product-import';

/**
 * Owner, 2026-10-18 — a shelf loaded from a spreadsheet. What goes wrong is quiet: a column read as the wrong thing
 * ("Cost Price" as the price), a barcode Excel has turned into 8.9E+12, two rows that are one product, or a
 * correction that moves a count it should not touch.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1',
  name: 'Argan Oil',
  priceMinor: '45000',
  currency: 'INR',
  stock: 5,
  imageUrl: null,
  active: true,
  locationId: 'loc',
  sold: 0,
  costMinor: null,
  lowStockAt: 0,
  categoryId: null,
  categoryName: null,
  sku: null,
  barcode: null,
  gstRateBp: null,
  hsn: null,
  ...over,
});

const draft = (over: Partial<ProductDraft>): ProductDraft => ({ row: 1, skipReason: null, name: 'X', brand: '', size: '', colour: '', price: '10', stock: '', barcode: '', sku: '', category: '', supplier: '', gst: '', hsn: '', cost: '', lowStock: '', expiry: '', batch: '', existing: null, skip: false, ...over });

describe('which column is which', () => {
  it('reads the headers of the sample file, each to its own field', () => {
    const headers = SAMPLE_CSV.split('\n')[0]!.split(',');
    const map = suggest(headers);
    const read = Object.fromEntries(FIELDS.map((f) => [f.key, headers[map[f.key]]]));
    expect(read).toEqual({
      name: 'Product name',
      brand: 'Brand',
      price: 'Sell price',
      stock: 'Stock',
      barcode: 'Barcode',
      sku: 'SKU',
      category: 'Category',
      gst: 'GST %',
      hsn: 'HSN',
      cost: 'Bought for',
      lowStock: 'Warn me at',
    });
  });

  it('reads the headers of the restaurant menu sample file (SAMPLE_MENU_CSV)', () => {
    const lines = SAMPLE_MENU_CSV.trim().split('\n');
    const headers = lines[0]!.split(',');
    const map = suggest(headers);
    expect({
      name: headers[map.name],
      category: headers[map.category],
      price: headers[map.price],
      gst: headers[map.gst],
      cost: headers[map.cost],
    }).toEqual({
      name: 'Dish name',
      category: 'Category',
      price: 'Price',
      gst: 'GST %',
      cost: 'Cost',
    });
    expect(map.barcode).toBe(-1);
    expect(map.stock).toBe(-1);
    expect(map.sku).toBe(-1);
    expect(map.lowStock).toBe(-1);
  });

  it('gives "Cost Price" to the cost and "Selling Price" to the price, whichever comes first', () => {
    for (const headers of [['Item', 'Cost Price', 'Selling Price'], ['Item', 'Selling Price', 'Cost Price']]) {
      const map = suggest(headers);
      expect(headers[map.cost]).toBe('Cost Price');
      expect(headers[map.price]).toBe('Selling Price');
      expect(headers[map.name]).toBe('Item');
    }
  });

  it('does not let "Item Code" become the name, "Low stock" the count, or "HSN Code" the SKU', () => {
    const map = suggest(['Item Code', 'Item Name', 'Low stock', 'Qty', 'HSN Code', 'MRP']);
    expect(map).toMatchObject({ sku: 0, name: 1, lowStock: 2, stock: 3, hsn: 4, price: 5 });
  });

  it('uses a column once: choosing a field another column held moves it', () => {
    const map = suggest(['Name', 'Price', 'Qty']);
    const moved = withColumnAs(map, 2, 'price');
    expect(moved.price).toBe(2);
    expect(fieldAt(moved, 1)).toBeNull();
    expect(withColumnAs(moved, 2, null).price).toBe(-1);
  });

  it('asks only for the name and the price', () => {
    expect(missingRequired(suggest(['Barcode', 'Qty']))).toEqual(['name', 'price']);
    expect(matchedAll(suggest(['Name', 'MRP']))).toBe(true);
  });
});

/**
 * Retail QA 2026-12-29 — a sports shop's file had the headers `Name,Brand,Sell price,Bought for,Stock`. "Bought for" is
 * the app's own word for the cost, and the importer said "Not used: Bought for": every product came in with no cost.
 * The words the app shows for a field are the words its importer reads, in English and in Hindi.
 */
describe('the app\'s own words for a field are read as that field', () => {
  /** The field a header becomes when it sits in a file beside a name. */
  const becomes = (header: string): Field | null => {
    const headers = ['Name', header];
    return fieldAt(suggest(headers), 1);
  };

  it('reads the shop\'s file: "Bought for" is the cost, and no column is left out', () => {
    const headers = 'Name,Brand,Sell price,Bought for,Stock'.split(',');
    const map = suggest(headers);
    expect(map).toMatchObject({ name: 0, brand: 1, price: 2, cost: 3, stock: 4 });
    expect(mappingSummary(headers, map).unused).toEqual([]);
    const [d] = buildDrafts([['Cricket Bat', 'SG', '1,850', '1,240', '6']], map, []);
    expect(d).toMatchObject({ price: '1850', cost: '1240', stock: '6' });
    expect(toItems([d!], false)[0]).toMatchObject({ priceMinor: 185000, costMinor: 124000 });
  });

  it('reads the cost under every name a shop gives it, in any letter case, with (₹) and with extra spaces', () => {
    for (const header of ['Bought for', 'Bought for (₹)', 'BOUGHT FOR', '  bought   for  ', 'Bought for (Rs.)', 'Cost', 'COST PRICE', 'Cost price', 'Purchase price', 'Buying price', 'Buy price', 'Landing cost', 'Landing price', 'Costs to make']) {
      expect(becomes(header), header).toBe('cost');
    }
  });

  it('reads the sell price, the low-stock level and the count under their names', () => {
    for (const header of ['Sell price', 'Sell price (₹)', 'Selling price', 'Price', 'MRP', 'Rate']) expect(becomes(header), header).toBe('price');
    for (const header of ['Warn me at', 'WARN ME AT', 'Low stock', 'Low-stock alert at', 'Reorder level']) expect(becomes(header), header).toBe('lowStock');
    for (const header of ['Stock', 'Opening count', 'Qty', 'Quantity', 'On the shelf']) expect(becomes(header), header).toBe('stock');
  });

  it('reads the Hindi words the app shows for the same fields', () => {
    for (const header of ['खरीद दाम', 'खरीद दाम (₹)', 'ख़रीद का दाम', '\u0959रीद का दाम', 'लागत दाम', 'बनाने का खर्च']) expect(becomes(header), header).toBe('cost');
    for (const header of ['बिक्री दाम', 'बिक्री दाम (₹)', 'कीमत', 'क़ीमत']) expect(becomes(header), header).toBe('price');
    for (const header of ['चेतावनी दें', 'कम स्टॉक', 'कम स्टॉक की चेतावनी']) expect(becomes(header), header).toBe('lowStock');
    for (const header of ['स्टॉक', 'शुरुआती गिनती', 'शेल्फ़ पर']) expect(becomes(header), header).toBe('stock');
    const headers = ['नाम', 'ब्रांड', 'बिक्री दाम', 'खरीद दाम', 'स्टॉक', 'चेतावनी दें'];
    expect(suggest(headers)).toMatchObject({ name: 0, brand: 1, price: 2, cost: 3, stock: 4, lowStock: 5 });
  });

  it('every label a product screen shows for a field, in both languages, is read as that field', () => {
    const labels: [section: 'form' | 'cols' | 'bulkTable' | 'sizes' | 'stockReport', key: string, field: Field][] = [
      ['form', 'name', 'name'], ['form', 'brand', 'brand'], ['form', 'price', 'price'], ['form', 'cost', 'cost'], ['form', 'costUncounted', 'cost'], ['form', 'stock', 'stock'],
      ['form', 'lowAt', 'lowStock'], ['form', 'category', 'category'], ['form', 'sku', 'sku'], ['form', 'barcode', 'barcode'], ['form', 'sizeLabel', 'size'], ['form', 'colourLabel', 'colour'],
      ['cols', 'price', 'price'], ['cols', 'cost', 'cost'], ['cols', 'stock', 'stock'], ['cols', 'category', 'category'], ['cols', 'sku', 'sku'],
      ['bulkTable', 'priceRupees', 'price'], ['bulkTable', 'costRupees', 'cost'], ['sizes', 'priceHead', 'price'], ['sizes', 'costHead', 'cost'], ['stockReport', 'colUnits', 'stock'],
    ];
    for (const messages of [en, hi]) {
      const products = messages.products as unknown as Record<string, Record<string, string>>;
      for (const [section, key, field] of labels) {
        const label = products[section]![key]!;
        expect(suggest([label])[field], `${section}.${key} "${label}"`).toBe(0);
      }
      // The importer's own names for the columns — the headers of the "not imported" file an owner fixes and uploads again.
      const fields = (messages.products.import as unknown as { fields: Record<string, string> }).fields;
      for (const f of FIELDS) expect(suggest([fields[f.key]!])[f.key], `fields.${f.key} "${fields[f.key]}"`).toBe(0);
      expect(suggest([fields.nameUncounted!]).name).toBe(0);
    }
  });

  it('two columns for one field: the first is read, the second is said to be not used — never both, never silently', () => {
    const headers = ['Name', 'Sell price', 'Cost', 'Bought for'];
    const map = suggest(headers);
    expect(map.cost).toBe(2);
    expect(mappingSummary(headers, map).unused).toEqual(['Bought for']);
    expect(suggest(['Name', 'Bought for', 'Sell price', 'Cost'])).toMatchObject({ cost: 1, price: 2 });
  });

  it('does not take "Bought from" for the cost, or a serial number for the count', () => {
    expect(becomes('Bought from')).not.toBe('cost');
    expect(becomes('क्रम संख्या')).toBeNull();
  });

  // Code review 2026-12-29 #4 — "Bought at" is a place or a date as often as a price, and it stood before the real column.
  it('does not take "Bought at" for the cost: the "Bought for" beside it is the cost', () => {
    const headers = ['Name', 'Bought at', 'Bought for', 'Sell price'];
    const map = suggest(headers);
    expect(map).toMatchObject({ name: 0, cost: 2, price: 3 });
    expect(mappingSummary(headers, map).unused).toEqual(['Bought at']);
  });

  // Code review 2026-12-29 #2 — "रेट" and "भाव" alone are any rate: the tax rate and the wholesale rate took the price.
  it('does not take a tax rate or a wholesale rate for the sell price (Hindi)', () => {
    const tax = ['नाम', 'टैक्स रेट', 'कीमत'];
    expect(suggest(tax)).toMatchObject({ name: 0, price: 2 });
    expect(fieldAt(suggest(tax), 1)).not.toBe('price');
    const wholesale = ['नाम', 'थोक भाव', 'एमआरपी'];
    expect(suggest(wholesale)).toMatchObject({ name: 0, price: 2 });
    expect(mappingSummary(wholesale, suggest(wholesale)).unused).toEqual(['थोक भाव']);
    // A price that says it includes tax is still the price: "टैक्स" alone is not a hint for GST %.
    expect(suggest(['नाम', 'टैक्स सहित दाम'])).toMatchObject({ price: 1, gst: -1 });
  });

  it('keeps the words added at each matcher version explicit, and every one of them is a hint of its field', () => {
    expect(ADDED_HINTS).toEqual({
      1: {
        price: ['क़ीमत'],
        stock: ['on the shelf', 'on shelf', 'गिनती', 'शेल्फ़ पर', 'शेल्फ पर'],
        cost: ['bought for', 'costs to make', 'buy price', 'buy rate', 'landing', 'landed', 'ख़रीद', 'खरीदी', 'बनाने का खर्च'],
        lowStock: ['warn me at', 'warn', 'कम स्टॉक', 'चेतावनी'],
      },
    });
    // A word added later is a new version: the newest list is the version the dashboard sends with a kept match.
    expect(Math.max(...Object.keys(ADDED_HINTS).map(Number))).toBe(MATCHER_VERSION);
    for (const byField of Object.values(ADDED_HINTS)) {
      for (const [field, added] of Object.entries(byField)) {
        const hints = FIELDS.find((f) => f.key === field)!.hints;
        for (const hint of added) expect(hints, `${field}: ${hint}`).toContain(hint);
      }
    }
  });
});

describe('the sample file', () => {
  const rowsOf = (csv: string) => csv.trim().split('\n').map((l) => l.split(','));

  it('is headed with the app\'s own words, and every one of its columns is used', () => {
    for (const csv of [SAMPLE_CSV, SAMPLE_SIZED_CSV]) {
      const [headers] = rowsOf(csv);
      expect(headers).toEqual(expect.arrayContaining(['Product name', 'Sell price', 'Bought for', 'Stock', 'Warn me at']));
      for (const old of ['Price', 'Cost', 'Low stock']) expect(headers).not.toContain(old);
      expect(mappingSummary(headers!, suggest(headers!)).unused).toEqual([]);
    }
  });

  it('shows goods any shop keeps — not hair oil — and every row of it imports with its cost', () => {
    expect(SAMPLE_CSV).not.toMatch(/hair|argan/i);
    const [headers, ...body] = rowsOf(SAMPLE_CSV);
    const drafts = buildDrafts(body, suggest(headers!), []);
    expect(drafts.length).toBeGreaterThan(1);
    expect(reviewProblems(drafts, [])).toEqual(drafts.map(() => null));
    for (const d of drafts) expect(Number(d.cost)).toBeGreaterThan(0);
    for (const d of drafts) expect(Number(d.cost)).toBeLessThan(Number(d.price));
  });
});

describe('a file whose columns were remembered', () => {
  const headers = 'Name,Brand,Sell price,Bought for,Stock'.split(',');
  /** What the business kept the first time this file came in: "Bought for" was not read then, so it is not in it. */
  const kept = { Name: 'name', Brand: 'brand', 'Sell price': 'price', Stock: 'stock' };

  it('reads a column the earlier match left out, once the importer knows its name', () => {
    const { map, remembered } = matchHeaders(headers, kept);
    expect(map).toMatchObject({ name: 0, brand: 1, price: 2, cost: 3, stock: 4 });
    // Not "matched the way you did it last time": one column is read that was not.
    expect(remembered).toBe(false);
  });

  it('keeps the remembered match as it is when there is nothing to add', () => {
    const all = { ...kept, 'Bought for': 'cost' };
    expect(matchHeaders(headers, all)).toEqual({ map: { ...suggest(headers) }, remembered: true });
    // What the owner chose stays: "Rate" is the cost here, and "MRP" the price, whatever a fresh guess would say.
    const own = matchHeaders(['Item', 'Rate', 'MRP'], { Item: 'name', Rate: 'cost', MRP: 'price' });
    expect(own.map).toMatchObject({ name: 0, cost: 1, price: 2 });
    expect(own.remembered).toBe(true);
  });

  it('never gives a remembered column a second field, or a remembered field a second column', () => {
    // "Cost" was matched as the price last time; "Bought for" is free, and the cost has no column: it is read.
    const { map } = matchHeaders(['Name', 'Cost', 'Bought for'], { Name: 'name', Cost: 'price' });
    expect(map).toMatchObject({ name: 0, price: 1, cost: 2 });
    // The guess wants "Cost" for the cost, but that column is the price already: nothing moves.
    expect(matchHeaders(['Name', 'Cost'], { Name: 'name', Cost: 'price' }).map).toMatchObject({ price: 1, cost: -1 });
  });

  it('guesses when nothing was kept, or when what was kept has no name or no price', () => {
    expect(matchHeaders(headers, null)).toEqual({ map: suggest(headers), remembered: false });
    expect(matchHeaders(headers, { Brand: 'brand' })).toEqual({ map: suggest(headers), remembered: false });
  });

  // Code review 2026-12-29 #1 — a column the importer already knew, and the owner left unread, was read again on every later file.
  it('leaves a column the owner chose not to use unread: a size where sizes are off', () => {
    const file = ['Name', 'Price', 'Size'];
    expect(suggest(file).size).toBe(2);
    const { map, remembered } = matchHeaders(file, { Name: 'name', Price: 'price' });
    expect(map).toMatchObject({ name: 0, price: 1, size: -1 });
    expect(mappingSummary(file, map).unused).toEqual(['Size']);
    expect(remembered).toBe(true);
  });

  it('leaves a column the owner chose not to use unread: a purchase total is not written as the cost', () => {
    const file = ['Item', 'Qty', 'Rate', 'Purchase value'];
    expect(suggest(file).cost).toBe(3);
    const { map, remembered } = matchHeaders(file, { Item: 'name', Qty: 'stock', Rate: 'price' });
    expect(map).toMatchObject({ name: 0, stock: 1, price: 2, cost: -1 });
    expect(remembered).toBe(true);
    const [d] = buildDrafts([['Cricket Bat', '6', '1850', '7440']], map, []);
    expect(toItems([d!], false)[0]).not.toHaveProperty('costMinor');
  });

  // Code review 2026-12-29, third pass — a skip is judged per column AND field: an empty field may take an unread column
  // only when the importer, before that day, could not have read that header as THAT field.
  it('reads the app\'s own Hindi low-stock label, on either side of the Stock column', () => {
    const behind = ['नाम', 'कीमत', 'स्टॉक', 'कम स्टॉक की चेतावनी'];
    const first = matchHeaders(behind, { नाम: 'name', कीमत: 'price', स्टॉक: 'stock' });
    expect(first.map).toMatchObject({ name: 0, price: 1, stock: 2, lowStock: 3 });
    expect(first.remembered).toBe(false);
    const before = ['नाम', 'कीमत', 'कम स्टॉक की चेतावनी', 'स्टॉक'];
    expect(matchHeaders(before, { नाम: 'name', कीमत: 'price', स्टॉक: 'stock' }).map).toMatchObject({ name: 0, price: 1, lowStock: 2, stock: 3 });
  });

  it('reads the Hindi cost column the old guess left unread behind the sell price', () => {
    const file = ['नाम', 'बिक्री दाम', 'ख़रीद दाम', 'स्टॉक'];
    const { map } = matchHeaders(file, { नाम: 'name', 'बिक्री दाम': 'price', स्टॉक: 'stock' });
    expect(map).toMatchObject({ name: 0, price: 1, cost: 2, stock: 3 });
  });

  it('reads "Buy price" as the cost, behind the MRP or before it', () => {
    const { map, remembered } = matchHeaders(['Name', 'MRP', 'Buy price'], { Name: 'name', MRP: 'price' });
    expect(map).toMatchObject({ name: 0, price: 1, cost: 2 });
    expect(remembered).toBe(false);
    // Before that day "Buy price" could be read as the price and never as the cost: the cost is a field it was not skipped for.
    expect(matchHeaders(['Name', 'Buy price', 'MRP'], { Name: 'name', MRP: 'price' }).map).toMatchObject({ name: 0, cost: 1, price: 2 });
  });

  it('leaves every column the importer could already read as that field: two size columns, a purchase date and a purchase total', () => {
    const sizes = ['Name', 'Price', 'Size', 'Pack size'];
    const kept = matchHeaders(sizes, { Name: 'name', Price: 'price' });
    expect(kept.map).toMatchObject({ name: 0, price: 1, size: -1 });
    expect(mappingSummary(sizes, kept.map).unused).toEqual(['Size', 'Pack size']);
    expect(kept.remembered).toBe(true);
    const bill = ['Item', 'Purchase date', 'Purchase value', 'Rate'];
    const read = matchHeaders(bill, { Item: 'name', Rate: 'price' });
    expect(read.map).toMatchObject({ name: 0, price: 3, cost: -1 });
    expect(mappingSummary(bill, read.map).unused).toEqual(['Purchase date', 'Purchase value']);
    expect(read.remembered).toBe(true);
  });

  it('reads a column the importer did not know before; one it read as the count is not read as the count again', () => {
    expect(matchHeaders(['Name', 'MRP', 'Warn me at', 'On the shelf'], { Name: 'name', MRP: 'price' }).map).toMatchObject({ lowStock: 2, stock: 3 });
    expect(matchHeaders(['नाम', 'कीमत', 'चेतावनी दें'], { नाम: 'name', कीमत: 'price' }).map.lowStock).toBe(2);
    // "कम स्टॉक" was read as the count and the owner took it out: never the count again. The low-stock level it is, it could not be then.
    expect(matchHeaders(['नाम', 'कीमत', 'कम स्टॉक'], { नाम: 'name', कीमत: 'price' }).map).toMatchObject({ stock: -1, lowStock: 2 });
  });

  it('asks the way the importer matched then: a one-letter ज़ it could not read was never skipped', () => {
    // The hints write ज़ as two code points (ज and a dot). Before 2026-12-29 a header with the one-letter form matched nothing.
    const oneLetter = 'साइ\u095B';
    const twoLetters = 'साइ\u091C\u093C';
    expect(suggest(['Name', 'Price', oneLetter]).size).toBe(2);
    expect(matchHeaders(['Name', 'Price', oneLetter], { Name: 'name', Price: 'price' })).toMatchObject({ map: { size: 2 }, remembered: false });
    // The two-letter form was read then, so leaving it unread was the owner's choice.
    expect(matchHeaders(['Name', 'Price', twoLetters], { Name: 'name', Price: 'price' })).toMatchObject({ map: { size: -1 }, remembered: true });
  });

  // Code review 2026-12-29, third pass (finding 3) — a match kept by THIS matcher is the owner's last word: nothing is added to it.
  describe('a match kept by this version of the matcher', () => {
    const file = ['Name', 'Sell price', 'Bought for'];
    /** The owner set "Bought for" to "Skip this column" and kept the match. */
    const skipped = { Name: 'name', 'Sell price': 'price' };

    it('a skip made after this release lasts: "Bought for" stays unread on every later file', () => {
      for (const matcher of [MATCHER_VERSION, MATCHER_VERSION + 1]) {
        const { map, remembered } = matchHeaders(file, skipped, { matcher });
        expect(map).toMatchObject({ name: 0, price: 1, cost: -1 });
        expect(remembered).toBe(true);
      }
    });

    it('a match kept before this release, or by an API that does not say, is filled', () => {
      for (const matcher of [undefined, null, 0]) {
        const { map, remembered } = matchHeaders(file, skipped, { matcher });
        expect(map, String(matcher)).toMatchObject({ name: 0, price: 1, cost: 2 });
        expect(remembered).toBe(false);
      }
      // A version that is not a whole number is no version.
      expect(matchHeaders(file, skipped, { matcher: Number.NaN }).map.cost).toBe(2);
    });

    it('the fill happens once: what is kept after it carries this version, and is used as it is', () => {
      const first = matchHeaders(file, skipped);
      const keptNow = toRemembered(file, first.map);
      expect(keptNow).toEqual({ Name: 'name', 'Sell price': 'price', 'Bought for': 'cost' });
      expect(matchHeaders(file, keptNow, { matcher: MATCHER_VERSION })).toEqual({ map: first.map, remembered: true });
      // And when the owner skips the filled column before keeping it, it is gone for good.
      expect(matchHeaders(file, skipped, { matcher: MATCHER_VERSION }).map.cost).toBe(-1);
    });

    it('still takes out a field this person may not fill', () => {
      const withSupplier = ['Name', 'Price', 'Supplier'];
      expect(matchHeaders(withSupplier, { Name: 'name', Price: 'price', Supplier: 'supplier' }, { matcher: MATCHER_VERSION, without: ['supplier'] })).toEqual({
        map: { ...suggest(withSupplier), supplier: -1 },
        remembered: true,
      });
    });

    it('the screen sends this version with the match it keeps, and reads the version of the one it finds', () => {
      const screen = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
      expect(screen).toContain('api.saveImportColumnMap(headers, toRemembered(headers, map, hidden), MATCHER_VERSION)');
      expect(screen).toContain('matcher: kept?.matcher');
      const client = readFileSync(new URL('../lib/api.ts', import.meta.url), 'utf8');
      expect(client).toContain("put<void>('/api/v1/products/import/column-map', { headers, map, matcher })");
      expect(client).toContain('post<{ map: Record<string, string> | null; matcher?: number | null }>');
    });
  });

  // Code review 2026-12-29 #3 — a person who cannot open the supplier list has no Supplier column, in the kept match or the guess.
  it('takes a field this person may not fill out before it says "matched the way you did it last time"', () => {
    const file = ['Name', 'Price', 'Supplier'];
    const withSupplier = matchHeaders(file, { Name: 'name', Price: 'price', Supplier: 'supplier' }, { without: ['supplier'] });
    expect(withSupplier).toEqual({ map: { ...suggest(file), supplier: -1 }, remembered: true });
    expect(matchHeaders(file, { Name: 'name', Price: 'price' }, { without: ['supplier'] })).toEqual(withSupplier);
    expect(matchHeaders(file, null, { without: ['supplier'] })).toEqual({ map: { ...suggest(file), supplier: -1 }, remembered: false });
    // The one who may fill it has it, from the kept match.
    expect(matchHeaders(file, { Name: 'name', Price: 'price', Supplier: 'supplier' }).map.supplier).toBe(2);
    // The screen hands the field over, and does not take it out after the compare.
    const screen = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('const without = notOffered({ sizesOn, suppliersOn, expiryOn, counted, seesCost });');
    expect(screen).toContain('const who = { without, matcher: kept?.matcher };');
    expect(screen).not.toContain('supplier: -1');
  });
});

describe('a row of the file', () => {
  const headers = ['Name', 'Barcode', 'Price', 'Stock', 'GST', 'HSN'];
  const map = suggest(headers);

  it('strips ₹ and commas from money and the % from a rate', () => {
    const [d] = buildDrafts([['Argan Oil', '890', '₹1,250.50', '12 pcs', '18 %', '33059090']], map, []);
    expect(d).toMatchObject({ price: '1250.50', stock: '12', gst: '18', barcode: '890', hsn: '33059090' });
    expect(toItems([d!])).toEqual([{ mode: 'create', row: 1, name: 'Argan Oil', priceMinor: 125050, stock: 12, barcode: '890', gstRateBp: 1800, hsn: '33059090' }]);
  });

  it('keeps 0% GST as an answer, and a blank as no answer', () => {
    const [zero, blank] = buildDrafts([['A', '', '5', '', '0', ''], ['B', '', '5', '', '', '']], map, []);
    expect(toItems([zero!])[0]).toMatchObject({ gstRateBp: 0 });
    expect(toItems([blank!])[0]).not.toHaveProperty('gstRateBp');
  });

  it('is a correction when its barcode, SKU or name is already on the shelf — barcode first', () => {
    const shelf = [product({ id: 'a', name: 'Argan Oil', barcode: '111' }), product({ id: 'b', name: 'Shampoo', sku: 'SH-1' })];
    expect(matchExisting({ name: 'Other name', barcode: '111', sku: '' }, shelf)?.id).toBe('a');
    expect(matchExisting({ name: 'Other name', barcode: '', sku: 'sh-1' }, shelf)?.id).toBe('b');
    expect(matchExisting({ name: 'ARGAN oil', barcode: '', sku: '' }, shelf)?.id).toBe('a');
    expect(matchExisting({ name: 'New thing', barcode: '999', sku: '' }, shelf)).toBeNull();
  });

  it('finds a retired product by name, but not by a code it no longer holds', () => {
    const shelf = [product({ id: 'r', name: 'Old Gel', barcode: '555', active: false })];
    expect(matchExisting({ name: 'Different', barcode: '555', sku: '' }, shelf)).toBeNull();
    expect(matchExisting({ name: 'old gel', barcode: '', sku: '' }, shelf)?.id).toBe('r');
  });

  it('sends a correction only what the file filled, and never the name or the count', () => {
    const shelf = [product({ id: 'a', barcode: '111' })];
    const [d] = buildDrafts([['Whatever', '111', '500', '99', '', '']], map, shelf);
    expect(d?.existing?.id).toBe('a');
    expect(toItems([d!])).toEqual([{ mode: 'update', row: 1, existingId: 'a', priceMinor: 50000, barcode: '111' }]);
  });

  it('adds the file\'s count to a product already on the shelf only when asked, and never to a new one', () => {
    const shelf = [product({ id: 'a', barcode: '111', stock: 5 })];
    const drafts = buildDrafts([['Whatever', '111', '500', '12', '', ''], ['Brand new', '222', '10', '3', '', '']], map, shelf);
    expect(toItems(drafts)[0]).not.toHaveProperty('addStock');
    expect(toItems(drafts, true)[0]).toMatchObject({ mode: 'update', existingId: 'a', addStock: 12 });
    expect(toItems(drafts, true)[1]).toMatchObject({ mode: 'create', stock: 3 });
    expect(toItems(drafts, true)[1]).not.toHaveProperty('addStock');
  });

  it('sends no addStock for a zero or an empty count', () => {
    const shelf = [product({ id: 'a', barcode: '111' }), product({ id: 'b', name: 'B', barcode: '222' })];
    const drafts = buildDrafts([['A', '111', '', '0', '', ''], ['B', '222', '', '', '', '']], map, shelf);
    for (const item of toItems(drafts, true)) expect(item).not.toHaveProperty('addStock');
  });

  it('starts the repeat of a product skipped, but not the first of it', () => {
    const drafts = buildDrafts([['Gel', '', '5', '', '', ''], ['gel', '', '6', '', '', '']], map, []);
    expect(drafts.map((d) => d.skip)).toEqual([false, true]);
    expect(toItems(drafts)).toHaveLength(1);
  });
});

describe('what blocks a row', () => {
  const cases: Array<[Partial<ProductDraft>, string | null]> = [
    [{}, null],
    [{ name: ' ' }, 'needsName'],
    [{ price: '' }, 'needsPrice'],
    [{ price: 'abc' }, 'priceNotNumber'],
    [{ price: '-5' }, 'negative'],
    [{ stock: '-3' }, 'negative'],
    [{ gst: '-5' }, 'negative'],
    [{ price: 'abc' }, 'priceNotNumber'],
    [{ price: '1000001' }, 'tooLarge'],
    [{ price: '1000000' }, null],
    [{ stock: '1000001' }, 'tooLarge'],
    [{ cost: '2000000' }, 'tooLarge'],
    [{ stock: '1.5' }, 'stockNotWhole'],
    [{ cost: 'x' }, 'costNotNumber'],
    [{ lowStock: '2.5' }, 'lowNotWhole'],
    [{ gst: 'eighteen' }, 'gstNotNumber'],
    [{ gst: '29' }, 'gstRange'],
    [{ gst: '28' }, null],
    [{ hsn: 'ARG-1' }, 'hsnDigits'],
    [{ hsn: '123' }, 'hsnDigits'],
    [{ hsn: '33059090' }, null],
    [{ barcode: '12 34' }, 'barcodeSpaces'],
    [{ barcode: '8.90123E+12' }, 'barcodeScientific'],
    [{ barcode: '8901234567890' }, null],
    [{ name: 'x'.repeat(121) }, 'nameTooLong'],
    [{ sku: 'x'.repeat(41) }, 'tooLong'],
  ];
  it.each(cases)('%j → %s', (over, expected) => {
    expect(rowProblem(draft(over))).toBe(expected);
  });

  it('does not ask a correction for a name or a price it is not changing', () => {
    expect(rowProblem(draft({ name: '', price: '', existing: product({}) }))).toBeNull();
  });

  it('catches the same product twice, and a code another product holds, across rows and shelf', () => {
    const shelf = [product({ id: 'a', name: 'On shelf', barcode: '111', sku: 'S-1' })];
    const drafts = [
      draft({ name: 'New A', barcode: '222' }),
      draft({ name: 'New B', barcode: '222' }),
      draft({ name: 'New C', barcode: '111' }),
      draft({ name: 'New D', sku: 's-1' }),
      draft({ name: 'new a', skip: false }),
      draft({ name: 'Skipped', barcode: '222', skip: true }),
      draft({ name: 'On shelf', barcode: '111', existing: shelf[0]! }),
    ];
    expect(reviewProblems(drafts, shelf)).toEqual([null, 'barcodeTaken', 'barcodeTaken', 'skuTaken', 'twice', null, null]);
  });

  it('lets a row take a code an earlier row has just let go of, and does not count a retired product as holding one', () => {
    const shelf = [product({ id: 'a', barcode: '111' }), product({ id: 'r', name: 'Retired', barcode: '444', active: false }), product({ id: 'l', name: 'Live', barcode: '333' })];
    const drafts = [
      draft({ name: 'Argan Oil', barcode: '222', existing: shelf[0]! }),
      draft({ name: 'New', barcode: '111' }),
      draft({ name: 'Retired', barcode: '333', existing: shelf[1]! }),
      draft({ name: 'Newer', barcode: '444' }),
    ];
    expect(reviewProblems(drafts, shelf)).toEqual([null, null, null, null]);
  });

  it('lets a retired product\'s barcode be used again', () => {
    const shelf = [product({ id: 'r', barcode: '111', active: false })];
    expect(reviewProblems([draft({ name: 'New', barcode: '111' })], shelf)).toEqual([null]);
  });
});

describe('the columns step, in both languages', () => {
  const view = (locale: 'en' | 'hi', headers: string[]) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale,
        messages: locale === 'en' ? en : hi,
        timeZone: 'UTC',
        children: createElement(ImportProductColumns, { headers, rows: [['Oil', '12']], map: suggest(headers), onMap: () => {}, onBack: () => {}, onNext: () => {} }),
      }),
    );

  it('confirms in one line a file it understood, in the owner\'s own column names', () => {
    const html = view('en', ['Product name', 'MRP', 'Qty']);
    expect(html).toContain('its columns are matched');
    // QA 2026-12-01 D4 — one row is a row, and the screen does not say "we".
    expect(html).toContain('<strong>1</strong> row,');
    expect(html).toContain('Check 1 row<');
    expect(html).not.toMatch(/\bwe\b/i);
    expect(html).toContain('Product name');
    expect(html).toContain('Stock');
  });

  it('asks about the columns when the price is missing, and says so in Hindi too', () => {
    expect(view('en', ['Product name', 'Qty'])).toContain('Choose which column holds the sell price.');
    expect(view('hi', ['Product name', 'Qty'])).toContain('बिक्री दाम किस कॉलम में है');
  });

  it('has every message key in Hindi that it has in English', () => {
    const keys = (o: unknown, p = ''): string[] =>
      Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(hi.products.import).sort()).toEqual(keys(en.products.import).sort());
  });
});


describe('a negative number is never imported, and the owner is told', () => {
  const headers = ['Name', 'Price', 'Qty', 'Cost'];
  const map = suggest(headers);

  it('keeps the minus sign instead of stripping it', () => {
    expect(plainNumber('-3')).toBe('-3');
    expect(plainNumber('₹ -50')).toBe('-50');
    expect(plainNumber('(25)')).toBe('-25');
    expect(plainNumber('−4')).toBe('-4');
    expect(plainNumber('Rs 99/-')).toBe('99');
    expect(plainNumber('₹1,250.50')).toBe('1250.50');
    expect(plainNumber('N/A')).toBe('');
    expect(plainNumber('Rs. 99')).toBe('99');
    expect(plainNumber('Rs.99')).toBe('99');
    expect(plainNumber('INR 1,25,000/-')).toBe('125000');
    expect(plainNumber('Rs. -50')).toBe('-50');
    expect(plainNumber('.5')).toBe('.5');
    expect(plainNumber('12.0')).toBe('12');
    expect(plainNumber('12.50')).toBe('12.50');
    expect(plainNumber('abc')).toBe('abc');
  });

  it('reads a percent the way the owner wrote it', () => {
    expect(plainPercent('18%')).toBe('18');
    expect(plainPercent(' 18 % ')).toBe('18');
    expect(plainPercent('GST 18%')).toBe('18');
    expect(plainPercent('5.0')).toBe('5');
    expect(plainPercent('-5%')).toBe('-5');
    expect(plainPercent('eighteen')).toBe('eighteen');
  });

  it('turns a code a spreadsheet wrote with a decimal back into the code', () => {
    expect(plainCode('8901234567890.0')).toBe('8901234567890');
    expect(plainCode(' 33059090.00 ')).toBe('33059090');
    expect(plainCode('AB-1.0')).toBe('AB-1.0');
    expect(plainCode('012345678905')).toBe('012345678905');
  });

  it('starts a row with a negative price, stock or cost skipped, with the reason, and sends it nowhere', () => {
    const drafts = buildDrafts([['Fine', '100', '5', '10'], ['Minus stock', '100', '-3', ''], ['Minus price', '-100', '5', ''], ['Minus cost', '100', '', '-1']], map, []);
    expect(drafts.map((d) => [d.row, d.skip, d.skipReason])).toEqual([
      [1, false, null],
      [2, true, 'negativeStock'],
      [3, true, 'negativePrice'],
      [4, true, 'negativeCost'],
    ]);
    expect(toItems(drafts).map((i) => i.name)).toEqual(['Fine']);
    expect(notImported(drafts)).toEqual([
      { row: 2, name: 'Minus stock', reason: 'negativeStock' },
      { row: 3, name: 'Minus price', reason: 'negativePrice' },
      { row: 4, name: 'Minus cost', reason: 'negativeCost' },
    ]);
  });

  it('does not count a negative row as the first of a product, so a good repeat of it still goes in', () => {
    const drafts = buildDrafts([['Gel', '-5', '', ''], ['Gel', '5', '', '']], map, []);
    expect(drafts.map((d) => d.skip)).toEqual([true, false]);
  });

  it('writes a negative amount as -₹100, not ₹-100', () => {
    expect(rupeeText('-100')).toBe('-₹100');
    // QA 2026-12-01 D6 — grouped as every other screen writes money.
    expect(rupeeText('1250.50')).toBe('₹1,250.50');
    expect(rupeeText('125000')).toBe('₹1,25,000');
    expect(rupeeText('abc')).toBe('₹abc');
  });

  it('puts a negative row back as a problem to fix if the owner includes it, rather than importing it', () => {
    const [d] = buildDrafts([['Minus stock', '100', '-3', '']], map, []);
    const included = { ...d!, skip: false, skipReason: null };
    expect(reviewProblems([included], [])).toEqual(['negative']);
  });

  it('lists a repeat and a row the owner skipped with their own reasons', () => {
    const drafts = buildDrafts([['Gel', '5', '', ''], ['gel', '6', '', '']], map, []);
    drafts.push(draft({ row: 3, name: 'Mine', skip: true, skipReason: 'owner' }));
    expect(notImported(drafts).map((r) => r.reason)).toEqual(['repeat', 'owner']);
  });
});

describe('what the review and the report tell the owner', () => {
  it('names the categories a file would make, once each, and not the ones the branch has', () => {
    const drafts = [draft({ category: 'Hair care' }), draft({ category: 'hair care ' }), draft({ category: 'Tools' }), draft({ category: 'Skin' }), draft({ category: 'Nope', skip: true }), draft({ category: '' })];
    expect(newCategoryNames(drafts, ['skin'])).toEqual(['Hair care', 'Tools']);
  });

  it('counts the stock numbers that will not be used because the product is already on the shelf', () => {
    const drafts = [draft({ stock: '5', existing: product({}) }), draft({ stock: '', existing: product({}) }), draft({ stock: '5' }), draft({ stock: '5', existing: product({}), skip: true })];
    expect(stockNotApplied(drafts)).toBe(1);
  });

  it('totals the stock a delivery would add, skipping rows that carry none or are skipped', () => {
    const drafts = [
      draft({ stock: '5', existing: product({}) }),
      draft({ stock: '7', existing: product({ id: 'p2' }) }),
      draft({ stock: '0', existing: product({ id: 'p3' }) }),
      draft({ stock: '9', existing: product({ id: 'p4' }), skip: true }),
      draft({ stock: '4' }),
    ];
    expect(stockToAdd(drafts)).toEqual({ count: 2, units: 12 });
    expect(stockNotApplied(drafts, true)).toBe(0);
  });

  it('refuses a delivery that would take a count past a million, and only when adding', () => {
    const d = draft({ stock: '600000', existing: product({ stock: 500_000 }) });
    expect(rowProblem(d)).toBeNull();
    expect(rowProblem(d, true)).toBe('stockTooLarge');
    expect(rowProblem(draft({ stock: '5', existing: product({ stock: 10 }) }), true)).toBeNull();
  });

  it('says which column became what, and which were not used', () => {
    const headers = ['Product name', 'MRP', 'Notes', 'Qty'];
    expect(mappingSummary(headers, suggest(headers))).toEqual({
      used: [
        { column: 'Product name', field: 'name' },
        { column: 'MRP', field: 'price' },
        { column: 'Qty', field: 'stock' },
      ],
      unused: ['Notes'],
    });
  });
});

describe('a person who cannot open the supplier list does not take the Supplier column out of the match for everyone', () => {
  // Code review 2026-12-29 — the match is the business's, not this person's: what they may not see is saved as it was.
  const file = ['Name', 'Price', 'Supplier'];
  const without: Field[] = ['supplier'];
  const seenBy = (headers: string[], kept: Record<string, string> | null, who: { without?: Field[]; matcher?: number } = {}) => ({
    ...matchHeaders(headers, kept, who),
    hidden: hiddenColumns(headers, kept, who),
  });

  it('the column kept by the owner is kept again', () => {
    const kept = { Name: 'name', Price: 'price', Supplier: 'supplier' };
    const seen = seenBy(file, kept, { without, matcher: MATCHER_VERSION });
    expect(seen.map.supplier).toBe(-1);
    expect(toRemembered(file, seen.map, seen.hidden)).toEqual(kept);
  });

  it('with no match kept yet, the column is kept as the importer reads it for the owner', () => {
    const seen = seenBy(file, null, { without });
    expect(toRemembered(file, seen.map, seen.hidden)).toEqual({ Name: 'name', Price: 'price', Supplier: 'supplier' });
  });

  it('a Supplier column the owner skipped stays skipped', () => {
    const seen = seenBy(file, { Name: 'name', Price: 'price' }, { without, matcher: MATCHER_VERSION });
    expect(toRemembered(file, seen.map, seen.hidden)).toEqual({ Name: 'name', Price: 'price' });
  });

  it('a column they gave to another field is theirs: one column is one field', () => {
    const seen = seenBy(file, null, { without });
    const asBrand = { ...seen.map, brand: 2 };
    expect(toRemembered(file, asBrand, seen.hidden)).toEqual({ Name: 'name', Price: 'price', Supplier: 'brand' });
  });

  it('one who may see suppliers hides nothing, and leaving the column out is their choice', () => {
    const seen = seenBy(file, null);
    expect(seen.hidden).toEqual({});
    expect(toRemembered(file, { ...seen.map, supplier: -1 }, seen.hidden)).toEqual({ Name: 'name', Price: 'price' });
  });
});

/**
 * Retail QA 2026-12-29 — the Expiry and Batch columns of a file were used for a product already on the shelf and lost, without
 * a word, for a NEW one. A new product's row with a date now carries it: the API makes the product with "Has an expiry date"
 * on and its opening pieces in that batch. What cannot be done is said on the row.
 */
describe('a new product whose row has an expiry date', () => {
  const TODAY = '2026-12-29';
  const headers = ['Product', 'MRP', 'Cost', 'Qty', 'Supplier', 'Expiry', 'Batch'];
  const map = suggest(headers);
  const file = (rows: string[][], shelf: Product[] = []) => buildDrafts(rows, map, shelf);

  it('the row carries its date and batch to the API; a row with no date is sent as before', () => {
    const drafts = file([
      ['Amul Butter 500 g', '285', '252', '24', 'Gopal Dairy', '31/05/2027', 'AB-118'],
      ['Steel Tiffin 3 tier', '649', '410', '6', '', '', ''],
      ['Britannia Bread 400 g', '45', '38', '12', '', '04/01/2027', ''],
    ]);
    expect(reviewProblems(drafts, [], { today: TODAY })).toEqual([null, null, null]);
    expect(toItems(drafts)).toEqual([
      { mode: 'create', row: 1, name: 'Amul Butter 500 g', priceMinor: 28500, costMinor: 25200, stock: 24, supplierName: 'Gopal Dairy', expiresOn: '2027-05-31', batchNo: 'AB-118' },
      { mode: 'create', row: 2, name: 'Steel Tiffin 3 tier', priceMinor: 64900, costMinor: 41000, stock: 6 },
      { mode: 'create', row: 3, name: 'Britannia Bread 400 g', priceMinor: 4500, costMinor: 3800, stock: 12, expiresOn: '2027-01-04' },
    ]);
  });

  it('refuses, on the row and under Expiry: not a real date, a date that has passed, a year too far, a batch with no date', () => {
    const drafts = file([
      ['Amul Dahi 200 g', '35', '', '8', '', '31/02/2027', ''],
      ['Amul Dahi 400 g', '65', '', '8', '', '28/12/2026', ''],
      ['Amul Lassi 200 ml', '25', '', '8', '', '31/12/2099', ''],
      ['Amul Paneer 200 g', '95', '', '8', '', '', 'AP-4'],
    ]);
    const problems = reviewProblems(drafts, [], { today: TODAY });
    expect(problems).toEqual(['expiryNotDate', 'expiryPast', 'expiryTooFar', 'batchNoDate']);
    expect(problems.map((p) => problemField(p!))).toEqual(['expiry', 'expiry', 'expiry', 'expiry']);
    // Both languages say the new refusal.
    expect(en.products.import.problems).toHaveProperty('batchNoDate');
    expect(hi.products.import.problems).toHaveProperty('batchNoDate');
  });

  it('today is allowed; a date that has passed is refused only where there are pieces to put on the shelf', () => {
    const drafts = file([
      ['Mother Dairy Curd 400 g', '35', '', '8', '', '29/12/2026', ''],
      ['Old sample', '10', '', '', '', '28/12/2026', ''],
      ['Old sample 2', '10', '', '0', '', '28/12/2026', ''],
    ]);
    expect(reviewProblems(drafts, [], { today: TODAY })).toEqual([null, null, null]);
    expect(toItems(drafts)[1]).toEqual({ mode: 'create', row: 2, name: 'Old sample', priceMinor: 1000, expiresOn: '2026-12-28' });
  });

  it('a new product with sizes: the date is not sent, and the row says so instead of saying nothing', () => {
    const sized = ['Product', 'Size', 'MRP', 'Qty', 'Expiry', 'Batch'];
    const drafts = buildDrafts(
      [
        ['Dabur Honey', '250 g', '120', '4', '31/03/2028', 'DH-1'],
        ['Dabur Honey', '500 g', '220', '2', '', ''],
      ],
      suggest(sized),
      [],
    );
    expect(reviewProblems(drafts, [], { sizesOn: true, today: TODAY })).toEqual([null, null]);
    expect(drafts.map((d) => rowNote(d))).toEqual(['expirySizes', null]);
    expect(datesNotSaved(drafts)).toBe(1);
    const [item] = toItems(drafts);
    expect(item).not.toHaveProperty('expiresOn');
    expect(item!.sizes!.every((z) => !('expiresOn' in z) && !('batchNo' in z))).toBe(true);
  });

  it('a product on the shelf that does not keep dates: stock added with a date says the date is not saved', () => {
    const shaker = product({ id: 'p-shaker', name: 'Cosco shaker bottle', hasExpiry: false });
    const whey = product({ id: 'p-whey', name: 'Whey protein 1 kg', hasExpiry: true });
    const drafts = file(
      [
        ['Cosco shaker bottle', '', '', '4', '', '31/05/2027', 'S-1'],
        ['Whey protein 1 kg', '', '', '4', '', '31/05/2027', 'W-1'],
        ['Steel Tiffin 3 tier', '649', '', '6', '', '', ''],
      ],
      [shaker, whey],
    );
    expect(drafts.map((d) => rowNote(d, true))).toEqual(['expiryNoSwitch', null, null]);
    // The counts left alone: nothing comes in, and the row says its date is not saved (code review 2026-12-29 #2a).
    expect(drafts.map((d) => rowNote(d, false))).toEqual(['expiryNotAdded', 'expiryNotAdded', null]);
    expect(datesNotSaved(drafts, true)).toBe(1);
    // A row set aside is not counted.
    expect(datesNotSaved(drafts.map((d) => ({ ...d, skip: true })), true)).toBe(0);
    for (const note of ['expirySizes', 'expiryNoSwitch'] as const) {
      expect(en.products.import.notes).toHaveProperty(note);
      expect(hi.products.import.notes).toHaveProperty(note);
    }
  });
});

/**
 * Retail QA 2026-12-29 — a shop with no sizes: the short list said "Colour → Colour" while Change showed "Skip this column" and
 * had no Colour choice. One list (`notOffered`) now says which fields a column cannot become here: the match is made without
 * them, and Change does not offer them. The same for Expiry and Batch where no dates are kept: "Not used", not "read".
 */
describe('a field that is not offered here is not matched either', () => {
  const headers = ['Product', 'Colour', 'MRP', 'Qty', 'Supplier', 'Expiry', 'Batch'];
  const all = { sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: true };

  it('says which fields are out: Colour with sizes off, Supplier without the list, Expiry and Batch where no dates are kept', () => {
    expect(notOffered(all)).toEqual([]);
    expect(notOffered({ ...all, sizesOn: false })).toEqual(['colour']);
    expect(notOffered({ ...all, suppliersOn: false })).toEqual(['supplier']);
    expect(notOffered({ ...all, expiryOn: false })).toEqual(['expiry', 'batch']);
    expect(notOffered({ ...all, sizesOn: false, suppliersOn: false, expiryOn: false })).toEqual(['colour', 'supplier', 'expiry', 'batch']);
  });

  const options = (html: string) => [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]!);
  const step = (without: Field[], map = matchHeaders(headers, null, { without }).map) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: en,
        timeZone: 'UTC',
        children: createElement(ImportProductColumns, { headers, rows: [['Kurta', 'Red', '499', '3', 'Gopal', '31/05/2027', 'K-1']], map, without, onMap: () => {}, onBack: () => {}, onNext: () => {} }),
      }),
    );

  it('a shop with no sizes: the Colour column is "Not used" on the short list and after the import', () => {
    const without = notOffered({ ...all, sizesOn: false });
    const { map } = matchHeaders(headers, null, { without });
    expect(map.colour).toBe(-1);
    const html = step(without);
    expect(html).toContain('Not used: Colour');
    expect(html).not.toContain('<span class="import-matched-becomes">Colour</span>');
    expect(mappingSummary(headers, map).unused).toEqual(['Colour']);
    // A match kept while sizes were on does not bring it back.
    expect(matchHeaders(headers, { Product: 'name', Colour: 'colour', MRP: 'price' }, { without, matcher: MATCHER_VERSION }).map.colour).toBe(-1);
  });

  it('Change offers exactly the fields the match may use, whatever is switched off', () => {
    for (const on of [all, { ...all, sizesOn: false }, { ...all, expiryOn: false }, { ...all, sizesOn: false, suppliersOn: false, expiryOn: false }, { ...all, seesCost: false }, { ...all, counted: false }]) {
      const without = notOffered(on);
      // No price column: the step opens on Change.
      const open = step(without, { ...matchHeaders(headers, null, { without }).map, price: -1 });
      const offered = new Set(options(open));
      for (const f of FIELDS) expect(offered.has(f.key), `${f.key} with ${JSON.stringify(on)}`).toBe(!without.includes(f.key));
      const { map } = matchHeaders(headers, null, { without });
      for (const u of mappingSummary(headers, map).used) expect(offered.has(u.field), `${u.field} is on the short list`).toBe(true);
    }
  });

  it('no dates kept here: Expiry and Batch are "Not used", and a row sends no date', () => {
    const without = notOffered({ ...all, expiryOn: false });
    const { map } = matchHeaders(headers, null, { without });
    expect(mappingSummary(headers, map).unused).toEqual(['Expiry', 'Batch']);
    expect(step(without)).toContain('Not used: Expiry, Batch');
    const drafts = buildDrafts([['Kurta', 'Red', '499', '3', 'Gopal', '31/05/2027', 'K-1']], { ...map, colour: -1 }, []);
    expect(toItems(drafts)[0]).not.toHaveProperty('expiresOn');
  });

  it('the screen makes one list, and gives it to the match and to the columns step alike', () => {
    const screen = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('const expiryOn = counted && mayChangeShelf(session?.role, session?.areas?.pages);');
    expect(screen).toContain('const without = notOffered({ sizesOn, suppliersOn, expiryOn, counted, seesCost });');
    expect(screen).toContain('without={without}');
  });
});

/**
 * Code review 2026-12-29 #1 — the "not imported" file wrote the Expiry and Batch cells under an EMPTY heading: the screen's list
 * of headings left both out, behind a cast. The owner fixed a bad date, uploaded the file again, and read "Not used: Column 16,
 * Column 17". The headings are now one typed list (`csvHeadings`): a field with no heading does not compile.
 */
describe('the "not imported" file can be read back', () => {
  for (const [locale, messages] of [['en', en], ['hi', hi]] as const) {
    it(`${locale}: every column has its heading, the importer reads each as its own field, and the date and batch come back`, () => {
      const words = messages.products.import;
      const headings = csvHeadings((f) => words.fields[f], words.csvRow, words.csvError);
      const skipped = buildDrafts(
        [['Amul Paneer 200 g', '95', '80', '8', 'Gopal Dairy', '31/02/2027', 'AP-4']],
        suggest(['Product', 'MRP', 'Cost', 'Qty', 'Supplier', 'Expiry', 'Batch']),
        [],
      ).map((d) => ({ ...d, skip: true, skipReason: 'problem' as const, skipProblem: 'expiryNotDate' as const }));
      const [head, line] = notImportedCsv(skipped, { columns: headings, reason: () => words.problems.expiryNotDate }).replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','));
      expect(head).toHaveLength(18);
      expect(head!.filter((h) => h.trim() === '')).toEqual([]);
      // The file as the owner uploads it again.
      const map = suggest(head!);
      for (const f of FIELDS) expect(head![map[f.key]], `${f.key} is read from its own column`).toBe(headings[f.key]);
      expect(mappingSummary(head!, map).unused).toEqual([headings.row, headings.problem]);
      const [again] = buildDrafts([line!], map, []);
      expect(again).toMatchObject({ name: 'Amul Paneer 200 g', price: '95', cost: '80', stock: '8', supplier: 'Gopal Dairy', expiry: '31/02/2027', batch: 'AP-4' });
    });
  }

  it('the screen takes its headings from that one list, with no cast to hide a missing one', () => {
    const screen = readFileSync(new URL('./ImportProductDone.tsx', import.meta.url), 'utf8');
    expect(screen).toContain("columns: csvHeadings(label, t('csvRow'), t('csvError'))");
    expect(screen).not.toContain('as Record<Field, string>');
    expect(screen).not.toContain('as Field[]');
  });
});

/** Code review 2026-12-29 #2 — three more places a row's date was read and not saved, with nothing said. Each is now said on its row. */
describe('a date that is not saved is said on its row, in every case', () => {
  const headers = ['Product', 'Size', 'MRP', 'Qty', 'Expiry', 'Batch'];
  const map = suggest(headers);
  const whey = product({ id: 'p-whey', name: 'Whey protein 1 kg', hasExpiry: true });
  const shaker = product({ id: 'p-shaker', name: 'Cosco shaker bottle', hasExpiry: false });
  const creatine = product({ id: 'p-creatine', name: 'MuscleBlaze creatine', hasExpiry: true, optionAxes: [{ name: 'Size', values: ['100 g', '250 g'] }], variantCount: 2 });
  const tins: ShelfSize[] = [
    { id: 'v-100', productId: 'p-creatine', option1: '100 g', option2: null, active: true, sku: null, barcode: null },
    { id: 'v-250', productId: 'p-creatine', option1: '250 g', option2: null, active: true, sku: null, barcode: null },
  ];
  const shelf = [whey, shaker, creatine];

  it('(a) the counts are left alone: a row of a product on the shelf with a date says the date is not saved', () => {
    const drafts = buildDrafts([['Whey protein 1 kg', '', '', '4', '31/05/2027', 'W-1'], ['Cosco shaker bottle', '', '', '4', '31/05/2027', '']], map, shelf);
    expect(drafts.map((d) => rowNote(d, false))).toEqual(['expiryNotAdded', 'expiryNotAdded']);
    // "Add to stock": the first is saved, the second is a product that keeps no dates.
    expect(drafts.map((d) => rowNote(d, true))).toEqual([null, 'expiryNoSwitch']);
    // "Add to stock" and no count in the row: nothing comes in, so nothing is dated.
    const none = buildDrafts([['Whey protein 1 kg', '', '', '', '31/05/2027', 'W-1'], ['Whey protein 1 kg', '', '', '0', '31/05/2027', 'W-1']], map, shelf).map((d) => ({ ...d, skip: false, skipReason: null }));
    expect(none.map((d) => rowNote(d, true))).toEqual(['expiryNotAdded', 'expiryNotAdded']);
  });

  it('(b) a NEW size of a product kept by date opens with no date, whichever stock choice is made: said on its row', () => {
    const drafts = buildDrafts(
      [
        ['MuscleBlaze creatine', '100 g', '', '3', '31/05/2027', 'C-1'],
        ['MuscleBlaze creatine', '500 g', '1499', '6', '31/05/2027', 'C-2'],
      ],
      map,
      shelf,
    );
    expect(drafts.map((d) => rowNote(d, true, tins))).toEqual([null, 'expiryNewSize']);
    expect(drafts.map((d) => rowNote(d, false, tins))).toEqual(['expiryNotAdded', 'expiryNewSize']);
    // While the branch's sizes are still loading, the product's own option values say which size is new.
    expect(drafts.map((d) => rowNote(d, true))).toEqual([null, 'expiryNewSize']);
    expect(datesNotSaved(drafts, true, tins)).toBe(1);
  });

  it('(c) a new product with a date and no stock: the switch goes on and the date is not kept — said on its row', () => {
    const drafts = buildDrafts([['Mother Dairy Curd 400 g', '', '35', '', '31/05/2027', 'MD-1'], ['Amul Kool 200 ml', '', '25', '0', '31/05/2027', ''], ['Amul Butter 500 g', '', '285', '24', '31/05/2027', 'AB-118']], map, shelf);
    expect(reviewProblems(drafts, shelf, { today: '2026-12-29' })).toEqual([null, null, null]);
    expect(drafts.map((d) => rowNote(d))).toEqual(['expiryNoPieces', 'expiryNoPieces', null]);
  });

  it('counts the rows whose date the API is asked to save: a new product with pieces, and stock added to a product kept by date', () => {
    const drafts = buildDrafts(
      [
        ['Amul Butter 500 g', '', '285', '24', '31/05/2027', 'AB-118'],
        ['Mother Dairy Curd 400 g', '', '35', '', '31/05/2027', ''],
        ['Whey protein 1 kg', '', '', '4', '31/05/2027', 'W-1'],
        ['Cosco shaker bottle', '', '', '4', '31/05/2027', ''],
        ['Steel Tiffin 3 tier', '', '649', '6', '', ''],
      ],
      map,
      shelf,
    );
    expect(datesSent(drafts, true)).toEqual({ created: 1, added: 1 });
    expect(datesSent(drafts, false)).toEqual({ created: 1, added: 0 });
  });

  it('says every note in both languages', () => {
    for (const note of ['expirySizes', 'expiryNoSwitch', 'expiryNotAdded', 'expiryNewSize', 'expiryNoPieces'] as const) {
      expect(en.products.import.notes[note], note).toBeTruthy();
      expect(hi.products.import.notes[note], note).toBeTruthy();
    }
  });
});

/**
 * Code review 2026-12-29, sixth pass #1 — the import never asked who may see cost. A custom role with Stock = Change and
 * Reports = None read "Bought for → Bought for (₹)", typed a cost in the review, posted `costMinor` and was told it was read,
 * while the API dropped it. The cost field is now out of the one list (`notOffered`) for a viewer who is not sent cost
 * (`useSeesCost()`): "Not used", not in Change, not in the review, not posted. The business's kept match keeps the column.
 */
describe('who is not sent what things cost has no "Bought for" column', () => {
  const headers = ['Product', 'MRP', 'Bought for', 'Qty'];
  const all = { sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: true };
  const blind = notOffered({ ...all, seesCost: false });
  const step = (without: Field[], map = matchHeaders(headers, null, { without }).map) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: en,
        timeZone: 'UTC',
        children: createElement(ImportProductColumns, { headers, rows: [['Amul Butter 500 g', '285', '252', '24']], map, without, onMap: () => {}, onBack: () => {}, onNext: () => {} }),
      }),
    );

  it('the cost field is out of the one list, and only for that viewer', () => {
    expect(blind).toEqual(['cost']);
    expect(notOffered(all)).toEqual([]);
  });

  it('"Bought for" is "Not used" on the short list, is not a choice under Change, and no cost is posted', () => {
    const { map } = matchHeaders(headers, null, { without: blind });
    expect(map.cost).toBe(-1);
    expect(mappingSummary(headers, map).unused).toEqual(['Bought for']);
    expect(step(blind)).toContain('Not used: Bought for');
    // No price column: the step opens on Change.
    const change = step(blind, { ...map, price: -1 });
    expect(change).not.toContain('<option value="cost"');
    expect(change).toContain('<option value="price"');
    expect(toItems(buildDrafts([['Amul Butter 500 g', '285', '252', '24']], map, []))).toEqual([{ mode: 'create', row: 1, name: 'Amul Butter 500 g', priceMinor: 28500, stock: 24 }]);
    // The one who sees cost reads it as before.
    expect(matchHeaders(headers, null, { without: notOffered(all) }).map.cost).toBe(2);
  });

  it('the match this viewer keeps still has the column, for the owner\u2019s next file', () => {
    const who = { without: blind };
    const { map } = matchHeaders(headers, null, who);
    const kept = toRemembered(headers, map, hiddenColumns(headers, null, who));
    expect(kept).toEqual({ Product: 'name', MRP: 'price', Qty: 'stock', 'Bought for': 'cost' });
    expect(matchHeaders(headers, kept, { without: notOffered(all), matcher: MATCHER_VERSION })).toEqual({ map: suggest(headers), remembered: true });
    // And the viewer's own next file is "as last time", still without it.
    expect(matchHeaders(headers, kept, { without: blind, matcher: MATCHER_VERSION })).toEqual({ map: { ...suggest(headers), cost: -1 }, remembered: true });
  });

  it('the screen asks who sees cost, and gives the one list to the review too', () => {
    const screen = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('const seesCost = useSeesCost();');
    expect(screen).toContain('const without = notOffered({ sizesOn, suppliersOn, expiryOn, counted, seesCost });');
    // The columns step, the review, and (seventh pass #2) the end screen's "not imported" file.
    expect(screen.match(/without=\{without\}/g)).toHaveLength(3);
  });
});

/**
 * Code review 2026-12-29, sixth pass #2 — a business that keeps no count (a kitchen). The columns step had its own list for it
 * (no Stock, Low-stock, Barcode, SKU, HSN, Brand under Change) while the match read all six: the short list and the end screen
 * said "read", and Change could not give the column back. Now ONE list. Out: Stock (the API writes 0 whatever is sent), and
 * Low-stock, Barcode, SKU and Brand (the API keeps them, and no screen of such a business shows or uses them). In: HSN — the API
 * keeps it and the bill prints it, so it stays offered under Change and is read, as it was until now.
 */
describe('a business that keeps no count has one list of fields', () => {
  const headers = ['Dish', 'Price', 'Qty', 'Reorder', 'Barcode', 'SKU', 'HSN', 'Brand', 'Category', 'GST', 'Cost'];
  const row = ['Paneer Butter Masala', '260', '40', '5', '8901234567890', 'PBM-1', '996331', 'Annapurna', 'Main course', '5', '110'];
  const kitchen = notOffered({ sizesOn: false, suppliersOn: false, expiryOn: false, counted: false, seesCost: true });
  const step = (map: ReturnType<typeof suggest>) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale: 'en',
        messages: en,
        timeZone: 'UTC',
        children: createElement(ImportProductColumns, { headers, rows: [row], map, without: kitchen, onMap: () => {}, onBack: () => {}, onNext: () => {} }),
      }),
    );

  it('says which fields are out: the count and what only a counted shelf uses; HSN stays', () => {
    expect(kitchen).toEqual(['stock', 'lowStock', 'barcode', 'sku', 'brand', 'colour', 'supplier', 'expiry', 'batch']);
    expect(kitchen).not.toContain('hsn');
    // A shop's list is as it was.
    expect(notOffered({ sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: true })).toEqual([]);
  });

  it('the match, the short list and Change agree: five columns "Not used", HSN read and offered', () => {
    const { map } = matchHeaders(headers, null, { without: kitchen });
    const summary = mappingSummary(headers, map);
    expect(summary.unused).toEqual(['Qty', 'Reorder', 'Barcode', 'SKU', 'Brand']);
    expect(summary.used.map((u) => u.field)).toEqual(expect.arrayContaining(['name', 'price', 'hsn', 'category', 'gst', 'cost']));
    expect(step(map)).toContain('Not used: Qty, Reorder, Barcode, SKU, Brand');
    const offered = new Set([...step({ ...map, price: -1 }).matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]!));
    for (const f of FIELDS) expect(offered.has(f.key), f.key).toBe(!kitchen.includes(f.key));
    for (const u of summary.used) expect(offered.has(u.field), `${u.field} is on the short list`).toBe(true);
  });

  it('a row posts the HSN it had until now, and none of the five', () => {
    const { map } = matchHeaders(headers, null, { without: kitchen });
    expect(toItems(buildDrafts([row], map, []))).toEqual([
      { mode: 'create', row: 1, name: 'Paneer Butter Masala', priceMinor: 26000, categoryName: 'Main course', gstRateBp: 500, hsn: '996331', costMinor: 11000 },
    ]);
  });

  it('the columns step has no list of its own', () => {
    const columns = readFileSync(new URL('./ImportProductColumns.tsx', import.meta.url), 'utf8');
    expect(columns).not.toMatch(/f\.key !== 'hsn'/);
    expect(columns).toContain('FIELDS.filter((f) => !notHere.includes(f.key))');
  });
});

/**
 * Code review 2026-12-29, seventh pass #1 — "already expired" and "too far" are read on the BUSINESS's own day again. Nothing in
 * the API sets a branch's zone, so the business's day IS the branch's day; a window of every zone on earth let yesterday's date
 * through to an import that the API then refused, one row at a time.
 */
describe('the review reads dates on the business\u2019s own day', () => {
  const headers = ['Product', 'MRP', 'Qty', 'Expiry'];
  const drafts = (date: string, shelf: Product[] = []) => buildDrafts([['Amul Dahi 400 g', '65', '8', date]], suggest(headers), shelf);

  it('yesterday is refused on the row, for a new product and for stock added; today is not', () => {
    const shelf = [product({ name: 'Amul Dahi 400 g', hasExpiry: true })];
    expect(reviewProblems(drafts('28/12/2026'), [], { today: '2026-12-29' })).toEqual(['expiryPast']);
    expect(reviewProblems(drafts('29/12/2026'), [], { today: '2026-12-29' })).toEqual([null]);
    expect(reviewProblems(drafts('28/12/2026', shelf), shelf, { addStock: true, today: '2026-12-29' })).toEqual(['expiryPast']);
    expect(reviewProblems(drafts('29/12/2036'), [], { today: '2026-12-29' })).toEqual([null]);
    expect(reviewProblems(drafts('30/12/2036'), [], { today: '2026-12-29' })).toEqual(['expiryTooFar']);
  });

  it('there is one day, the business\u2019s: no window of zones', async () => {
    const review = readFileSync(new URL('./ImportProductReview.tsx', import.meta.url), 'utf8');
    expect(review).toContain('const today = businessToday(useSession()?.timezone);');
    expect(review).toContain('reviewProblems(rows, shelf, { addStock: adding, sizesOn, sizes, today })');
    expect(review).not.toContain('daysAnywhere');
    expect(review).not.toContain('todayLast');
    const source = readFileSync(new URL('./product-import.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('daysAnywhere');
    expect(source).not.toContain('todayLast');
    expect(await import('./product-import')).not.toHaveProperty('daysAnywhere');
  });
});

/**
 * Code review 2026-12-29, seventh pass #2 — the "not imported" file wrote a column for EVERY field from the row as the review had
 * it. A field that is not offered here (`notOffered`: cost for one who is not sent cost, the count fields of a business that keeps
 * no count) is never read into the row, so its column came out empty: the owner who uploaded the corrected file lost the cost the
 * first file had, without a word. Such a column is now the file's OWN column: its original cells, under its original heading.
 * A field that is not offered and that the file never had gets no column.
 */
describe('the "not imported" file keeps a column that is not offered here', () => {
  const words = en.products.import;
  const headings = csvHeadings((f) => words.fields[f], words.csvRow, words.csvError);
  const skip = (drafts: ProductDraft[]) => drafts.map((d) => ({ ...d, skip: true, skipReason: 'problem' as const, skipProblem: 'priceNotNumber' as const }));
  const read = (csv: string) => csv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','));
  const all = { sizesOn: true, suppliersOn: true, expiryOn: true, counted: true, seesCost: true };

  it('a viewer who is not sent cost: "Bought for" is written as the file had it, and the owner reads it back', () => {
    const headers = ['Product', 'MRP', 'Bought for', 'Qty'];
    const rows = [['Amul Butter 500 g', '285', '252', '24'], ['Amul Dahi 400 g', 'abc', '48.50', '8']];
    const without = notOffered({ ...all, seesCost: false });
    const who = { without };
    const { map } = matchHeaders(headers, null, who);
    const hidden = hiddenColumns(headers, null, who);
    const drafts = buildDrafts(rows, map, []).map((d, i) => (i === 1 ? skip([d])[0]! : d));
    const [head, line, ...rest] = read(notImportedCsv(drafts, { columns: headings, reason: () => words.problems.priceNotNumber }, { headers, rows, map, without, hidden }));
    expect(rest).toEqual([]);
    // The file's own heading, where the cost column always was; no second, empty cost column.
    expect(head).toContain('Bought for');
    expect(head).not.toContain(headings.cost);
    expect(head!.indexOf('Bought for')).toBe(head!.indexOf(headings.price) + 1);
    expect(line![head!.indexOf('Bought for')]).toBe('48.50');
    // The owner fixes the price and uploads it: the cost is there.
    const again = matchHeaders(head!, null, { without: notOffered(all) }).map;
    expect(again.cost).toBe(head!.indexOf('Bought for'));
    expect(buildDrafts([line!], again, [])[0]).toMatchObject({ name: 'Amul Dahi 400 g', price: 'abc', cost: '48.50', stock: '8' });
  });

  it('a business that keeps no count: Qty, Reorder, Barcode, SKU and Brand come back as the file had them; a field the file never had gets no column', () => {
    const headers = ['Dish', 'Price', 'Qty', 'Reorder', 'Barcode', 'SKU', 'HSN', 'Brand'];
    const rows = [['Paneer Butter Masala', 'abc', '40', '5', '8901234567890', 'PBM-1', '996331', 'Annapurna']];
    const without = notOffered({ sizesOn: false, suppliersOn: false, expiryOn: false, counted: false, seesCost: true });
    const who = { without };
    const { map } = matchHeaders(headers, null, who);
    const [head, line] = read(notImportedCsv(skip(buildDrafts(rows, map, [])), { columns: headings, reason: () => words.problems.priceNotNumber }, { headers, rows, map, without, hidden: hiddenColumns(headers, null, who) }));
    const cell = (h: string) => line![head!.indexOf(h)];
    expect([cell('Qty'), cell('Reorder'), cell('Barcode'), cell('SKU'), cell('Brand')]).toEqual(['40', '5', '8901234567890', 'PBM-1', 'Annapurna']);
    expect(cell(headings.hsn)).toBe('996331');
    // Not offered, and not in the file: Colour, Supplier, Expiry, Batch. And no second, empty column under the app's word for the five.
    for (const f of ['colour', 'supplier', 'expiry', 'batch', 'stock', 'lowStock'] as const) expect(head, f).not.toContain(headings[f]);
    expect(new Set(head).size, 'every heading once').toBe(head!.length);
    expect(head!.filter((h) => h.trim() === '')).toEqual([]);
    // 18 columns as always, less the 4 that are not offered and not in the file.
    expect(head).toHaveLength(14);
  });

  it('a column this person gave to another field is written once, under that field', () => {
    const headers = ['Product', 'Rate', 'Bought for'];
    const rows = [['Amul Dahi 400 g', '', 'abc']];
    const without = notOffered({ ...all, seesCost: false });
    const hidden = hiddenColumns(headers, null, { without });
    expect(hidden).toEqual({ cost: 2 });
    // They said "Bought for" is the sell price.
    const map = { ...matchHeaders(headers, null, { without }).map, price: 2 };
    const [head, line] = read(notImportedCsv(skip(buildDrafts(rows, map, [])), { columns: headings, reason: () => words.problems.priceNotNumber }, { headers, rows, map, without, hidden }));
    expect(head).not.toContain('Bought for');
    expect(head).not.toContain(headings.cost);
    expect(line![head!.indexOf(headings.price)]).toBe('abc');
  });

  it('everything offered, or no file given: the file is as it was', () => {
    const headers = ['Product', 'MRP', 'Cost'];
    const rows = [['Amul Dahi 400 g', 'abc', '48']];
    const map = suggest(headers);
    const drafts = skip(buildDrafts(rows, map, []));
    const labels = { columns: headings, reason: () => words.problems.priceNotNumber };
    expect(notImportedCsv(drafts, labels, { headers, rows, map, without: [], hidden: {} })).toBe(notImportedCsv(drafts, labels));
    expect(read(notImportedCsv(drafts, labels))[0]).toHaveLength(18);
  });

  it('the screens hand the file and the one list over', () => {
    const screen = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('<ImportProductDone result={result} drafts={drafts} addStock={addStock} headers={headers} rows={rows} map={map} without={without} hidden={hidden}');
    const done = readFileSync(new URL('./ImportProductDone.tsx', import.meta.url), 'utf8');
    expect(done).toContain('{ headers, rows, map, without, hidden },');
  });
});
