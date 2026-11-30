import { describe, expect, it } from 'vitest';
import type { Product } from '../lib/api-types';
import {
  buildDrafts,
  countDrafts,
  fromRemembered,
  needingBarcode,
  notImportedCsv,
  reviewProblems,
  SAMPLE_SIZED_CSV,
  skipProblemRows,
  suggest,
  toItems,
  toRemembered,
  type ProductDraft,
} from './product-import';

/**
 * Jira GRW-770 — a new shop's whole shelf from one file: rows with the same name become one product with its sizes;
 * Brand and Colour are columns of their own; a Tally export's headers, and Hindi ones, are read without renaming.
 */
const rowsOf = (csv: string) => csv.trim().split('\n').map((l) => l.split(','));
const on = { sizesOn: true };
const names = { size: 'Size', colour: 'Colour' };

const product = (over: Partial<Product>): Product => ({
  id: 'p',
  name: 'P',
  priceMinor: '59900',
  currency: 'INR',
  stock: 0,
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

describe('which column is which', () => {
  it('reads a Tally export without renaming (AC-09): Company is the brand, Shade the colour, Purch. Rate the cost', () => {
    const headers = ['Item Name', 'Company', 'Size', 'Shade', 'EAN', 'MRP', 'Purch. Rate', 'Qty', 'Godown'];
    const map = suggest(headers);
    const read = Object.fromEntries(Object.entries(map).filter(([, i]) => i >= 0).map(([f, i]) => [headers[i], f]));
    expect(read).toEqual({ 'Item Name': 'name', Company: 'brand', Size: 'size', Shade: 'colour', EAN: 'barcode', MRP: 'price', 'Purch. Rate': 'cost', Qty: 'stock' });
    expect(Object.values(map)).not.toContain(headers.indexOf('Godown'));
  });

  it('reads Hindi headers', () => {
    const headers = ['नाम', 'ब्रांड', 'साइज़', 'रंग', 'कीमत', 'मात्रा', 'लागत'];
    const map = suggest(headers);
    expect([map.name, map.brand, map.size, map.colour, map.price, map.stock, map.cost]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('a remembered match is used for the same headers, and a field is read from one column only', () => {
    const headers = ['Item Name', 'Shade', 'MRP', 'Rate'];
    const map = fromRemembered(headers, { 'Item Name': 'name', Shade: 'colour', MRP: 'price', Rate: 'price', Gone: 'stock' });
    expect([map.name, map.colour, map.price, map.stock]).toEqual([0, 1, 2, -1]);
    expect(toRemembered(headers, map)).toEqual({ 'Item Name': 'name', Shade: 'colour', MRP: 'price' });
  });
});

describe('a new product with sizes and colours (AC-01, AC-02)', () => {
  const [headers, ...body] = rowsOf(SAMPLE_SIZED_CSV);
  const map = suggest(headers!);
  const drafts = buildDrafts(body, map, []);

  it('the sample file has no problems once sizes are on', () => {
    expect(reviewProblems(drafts, [], on)).toEqual([null, null, null, null, null]);
    expect(countDrafts(drafts, reviewProblems(drafts, [], on))).toMatchObject({ create: 2, update: 0, sizes: 4 });
  });

  it('becomes ONE product with its options and four sizes, and the plain racket as before', () => {
    const items = toItems(drafts, false, names);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      mode: 'create',
      row: 1,
      name: 'Badminton Shoes',
      priceMinor: 199900,
      costMinor: 124000,
      brand: 'Yonex',
      categoryName: 'Shoes',
      gstRateBp: 1200,
      hsn: '64041190',
      lowStockAt: 2,
      axes: ['Size', 'Colour'],
      sizes: [
        { row: 1, option1: '7', option2: 'White', priceMinor: 199900, costMinor: 124000, sku: 'SHO-7W', barcode: '8909876543201', stock: 5 },
        { row: 2, option1: '8', option2: 'White', priceMinor: 199900, costMinor: 124000, sku: 'SHO-8W', barcode: '8909876543202', stock: 3 },
        { row: 3, option1: '8', option2: 'Black', priceMinor: 209900, costMinor: 130000, sku: 'SHO-8B', barcode: '8909876543203', stock: 2 },
        { row: 4, option1: '9', option2: 'Black', priceMinor: 209900, costMinor: 130000, sku: 'SHO-9B', stock: 0 },
      ],
    });
    expect(items[1]).toMatchObject({ mode: 'create', name: 'Yonex Racket', brand: 'Yonex', barcode: '8901234567890', stock: 16 });
  });

  it('counts what will need a barcode: the black size 9, and nothing that has one', () => {
    expect(needingBarcode(drafts)).toBe(1);
  });

  it('a size with no price of its own sells at the first row’s', () => {
    const d = buildDrafts([['Cap', 'Free', '299'], ['Cap', 'Kids', '']], suggest(['Name', 'Size', 'Price']), []);
    expect(reviewProblems(d, [], on)).toEqual([null, null]);
    expect(toItems(d, false, names)[0]!.sizes).toEqual([
      { row: 1, option1: 'Free', priceMinor: 29900 },
      { row: 2, option1: 'Kids' },
    ]);
  });

  it('a Size cell like "8 / White" with no Colour column is the size and the colour', () => {
    const d = buildDrafts([['Shoe', '8 / White', '999']], suggest(['Name', 'Size', 'Price']), []);
    expect([d[0]!.size, d[0]!.colour]).toEqual(['8', 'White']);
  });
});

describe('what the review refuses', () => {
  const m = suggest(['Name', 'Brand', 'Size', 'Colour', 'Price']);

  it('a group mixing sized and plain rows refuses every row of it (AC-05, BR-01)', () => {
    const d = buildDrafts([['Cap', '', 'Free', '', '299'], ['Cap', '', '', '', '299']], m, []);
    expect(reviewProblems(d, [], on)).toEqual(['mixedSizes', 'mixedSizes']);
  });

  it('a product sold in size AND colour needs both on every row', () => {
    const d = buildDrafts([['Tee', '', 'S', 'Red', '499'], ['Tee', '', 'M', '', '499']], m, []);
    expect(reviewProblems(d, [], on)).toEqual([null, 'needsBoth']);
  });

  it('a later row that says a different brand is flagged, not silently ignored (FR-03)', () => {
    const d = buildDrafts([['Tee', 'Nivia', 'S', '', '499'], ['Tee', 'Puma', 'M', '', '499'], ['Tee', '', 'L', '', '499']], m, []);
    expect(reviewProblems(d, [], on)).toEqual([null, 'differs', null]);
  });

  it('the same size twice is a repeat, and a size row where sizes are off says so', () => {
    const d = buildDrafts([['Tee', '', 'S', '', '499'], ['Tee', '', 's', '', '499']], m, []);
    expect(d[1]!.skipReason).toBe('repeat');
    expect(reviewProblems(buildDrafts([['Tee', '', 'S', '', '499']], m, []), [], { sizesOn: false })).toEqual(['sizeNewProduct']);
  });

  it('a size’s barcode another product holds is caught before anything is sent', () => {
    const held = product({ id: 'racket', name: 'Racket', barcode: '8901234567890' });
    const d = buildDrafts([['Tee', '', 'S', '', '499']], m, [held]);
    d[0]!.barcode = '8901234567890';
    expect(reviewProblems(d, [held], on)).toEqual(['barcodeTaken']);
  });
});

describe('a bad row does not stop the good ones (AC-04, FR-08)', () => {
  it('"Skip rows with problems" sets them aside with their problem, and they download as a CSV with a Problem column', () => {
    const m = suggest(['Product name', 'Price', 'Barcode']);
    const drafts = buildDrafts([['Grip', '99', ''], ['Tape', '-5', ''], ['Band', '', '']], m, []);
    const problems = reviewProblems(drafts, [], on);
    expect(problems).toEqual([null, null, 'needsPrice']);
    const after = skipProblemRows(drafts, problems);
    expect(after.map((d) => [d.skip, d.skipReason, d.skipProblem])).toEqual([
      [false, null, undefined],
      [true, 'negativePrice', undefined],
      [true, 'problem', 'needsPrice'],
    ]);
    expect(toItems(after)).toHaveLength(1);
    const csv = notImportedCsv(after, {
      columns: { row: 'Row', name: 'Product name', brand: 'Brand', size: 'Size', colour: 'Colour', price: 'Price', stock: 'Stock', barcode: 'Barcode', sku: 'SKU', category: 'Category', gst: 'GST %', hsn: 'HSN', cost: 'Cost', lowStock: 'Low stock', problem: 'Problem' },
      reason: (d: ProductDraft) => (d.skipProblem === 'needsPrice' ? 'Needs a sell price' : 'Negative price'),
    });
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Row,Product name,Brand,Category,Size,Colour,Barcode,SKU,Price,Cost,Stock,GST %,HSN,Low stock,Problem');
    expect(lines.slice(1)).toEqual(['2,Tape,,,,,,,-5,,,,,,Negative price', '3,Band,,,,,,,,,,,,,Needs a sell price']);
  });

  it('a cell that a spreadsheet would run as a formula is written as text', () => {
    const d = buildDrafts([['=HYPERLINK("x")', '', '']], suggest(['Product name', 'Price', 'Barcode']), []);
    d[0]!.skip = true;
    d[0]!.skipReason = 'owner';
    const csv = notImportedCsv(d, { columns: { row: 'Row', name: 'N', brand: 'B', size: 'S', colour: 'C', price: 'P', stock: 'St', barcode: 'Bc', sku: 'Sk', category: 'Ca', gst: 'G', hsn: 'H', cost: 'Co', lowStock: 'L', problem: 'Pr' }, reason: () => 'x' });
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('a product already on the shelf with sizes (AC-03)', () => {
  const jersey = product({ id: 'jersey', name: 'Team Jersey', optionAxes: [{ name: 'Size', values: ['S', 'M'] }], variantCount: 2 });
  const m = suggest(['Product name', 'Brand', 'Size', 'Price', 'Stock', 'Barcode']);

  it('its rows go as one correction: a new size opens with its count, an existing one gets what arrived when the owner adds', () => {
    const d = buildDrafts([['Team Jersey', 'Nivia', 'M', '', '2', '8904567000012'], ['Team Jersey', '', 'L', '649', '7', '']], m, [jersey]);
    expect(reviewProblems(d, [jersey], { addStock: true, sizesOn: true })).toEqual([null, null]);
    expect(toItems(d, true, names)).toEqual([
      {
        mode: 'update',
        row: 1,
        existingId: 'jersey',
        brand: 'Nivia',
        sizes: [
          { row: 1, option1: 'M', barcode: '8904567000012', stock: 2, addStock: 2 },
          { row: 2, option1: 'L', priceMinor: 64900, stock: 7, addStock: 7 },
        ],
      },
    ]);
  });

  it('a colour-first product takes the colour as its first option', () => {
    const tee = product({ id: 'tee', name: 'Tee', optionAxes: [{ name: 'Colour', values: ['Red'] }, { name: 'Size', values: ['S'] }], variantCount: 1 });
    const d = buildDrafts([['Tee', '', 'S', '', '1', '']], m, [tee]);
    d[0]!.colour = 'Red';
    expect(toItems(d, false, names)[0]!.sizes).toEqual([{ row: 1, option1: 'Red', option2: 'S', stock: 1 }]);
  });
});
