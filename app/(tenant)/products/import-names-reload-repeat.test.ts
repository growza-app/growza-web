import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ShelfSize } from '../lib/api-types';
import { ImportProductReview } from './ImportProductReview';
import { keepFileSend, newFileSend, planSend, readFileSend } from './import-once';
import * as importRows from './product-import';
import { buildDrafts, changesNothing, codeHolder, costChange, countDrafts, hasStockToChoose, isNewSizeRow, newSizeStock, onShelfNow, reviewProblems, rowLoss, rowNote, stockNotApplied, stockToAdd, suggest, type ProductDraft } from './product-import';

/**
 * Code review 2026-12-29, twelfth pass — three faults and two small ones in the import review.
 *
 * 1. HIGH. The file's id is kept BEFORE the send. Reload (or close and open the dialog) while Import still runs: the id was
 *    read back as "answered", so changed rows went under a NEW id without the shelf read first — Football 14 → 18, Stick 6 → 12.
 *    An id that is still in storage never got an answer the person saw: it is read back as "not sure".
 * 2. MEDIUM. "Amul Butter 500 g" against "Amul Butter 500g", "T-Shirt" against "T Shirt" with the same barcode were each "a
 *    product of another name": 300 rows, 300 taps. Names are compared by their letters and digits, the row's own size and
 *    colour may follow, and one button says "Update all N" for the names that still differ.
 * 3. MEDIUM. A row with a WRONG barcode took the place of the right product's row, which was then left out as "already in the
 *    file above". A row the file names otherwise does not count as the product's row, in either order.
 * 4. The summary said "N already on your shelf, will be updated" of rows that change nothing.
 * 5. One key press in a review of 2,500 size rows read the size list about 11 times per row.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Nivia Football Size 5', priceMinor: '64900', currency: 'INR', stock: 14, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const omtex = product({ id: 'omtex', name: 'Omtex Wrist Band', priceMinor: '15000', stock: 6, barcode: '8907654321098' });
const HEAD = ['Product name', 'Price', 'Stock', 'Barcode'];
const read = (rows: string[][], shelf: Product[], head = HEAD) => buildDrafts(rows, suggest(head), shelf);
const src = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const say = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products.import' });
const review = (drafts: ProductDraft[], shelf: Product[], over: object = {}, locale: 'en' | 'hi' = 'en') =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC',
      children: createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf, categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, sizesOn: true, onBack: () => {}, onImported: () => {}, ...over }) as ReactElement,
    }),
  );

describe('1 — an id that is still in storage never got an answer', () => {
  const store = () => {
    const kept = new Map<string, string>();
    return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  };
  const T0 = Date.UTC(2026, 11, 29, 16, 40, 0);
  const sent = JSON.stringify({ branchId: 'loc', items: [{ mode: 'update', row: 1, existingId: 'p1', addStock: 4 }, { mode: 'update', row: 2, existingId: 'stick', addStock: 6 }] });
  const changed = sent.replace('"addStock":4', '"addStock":5');

  it('the page is reloaded WHILE Import still runs, before any answer: changed rows read the shelf first', () => {
    const s = store();
    const file = newFileSend();
    const first = planSend(file, sent, T0);
    // What Import does before the request leaves; no answer comes to this page.
    keepFileSend(s, 'loc', file);
    const back = readFileSend(s, 'loc', T0 + 4_000);
    expect(back.unsure).toBe(true);
    expect(planSend(back, changed, T0 + 4_000)).toEqual({ send: false });
    // The same rows go under the same id, so the API gives the first answer (or says it is still being saved).
    expect(planSend(readFileSend(s, 'loc', T0 + 4_000), sent, T0 + 4_000)).toEqual(first);
  });

  it('whatever the flag said when it was kept, it is read back as "not sure"', () => {
    const s = store();
    s.setItem('growza.importSent.loc', JSON.stringify([{ key: 'k-1', body: '9:abc', file: '9:abc', unsure: false, saving: false, since: T0, person: null }]));
    expect(readFileSend(s, 'loc', T0 + 1_000)).toMatchObject({ key: 'k-1', body: '9:abc', unsure: true, saving: false, since: T0 });
  });

  it('Import keeps the id before it sends; an answer that comes after the dialog is closed does not take the kept id away', () => {
    const review = src('./ImportProductReview.tsx');
    const apply = review.slice(review.indexOf('const plan = planSend('), review.indexOf('await api.importProducts('));
    expect(apply).toContain('onSentChange?.();');
    // Closed while Import runs: nobody saw the answer, so the dialog that opens next still reads the id as "not sure".
    expect(review).toMatch(/const alive = useRef\(true\);/);
    expect(review).toMatch(/return \(\) => \{\s*alive\.current = false;\s*\};/);
    expect(review.match(/if \(alive\.current\) onSentChange\?\.\(\);/g)?.length).toBe(2);
  });
});

describe('2 — a name is compared by its letters and digits, and only the size the row itself gives may follow it', () => {
  const on = (name: string) => [product({ id: 'x', name, barcode: '8901262010016' })];
  const problems = (inFile: string, onShelf: string, head = HEAD, more: string[] = []) => {
    const rows = read([[inFile, '60', '2', '8901262010016', ...more]], on(onShelf), head);
    expect(rows[0]!.existing?.id, `${inFile} is matched by its barcode`).toBe('x');
    return reviewProblems(rows, on(onShelf), { addStock: true, sizesOn: true });
  };

  it('spaces, hyphens, dots and capitals do not make another name, in any script', () => {
    const same: [string, string][] = [
      ['Amul Butter 500 g', 'Amul Butter 500g'],
      ['T-Shirt', 'T Shirt'],
      ['t shirt', 'TSHIRT'],
      ['Parle-G Gold 1 kg.', 'Parle G Gold 1kg'],
      ['अमूल  बटर-500 ग्राम', 'अमूल बटर 500ग्राम'],
      // One letter written two ways (é as one sign, and as e with its accent): Unicode NFC makes them one.
      ['Cafe\u0301 Latte', 'Caf\u00e9 Latte'],
    ];
    for (const [inFile, onShelf] of same) expect(problems(inFile, onShelf), `${inFile} / ${onShelf}`).toEqual([null]);
  });

  it('the size or the colour of the row itself may stand after the name, on either side', () => {
    const cells = ['Product name', 'Price', 'Stock', 'Barcode', 'Size', 'Colour'];
    const same: [string, string, string, string][] = [
      ['School Shirt 32', 'School Shirt', '32', ''],
      ['School Shirt', 'School Shirt 32', '32', ''],
      ['Polo T-Shirt XL Navy', 'Polo T Shirt', 'XL', 'Navy'],
      ['Canvas Shoe White', 'Canvas Shoe', '', 'White'],
    ];
    for (const [inFile, onShelf, size, colour] of same) expect(problems(inFile, onShelf, cells, [size, colour]), `${inFile} / ${onShelf}`).not.toEqual(['codeOnOther']);
  });

  it('another name is still asked about', () => {
    const other: [string, string][] = [
      ['Vector X Ankle Support', 'Omtex Wrist Band'],
      ['School Trouser 32', 'School Shirt 32'],
      ['Amul Butter 100g', 'Amul Butter 500g'],
      ['School Shirt Blazer', 'School Shirt'],
      ['Pencil', 'Pen'],
      // A wrong barcode is most likely between neighbours of one sheet (review, 29 Dec 2026): no size cell, so it is asked.
      ['Pepsi 2 L', 'Pepsi'],
      ['Coke 2', 'Coke'],
      ['School Shirt 32', 'School Shirt'],
      ['Polo T-Shirt XL', 'Polo T Shirt'],
      ['Racket 3 Pro', 'Racket'],
      // The point of a number is not a space: 1.5 is not 15.
      ['Pepsi 1.5 L', 'Pepsi 15 L'],
      ['Cable 2.5 mm', 'Cable 25 mm'],
      ['Vector X 2 Ankle Support', 'Vector X'],
    ];
    for (const [inFile, onShelf] of other) expect(problems(inFile, onShelf), `${inFile} / ${onShelf}`).toEqual(['codeOnOther']);
  });

  describe('one button for the names that still differ', () => {
    const shelf = [omtex, product({ id: 'b', name: 'Cosco Shuttle', barcode: '8900000000017' }), product({ id: 'c', name: 'Yonex Grip', barcode: '8900000000024' })];
    const rows = read([['Vector X Ankle Support', '420', '4', '8907654321098'], ['Li-Ning Shuttle Tube', '560', '2', '8900000000017'], ['Grip Tape Pro', '90', '1', '8900000000024'], ['Nivia Football Size 5', '700', '1', '']], shelf);
    const found = reviewProblems(rows, shelf, { addStock: false, sizesOn: true });

    it('"Update all 3 rows that have another name": each of them becomes a correction of the product whose code it carries', () => {
      expect(found).toEqual(['codeOnOther', 'codeOnOther', 'codeOnOther', null]);
      const said = importRows.updateNamedRows(rows, found);
      expect(said.map((d) => d.sameAs)).toEqual(['omtex', 'b', 'c', undefined]);
      expect(reviewProblems(said, shelf, { addStock: false, sizesOn: true })).toEqual([null, null, null, null]);
      // A row with another problem is not touched.
      expect(importRows.updateNamedRows(rows, ['needsPrice', null, null, null]).map((d) => d.sameAs)).toEqual([undefined, undefined, undefined, undefined]);
    });

    it('the review draws it once, for two rows or more; and its words are in Hindi', () => {
      const html = review(rows, shelf);
      expect(html.match(/Update all 3 rows that have another name/g)?.length).toBe(1);
      expect(review(rows.slice(0, 1), shelf)).not.toContain('Update all');
      expect(src('./ImportProductReview.tsx')).toContain('setDrafts((prev) => updateNamedRows(prev, problems))');
      expect(say('hi')('updateAllNamed', { count: 3 })).toBe('दूसरे नाम वाली सभी 3 पंक्तियाँ अपडेट करें');
      expect(say('hi')('updateAllNamed', { count: 3 })).not.toMatch(/[A-Za-z]/);
      // A long label wraps on a phone: a button's own rule is one line.
      expect(src('../styles/47-price-list-import.css')).toMatch(/\.import-change\.rv-same-all \{[^}]*white-space: normal;/);
    });
  });
});

describe('3 — a row with a wrong barcode does not take the place of the right product\u2019s row', () => {
  const shelf = [omtex];
  const wrong = ['Vector X Ankle Support', '420', '4', '8907654321098'];
  const right = ['Omtex Wrist Band', '160', '2', '8907654321098'];

  it('the wrong row first: the right row is still read, and only the wrong one is asked about', () => {
    const rows = read([wrong, right], shelf);
    expect(rows.map((d) => [d.skip, d.skipReason])).toEqual([[false, null], [false, null]]);
    expect(reviewProblems(rows, shelf, true)).toEqual(['codeOnOther', null]);
  });

  it('the right row first: the wrong row is not "already in the file above"; it is asked about', () => {
    const rows = read([right, wrong], shelf);
    expect(rows.map((d) => [d.skip, d.skipReason])).toEqual([[false, null], [false, null]]);
    expect(reviewProblems(rows, shelf, true)).toEqual([null, 'codeOnOther']);
  });

  it('once the person says the wrong row IS that product, the product is in the file twice, and the later row says so', () => {
    const rows = read([wrong, right], shelf).map((d, i) => (i === 0 ? { ...d, sameAs: 'omtex' } : d));
    expect(reviewProblems(rows, shelf, true)).toEqual([null, 'twice']);
  });

  it('a true repeat (the same product, the same name) is still set aside', () => {
    const rows = read([right, ['omtex wrist-band', '170', '1', '8907654321098'], right], shelf);
    expect(rows.map((d) => d.skipReason)).toEqual([null, 'repeat', 'repeat']);
  });
});

describe('4 — the summary does not say "will be updated" of products that change nothing', () => {
  const same = product({ id: 'same', name: 'Cosco Shuttle Box', priceMinor: '54000', stock: 10, barcode: '8900000000017' });
  const also = product({ id: 'also', name: 'Yonex Grip', priceMinor: '9000', stock: 3 });
  const shelf = [same, also, omtex];
  const rows = read([['Cosco Shuttle Box', '540', '10', '8900000000017'], ['Yonex Grip', '90', '', ''], ['Omtex Wrist Band', '160', '2', ''], ['SG Cricket Ball', '350', '12', '']], shelf);

  it('counts the products that change nothing apart from the ones that change', () => {
    const problems = reviewProblems(rows, shelf, { addStock: false, sizesOn: true });
    expect(countDrafts(rows, problems)).toMatchObject({ create: 1, update: 3, same: 2 });
    // "Add to stock" with pieces in the row is a change.
    expect(countDrafts(rows, reviewProblems(rows, shelf, { addStock: true, sizesOn: true }), [], true)).toMatchObject({ update: 3, same: 1 });
  });

  it('says each number once', () => {
    expect(review(rows, shelf)).toContain('1 new product · 1 already on your shelf, will be updated · 2 already on your shelf, nothing changes');
    expect(review(rows.slice(0, 2), shelf)).toContain('No new products · 2 already on your shelf, nothing changes');
    expect(review(rows.slice(0, 2), shelf)).not.toContain('will be updated');
    // Nothing unchanged: the line as it was.
    expect(review(rows.slice(2), shelf)).toContain('1 new product · 1 already on your shelf, will be updated');
    expect(review(rows.slice(2), shelf)).not.toContain('nothing changes');
  });

  it('in Hindi, and for a kitchen in its own words', () => {
    expect(say('hi')('summarySame', { create: 1, update: 1, same: 2 })).toBe('1 नया प्रोडक्ट · 1 आपकी शेल्फ़ पर पहले से है, उसे अपडेट किया जाएगा · 2 शेल्फ़ पर पहले से हैं, उनमें कुछ नहीं बदलेगा');
    expect(say('hi')('summarySame', { create: 0, update: 0, same: 1 })).toBe('कोई नया प्रोडक्ट नहीं · 1 शेल्फ़ पर पहले से है, उसमें कुछ नहीं बदलेगा');
    expect(say('en')('summarySameUncounted', { create: 2, update: 0, same: 3 })).toBe('2 new dishes · 3 already on your menu, nothing changes');
    expect(say('hi')('summarySameUncounted', { create: 0, update: 2, same: 1 })).toBe('कोई नई डिश नहीं · 2 आपके मेन्यू में पहले से हैं, उन्हें अपडेट किया जाएगा · 1 मेन्यू में पहले से है, उसमें कुछ नहीं बदलेगा');
    expect(src('./ImportProductReview.tsx')).toContain("counts.same > 0 ? 'summarySame' : 'summary'");
  });
});

describe('5 — a review of 2,500 size rows does not read the whole size list for each row', () => {
  const shelf: Product[] = [];
  const list: ShelfSize[] = [];
  const cells: string[][] = [];
  for (let p = 0; p < 50; p++) {
    const values = Array.from({ length: 50 }, (_, i) => String(20 + i));
    shelf.push(product({ id: `p${p}`, name: `School Shirt ${p}`, priceMinor: '45000', costMinor: '30000', stock: 100, variantCount: 50, optionAxes: [{ name: 'Size', values }] }));
    for (const v of values) {
      list.push({ id: `v${p}-${v}`, productId: `p${p}`, option1: v, option2: null, active: true, sku: null, barcode: `89${String(p).padStart(2, '0')}${v}`, priceMinor: '45000', costMinor: '30000', stock: 2 });
      cells.push([`School Shirt ${p}`, v, '460', '310', '3']);
    }
  }
  /** The size list, counting every whole read of it (`find`, `some`, `filter`, and a loop over it). */
  const counting = () => {
    const sizes = [...list];
    const reads = { n: 0 };
    for (const name of ['find', 'some', 'filter', 'findIndex', 'forEach', 'map'] as const) {
      const real = sizes[name] as (...args: unknown[]) => unknown;
      Object.defineProperty(sizes, name, { value: (...args: unknown[]) => { reads.n += 1; return real.apply(sizes, args); } });
    }
    const loop = sizes[Symbol.iterator].bind(sizes);
    Object.defineProperty(sizes, Symbol.iterator, { value: () => { reads.n += 1; return loop(); } });
    return { sizes: sizes as readonly ShelfSize[], reads };
  };
  const drafts = buildDrafts(cells, suggest(['Product name', 'Size', 'Price', 'Bought for', 'Stock']), shelf);

  it('what a row asks of the size list is looked up, not searched: a handful of reads for 2,500 rows, not thousands', () => {
    const { sizes, reads } = counting();
    expect(drafts).toHaveLength(2500);
    for (const d of drafts) {
      isNewSizeRow(d, sizes); onShelfNow(d, sizes); costChange(d, sizes); rowLoss(d, sizes); rowNote(d, true, sizes); changesNothing(d, sizes, true); codeHolder(d, shelf, sizes);
    }
    stockNotApplied(drafts, true, sizes); stockToAdd(drafts, sizes); newSizeStock(drafts, sizes); hasStockToChoose(drafts, sizes);
    countDrafts(drafts, reviewProblems(drafts, shelf, { addStock: true, sizesOn: true, sizes }), sizes, true);
    expect(reads.n).toBeLessThan(10);
  });

  it('and the answers are the ones the search gave', () => {
    const d = drafts[1234]!;
    expect(onShelfNow(d, list)).toEqual({ kind: 'size', priceMinor: 45000, costMinor: 30000, stock: 2 });
    expect(isNewSizeRow(d, list)).toBe(false);
    expect(isNewSizeRow({ ...d, size: '99' }, list)).toBe(true);
    // Before the sizes are read, the product's own values say what is there.
    expect(isNewSizeRow({ ...d, size: '99' }, [])).toBe(true);
    expect(isNewSizeRow(d, [])).toBe(false);
    // A code that a size holds is named with its product and its size; the size's own row is not "another".
    expect(codeHolder({ ...d, barcode: '890020' }, shelf, list)).toEqual({ field: 'barcode', name: 'School Shirt 0, 20', same: false });
    expect(codeHolder({ ...d, barcode: list[1234]!.barcode! }, shelf, list)).toBeNull();
    // A list that is read again (another array) is indexed again.
    const moved = list.map((v) => (v.id === list[1234]!.id ? { ...v, stock: 9 } : v));
    expect(onShelfNow(d, moved)?.stock).toBe(9);
  });
});
