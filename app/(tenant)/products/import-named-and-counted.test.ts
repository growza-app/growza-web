import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ShelfSize } from '../lib/api-types';
import { ImportProductReview } from './ImportProductReview';
import { afterSend, FILE_SEND_PREFIX, keepFileSend, newFileSend, planSend, readFileSend } from './import-once';
import { buildDrafts, changesNothing, codeHolder, onShelfNow, problemField, rematch, reviewProblems, suggest, toItems, type ProductDraft } from './product-import';

/**
 * Black-box QA of the import, 2026-12-29 (second round) — four things the tester saw twice.
 *
 * 1. A row whose BARCODE is on another product changed that product, and the review did not name it: "Vector X Ankle Support",
 *    ₹420, with the barcode of Omtex Wrist Band (₹150). The review said "On your shelf at ₹150 — will be updated"; Import made
 *    Omtex ₹420 with 4 more, and "Vector X" was nowhere. The row now says whose barcode it is and does not go in as it stands:
 *    the person presses "Update Omtex Wrist Band", or skips the row. A size's barcode is named the same way.
 * 2. The answer lost, the page RELOADED, the same file again with "Add to stock": counted twice (16 → 26 → 36). The file's
 *    request id lived in memory only. It is kept over a reload for 10 minutes (an id, a print of what was sent, the time: no
 *    name and no number of the shop), and goes at sign-out.
 * 3. The review did not say how many are on the shelf now. It does: "6 on your shelf now", and "→ 12" with "Add to stock".
 * 4. A row that changes nothing said "will be updated"; and the choice boxes of "Match your columns" had no arrow, and cut
 *    their text at 1440px.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Nivia Football Size 5', priceMinor: '64900', currency: 'INR', stock: 6, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const omtex = product({ id: 'omtex', name: 'Omtex Wrist Band', priceMinor: '15000', stock: 6, barcode: '8907654321098', sku: 'OMX-WB' });
const football = product({});
const shoe = product({ id: 'shoe', name: 'Canvas Shoe', priceMinor: '219900', stock: 7, variantCount: 2, optionAxes: [{ name: 'Size', values: ['8', '9'] }, { name: 'Colour', values: ['White'] }] });
const size = (option1: string, over: Partial<ShelfSize> = {}): ShelfSize => ({ id: `v${option1}`, productId: 'shoe', option1, option2: 'White', active: true, sku: null, barcode: null, priceMinor: '219900', costMinor: null, ...over });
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

describe('1 — a row whose barcode is on a product with another name', () => {
  const rows = read([['Vector X Ankle Support', '420', '4', '8907654321098']], [omtex, football]);

  it('is read as that product (the barcode is the surest match), and is a problem until the person says so', () => {
    expect(rows[0]!.existing?.id).toBe('omtex');
    expect(reviewProblems(rows, [omtex, football], { addStock: true, sizesOn: true })).toEqual(['codeOnOther']);
    expect(problemField('codeOnOther')).toBe('barcode');
    expect(codeHolder(rows[0]!, [omtex, football], [])).toEqual({ field: 'barcode', name: 'Omtex Wrist Band', same: true });
  });

  it('"Update Omtex Wrist Band" is the person\u2019s word for it: then the row is a correction of Omtex, and says whose', () => {
    const said = rows.map((d) => ({ ...d, sameAs: 'omtex' }));
    expect(reviewProblems(said, [omtex, football], { addStock: true, sizesOn: true })).toEqual([null]);
    expect(toItems(said, true)).toEqual([{ mode: 'update', row: 1, existingId: 'omtex', priceMinor: 42000, barcode: '8907654321098', addStock: 4 }]);
    // Read again, the word holds for the same product; a barcode that is another product's now asks again.
    expect(reviewProblems(rematch(said, [omtex, football]), [omtex, football], true)).toEqual([null]);
    const moved = [{ ...omtex, barcode: null }, { ...football, barcode: '8907654321098' }];
    expect(reviewProblems(rematch(said, moved), moved, true)).toEqual(['codeOnOther']);
  });

  it('the same name (in other letters, with spaces), or no name in the file, is that product without a question', () => {
    for (const name of ['omtex  wrist band ', 'OMTEX WRIST BAND', '']) {
      const same = read([[name, '160', '2', '8907654321098']], [omtex]);
      expect(reviewProblems(same, [omtex], true), name).toEqual([null]);
    }
  });

  it('a SKU that is on a product with another name asks the same', () => {
    const bySku = read([['Vector X Ankle Support', '420', '4', 'omx-wb']], [omtex], ['Product name', 'Price', 'Stock', 'SKU']);
    expect(reviewProblems(bySku, [omtex], true)).toEqual(['codeOnOther']);
    expect(codeHolder(bySku[0]!, [omtex], [])).toEqual({ field: 'sku', name: 'Omtex Wrist Band', same: true });
    expect(problemField('codeOnOther', bySku[0]!)).toBe('sku');
  });

  it('a barcode that is on a SIZE is named with its product and its size', () => {
    const sizes = [size('8'), size('9', { barcode: '8901111222233' })];
    const taken = read([['Vector X Ankle Support', '420', '4', '8901111222233']], [shoe]);
    expect(reviewProblems(taken, [shoe], { addStock: false, sizesOn: true, sizes })).toEqual(['barcodeTaken']);
    expect(codeHolder(taken[0]!, [shoe], sizes)).toEqual({ field: 'barcode', name: 'Canvas Shoe, 9 / White', same: false });
    // The size's own row is not "another": nothing is named.
    const own = read([['Canvas Shoe', '9', 'White', '2299', '8901111222233']], [shoe], ['Product name', 'Size', 'Colour', 'Price', 'Barcode']);
    expect(reviewProblems(own, [shoe], { addStock: false, sizesOn: true, sizes })).toEqual([null]);
    expect(codeHolder(own[0]!, [shoe], sizes)).toBeNull();
  });

  it('the review says whose barcode it is, offers "Update Omtex Wrist Band" and Skip, and Import waits', () => {
    const html = review(rows, [omtex, football]);
    expect(html).toContain('This barcode is on Omtex Wrist Band. Update Omtex Wrist Band with this row, or skip the row.');
    expect(html).toMatch(/<button type="button" class="btn btn-ghost rv-same">Update Omtex Wrist Band<\/button>/);
    expect(html).toMatch(/<button type="button" class="btn btn-ghost rv-skip">Skip<\/button>/);
    expect(html).not.toContain('will be updated</span>');
    expect(html).toMatch(/<button type="button" class="btn">Fix 1 row first<\/button>/);
    expect(src('./ImportProductReview.tsx')).toContain('update(i, { sameAs: d.existing!.id });');
  });

  it('once said, the row is named for what it does: "Updates Omtex Wrist Band"', () => {
    const html = review(rows.map((d) => ({ ...d, sameAs: 'omtex' })), [omtex, football]);
    expect(html).toContain('Updates Omtex Wrist Band');
    expect(html).toContain('On your shelf at ₹150 — will be updated');
    expect(html).toMatch(/<button type="button" class="btn">Import 1 product<\/button>/);
  });

  it('a barcode on a size, or on another product of the shelf, says whose it is under the cell', () => {
    const sizes = [size('8'), size('9', { barcode: '8901111222233' })];
    const html = review(read([['Vector X Ankle Support', '420', '4', '8901111222233']], [shoe]), [shoe], { sizes });
    expect(html).toContain('This barcode is on Canvas Shoe, 9 / White. Change it, or skip the row.');
  });

  it('in Hindi too, and a row set aside for it says why in words without a name', () => {
    const t = say('hi');
    for (const text of [t('codeOnBarcode', { name: '' }), t('codeOnSku', { name: '' }), t('codeOnDecide', { name: '' }), t('codeOnChange'), t('updateThat', { name: '' }), t('updatesOther', { name: '' }), t('problems.codeOnOther')]) {
      // "SKU" is written so in Hindi on every screen.
      expect(text.replace('SKU', ''), text).not.toMatch(/[A-Za-z]{2,}/);
    }
    expect(say('en')('problems.codeOnOther')).toBe('Its barcode or SKU is on a product with another name');
  });
});

describe('2 — the file\u2019s request id is kept over a reload, for 10 minutes', () => {
  const store = () => {
    const kept = new Map<string, string>();
    // As a browser's storage, it lists its keys: that is how what is too old is found, of any branch.
    const s: Record<string, unknown> = {};
    return Object.assign(s, {
      kept,
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => { kept.set(k, v); s[k] = v; },
      removeItem: (k: string) => { kept.delete(k); delete s[k]; },
    });
  };
  const T0 = Date.UTC(2026, 11, 29, 12, 15, 0);
  const body = JSON.stringify({ branchId: 'loc', items: [{ mode: 'update', row: 1, existingId: 'p1', addStock: 10, name: 'Nivia Football Size 5' }] });

  it('the answer is lost, the page is reloaded, the same file is sent: the SAME id goes, and the API answers it as saved', () => {
    const s = store();
    const file = newFileSend();
    const first = planSend(file, body, T0);
    keepFileSend(s, 'loc', file);
    afterSend(file, 'noAnswer');
    keepFileSend(s, 'loc', file);
    // The reload: memory is gone, the device's storage is not.
    const after = readFileSend(s, 'loc', T0 + 3 * 60_000);
    expect(planSend(after, body, T0 + 3 * 60_000)).toEqual(first);
    // Rows that are not what was sent are not sent under it: the shelf is read first.
    expect(planSend(readFileSend(s, 'loc', T0 + 60_000), body.replace('10', '11'), T0 + 60_000)).toEqual({ send: false });
  });

  it('what is kept names nothing of the shop: an id, a print of what was sent, the time', () => {
    const s = store();
    const file = newFileSend();
    planSend(file, body, T0);
    afterSend(file, 'noAnswer');
    keepFileSend(s, 'loc', file);
    expect([...s.kept.keys()]).toEqual([`${FILE_SEND_PREFIX}loc`]);
    const raw = s.kept.get(`${FILE_SEND_PREFIX}loc`)!;
    expect(raw).not.toMatch(/Nivia|Football|addStock|existingId|items/);
    expect(Object.keys(JSON.parse(raw)[0]).sort()).toEqual(['answered', 'body', 'file', 'key', 'person', 'saving', 'since', 'unsure']);
    expect(file.body).not.toContain('Nivia');
  });

  it('after 10 minutes, with a clock put back, for another branch, or when nothing is open, a new slot is given', () => {
    const s = store();
    const file = newFileSend();
    planSend(file, body, T0);
    afterSend(file, 'noAnswer');
    keepFileSend(s, 'loc', file);
    expect(readFileSend(s, 'loc', T0 + 10 * 60_000)).toEqual(newFileSend());
    expect(s.kept.size).toBe(0);
    keepFileSend(s, 'loc', file);
    expect(readFileSend(s, 'loc', T0 - 1)).toEqual(newFileSend());
    keepFileSend(s, 'loc', file);
    expect(readFileSend(s, 'other-branch', T0 + 1)).toEqual(newFileSend());
    expect(readFileSend(s, 'loc', T0 + 1)).toMatchObject({ key: file.key, unsure: true });
  });

  it('an answer (saved or refused) ends it: nothing stays in storage', () => {
    const s = store();
    const file = newFileSend();
    planSend(file, body, T0);
    keepFileSend(s, 'loc', file);
    expect(s.kept.size).toBe(1);
    afterSend(file, 'saved');
    keepFileSend(s, 'loc', file);
    expect(s.kept.size).toBe(0);
  });

  it('storage that is shut, or holds something else, never stops an import', () => {
    const shut = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(readFileSend(shut, 'loc', T0)).toEqual(newFileSend());
    expect(() => keepFileSend(shut, 'loc', { ...newFileSend(), key: 'k', body: 'b', since: T0 })).not.toThrow();
    const s = store();
    for (const junk of ['not json', '{"key":5}', '[{"key":"k","body":"b","file":"f","since":"soon","unsure":true,"saving":false}]', 'null']) {
      s.kept.set(`${FILE_SEND_PREFIX}loc`, junk);
      expect(readFileSend(s, 'loc', T0), junk).toEqual(newFileSend());
    }
    expect(readFileSend(undefined, 'loc', T0)).toEqual(newFileSend());
  });

  it('the dialog reads it as the columns are matched, the review keeps it at every step, and sign-out takes it away', () => {
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toContain('openFileSend(sent.current, deviceStorage(), branchId, id, who);');
    expect(dialog).toContain('onSentChange={() => keepFileSend(deviceStorage(), branchId, sent.current, who)}');
    const screen = src('./ImportProductReview.tsx');
    expect(screen).toMatch(/onSentChange\?\.\(\);\s*try \{\s*const done = await api\.importProducts\(/);
    expect(screen.match(/onSentChange\?\.\(\);/g)!.length).toBeGreaterThanOrEqual(3);
    expect(src('../lib/sign-out.ts')).toContain("if (key.startsWith('growza.importSent.')) localStorage.removeItem(key);");
    expect(FILE_SEND_PREFIX).toBe('growza.importSent.');
  });
});

describe('3 — the review says how many are on the shelf now', () => {
  const rows = read([['Nivia Football Size 5', '649', '6', '']], [football]);

  it('a product: "6 on your shelf now"; with "Add to stock": "6 on your shelf now → 12"', () => {
    expect(onShelfNow(rows[0]!, [])?.stock).toBe(6);
    expect(review(rows, [football])).toContain('₹649 · 6 on your shelf now</span>');
    expect(review(rows, [football], { addStock: true })).toContain('₹649 · +6 to stock · 6 on your shelf now → 12</span>');
  });

  it('a size: its own count, when the API sends it; a new size and a new product say none', () => {
    const sizes = [size('8', { stock: 4 }), size('9', { stock: 3 })];
    const sized = read([['Canvas Shoe', '9', 'White', '2199', '2'], ['Canvas Shoe', '10', 'White', '2199', '5'], ['New Thing', '', '', '99', '1']], [shoe], ['Product name', 'Size', 'Colour', 'Price', 'Stock']);
    expect(sized.map((d) => onShelfNow(d, sizes)?.stock ?? null)).toEqual([3, null, null]);
    const html = review(sized, [shoe], { sizes, addStock: true });
    expect(html).toContain('3 on your shelf now → 5');
    expect(html.match(/on your shelf now/g)).toHaveLength(1);
    // An API a deploy behind sends no count for a size: nothing is said, and nothing is made up from the product's total.
    expect(onShelfNow(sized[0]!, [size('8'), size('9')])?.stock).toBeNull();
  });

  it('a business that keeps no count is told no count; and the words are in Hindi', () => {
    expect(say('hi')('shelfCount', { n: 6 })).toBe('अभी शेल्फ़ पर 6');
    expect(say('hi')('shelfCountAfter', { from: 6, to: 12 })).toBe('अभी शेल्फ़ पर 6 → 12');
    expect(src('./ImportProductReview.tsx')).toContain('counted && shelfStock !== null');
  });
});

describe('4 — a row that changes nothing says so', () => {
  const same = product({ id: 'same', name: 'Cosco Shuttle Box', priceMinor: '54000', costMinor: '39500', stock: 10, barcode: '8900000000017', categoryName: 'Badminton', gstRateBp: 1200, hsn: '9506', lowStockAt: 3 });
  const HEADS = ['Product name', 'Price', 'Bought for', 'Stock', 'Barcode', 'Category', 'GST %', 'HSN', 'Low stock'];
  const row = (cells: string[]) => read([cells], [same], HEADS);

  it('every cell of the row is what the shelf has: nothing changes', () => {
    const d = row(['Cosco Shuttle Box', '540', '395', '10', '8900000000017', 'badminton', '12', '9506', '3'])[0]!;
    expect(changesNothing(d, [], false)).toBe(true);
    expect(changesNothing(row(['Cosco Shuttle Box', '', '', '', '', '', '', '', ''])[0]!, [], false)).toBe(true);
    // "Add to stock" with pieces in the row changes the count.
    expect(changesNothing(d, [], true)).toBe(false);
  });

  it('one cell that differs, a cell the screen cannot compare, a new size, a new product: not "nothing"', () => {
    const base = ['Cosco Shuttle Box', '540', '395', '10', '8900000000017', 'Badminton', '12', '9506', '3'];
    for (const [at, value] of [[1, '560'], [2, '400'], [4, '8900000000099'], [5, 'Rackets'], [6, '18'], [7, '950699'], [8, '5']] as const) {
      const cells = [...base];
      cells[at] = value;
      expect(changesNothing(row(cells)[0]!, [], false), `${HEADS[at]} ${value}`).toBe(false);
    }
    const branded = read([['Cosco Shuttle Box', '540', 'Cosco']], [same], ['Product name', 'Price', 'Brand'])[0]!;
    expect(changesNothing(branded, [], false)).toBe(false);
    expect(changesNothing({ ...branded, existing: { ...same, brand: 'cosco' } }, [], false)).toBe(true);
    const sizes = [size('8'), size('9', { priceMinor: '229900' })];
    const sized = read([['Canvas Shoe', '9', 'White', '2299'], ['Canvas Shoe', '9', 'White', '2399'], ['Canvas Shoe', '10', 'White', '2199'], ['New Thing', '', '', '99']], [shoe], ['Product name', 'Size', 'Colour', 'Price']);
    expect(sized.map((d) => changesNothing(d, sizes, false))).toEqual([true, false, false, false]);
    // The sizes are not read: a size row cannot be compared.
    expect(changesNothing(sized[0]!, [], false)).toBe(false);
  });

  it('the row says "nothing changes", not "will be updated"', () => {
    const html = review(row(['Cosco Shuttle Box', '540', '', '10', '', '', '', '', '']), [same]);
    expect(html).toContain('On your shelf at ₹540 — nothing changes');
    expect(html).not.toContain('will be updated</span>');
    expect(review(row(['Cosco Shuttle Box', '560', '', '', '', '', '', '', '']), [same])).toContain('On your shelf at ₹540 — will be updated');
    expect(say('hi')('haveItSame', { price: '₹540' })).not.toMatch(/[A-Za-z]{2,}/);
    expect(say('en')('haveItSameUncounted', { price: '₹540' })).toBe('On your menu at ₹540 — nothing changes');
  });
});

describe('4 — the choice boxes of "Match your columns" have their arrow, and room for their words', () => {
  const css = src('../styles/47-price-list-import.css');

  it('the arrow that the dialog\u2019s own rule for a select takes away is put back, with room beside it', () => {
    const rule = css.match(/\.modal \.import-col-pick select \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('background-image: var(--select-chevron);');
    expect(rule).toContain('background-repeat: no-repeat;');
    expect(rule).toContain('background-position: right 11px center;');
    expect(rule).toContain('padding-right: 34px;');
    // Why it was gone: the dialog sets `background` and `padding` whole.
    expect(src('../styles/13-clickable-free-time-slot-booking-modal.css')).toMatch(/\.modal input,\s*\.modal select \{[^}]*background: var\(--surface\);/);
  });

  it('the product importer\u2019s boxes sit beside the column name only where both have 16rem; else under it, full width', () => {
    expect(css).toMatch(/\.import-cols\.is-roomy \.import-col \{\s*grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 16rem\), 1fr\)\);/);
    expect(src('./ImportProductColumns.tsx')).toContain('<ul className="import-cols is-roomy">');
  });
});
