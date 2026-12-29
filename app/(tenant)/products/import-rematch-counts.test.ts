import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { ApiError } from '../lib/api';
import type { Product, ShelfSize } from '../lib/api-types';
import { ImportProductReview } from './ImportProductReview';
import { afterSend, newFileSend, planSend, sendOutcome } from './import-once';
import { rematch, toItems, turnedToShelf, type ProductDraft } from './product-import';

/**
 * Code review 2026-12-29, eighth pass (HIGH) — the re-match made a count go in twice.
 *
 * (a) Two people check one file: a product on the shelf, and "Hockey Stick" (new, 6). B picks "Add to stock". A imports first. B is
 *     refused, presses "Check again" (the rows are matched again: Hockey Stick is on the shelf now, with A's 6), and Import ADDS
 *     B's 6: 12 on the shelf.
 * (b) One person, "Add to stock" on: the import is saved and the answer is lost; the screen said "nothing was saved". Back, Next:
 *     the review was drawn again and its request id was gone, the rows are on the shelf now, and Import added every count again.
 *
 * What holds now: a row (or a size) that a re-match turns from new to on the shelf puts the choice back to "Leave counts as they
 * are", and the screen says why; the request id lives with the file (in the dialog), so the same rows sent again are answered as
 * saved; after a lost answer the screen says the file MAY be saved, and reads the shelf before it sends anything different.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Nivia Football Size 5', priceMinor: '64900', currency: 'INR', stock: 10, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const draft = (over: Partial<ProductDraft>): ProductDraft => ({
  row: 1, skipReason: null, name: 'X', brand: '', size: '', colour: '', price: '10', stock: '', barcode: '', sku: '', category: '', supplier: '', gst: '', hsn: '', cost: '', lowStock: '', expiry: '', batch: '', existing: null, skip: false, ...over,
});
const football = product({});
const stick = product({ id: 'stick', name: 'Hockey Stick 36 inch', priceMinor: '89900', stock: 6 });
const shoe = product({ id: 'shoe', name: 'Canvas Shoe', priceMinor: '219900', stock: 0, variantCount: 2, optionAxes: [{ name: 'Size', values: ['8', '9'] }, { name: 'Colour', values: ['White'] }] });
const size = (option1: string): ShelfSize => ({ id: `v${option1}`, productId: 'shoe', option1, option2: 'White', active: true, sku: null, barcode: null, priceMinor: '219900', costMinor: null });
const src = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const say = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products.import' });
const inIntl = (child: ReactElement) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages: en, timeZone: 'UTC', children: child }));

describe('(a) a row that a re-match finds on the shelf does not add its count', () => {
  // As B read the file: the football is on the shelf, the stick is new.
  const asRead = [draft({ row: 1, name: 'Nivia Football Size 5', price: '649', stock: '4', existing: football }), draft({ row: 2, name: 'Hockey Stick 36 inch', price: '899', stock: '6' })];

  it('knows the row that turned from new to on the shelf, with the count the shelf holds now', () => {
    const after = rematch(asRead, [football, stick]);
    expect(turnedToShelf(asRead, after, [], [])).toEqual([{ row: 2, name: 'Hockey Stick 36 inch', stock: 6 }]);
    // Nothing turned: the shelf is as it was.
    expect(turnedToShelf(asRead, rematch(asRead, [football]), [], [])).toEqual([]);
    // A row that is set aside adds nothing either way.
    const skipped = asRead.map((d) => (d.row === 2 ? { ...d, skip: true, skipReason: 'owner' as const } : d));
    expect(turnedToShelf(skipped, rematch(skipped, [football, stick]), [], [])).toEqual([]);
  });

  it('with the choice put back, no count of the file is added: 6 stays 6, not 12', () => {
    const after = rematch(asRead, [football, stick]);
    // What "Add to stock" would have sent after the re-match: the fault.
    expect(toItems(after, true).map((i) => i.addStock)).toEqual([4, 6]);
    const sent = toItems(after, false);
    expect(sent.map((i) => i.mode)).toEqual(['update', 'update']);
    for (const item of sent) expect(item).not.toHaveProperty('addStock');
  });

  it('the dialog puts the choice back for the whole file and says why; choosing again takes the line away', () => {
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toContain('const turned = turnedToShelf(was, after, before.sizes, known);');
    expect(dialog).toMatch(/if \(before\.addStock && \(turned\.length > 0 \|\| leaveCounts\)\) \{\s*setAddStock\(false\);\s*setPutBack\(turned\);/);
    expect(dialog).toMatch(/setAddStock=\{\(on\) => \{\s*setPutBack\(null\);\s*setAddStock\(on\);/);
    expect(dialog).toContain('stockNote={stockNote}');
  });

  it('"Hockey Stick 36 inch is on your shelf now with 6. Its count will not be added." — in both languages', () => {
    expect(say('en')('nowOnShelfOne', { name: 'Hockey Stick 36 inch', stock: 6 })).toBe('Hockey Stick 36 inch is on your shelf now with 6. Its count will not be added.');
    expect(say('en')('nowOnShelf', { count: 3, names: 'A, B, C' })).toBe('3 rows of this file are on your shelf now: A, B, C. The counts in the file will not be added.');
    expect(say('en')('nowOnShelf', { count: 1, names: 'Canvas Shoe 10 / White' })).toBe('Canvas Shoe 10 / White is on your shelf now. Its count will not be added.');
    for (const text of [say('hi')('nowOnShelfOne', { name: '', stock: 6 }), say('hi')('nowOnShelf', { count: 3, names: '' }), say('hi')('nowOnShelf', { count: 1, names: '' })]) {
      expect(text).toContain('नहीं जोड़ी जाएगी');
      expect(text, text).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it('the review says the line where the person is looking (the footer), with "Leave counts as they are" chosen', () => {
    const after = rematch(asRead, [football, stick]);
    const html = inIntl(
      createElement(ImportProductReview, {
        drafts: after, setDrafts: () => {}, shelf: [football, stick], categories: [], branchId: 'loc', addStock: false, setAddStock: () => {},
        stockNote: 'Hockey Stick 36 inch is on your shelf now with 6. Its count will not be added.', onBack: () => {}, onImported: () => {},
      }),
    );
    expect(html).toMatch(/<div class="modal-actions rv-actions"><div role="status" class="import-issue rv-refusal">Hockey Stick 36 inch is on your shelf now with 6\. Its count will not be added\.<\/div>/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Leave counts as they are/);
    expect(html).toContain('2 products are already on your shelf, so the stock in your file is not used for them.');
  });
});

describe('(b) the request id lives with the file, and a lost answer is not "nothing was saved"', () => {
  const rows = [draft({ row: 1, name: 'Nivia Football Size 5', stock: '4', existing: football }), draft({ row: 2, name: 'Hockey Stick 36 inch', price: '899', stock: '6' })];
  const body = (drafts: ProductDraft[], adding: boolean) => JSON.stringify({ branchId: 'loc', items: toItems(drafts, adding) });

  it('a plain retry — the same rows after a lost answer — carries the same id, so the API answers it as saved', () => {
    const file = newFileSend();
    const first = planSend(file, body(rows, true));
    expect(first.send).toBe(true);
    afterSend(file, sendOutcome(new TypeError('Failed to fetch')));
    expect(file.unsure).toBe(true);
    // Back and Next draw the review again; the file's id is the dialog's, so it is still here.
    expect(planSend(file, body(rows, true))).toEqual(first);
    expect(planSend(file, body(rows.map((d) => ({ ...d })), true))).toEqual(first);
  });

  it('after a lost answer, rows that are not what was sent are NOT sent: the shelf is read first', () => {
    const file = newFileSend();
    const first = planSend(file, body(rows, true)) as { send: true; key: string };
    afterSend(file, sendOutcome(new ApiError(502, 'Bad gateway', 'Bad gateway')));
    // The import was saved: read again, the stick is on the shelf, so the rows read differently.
    const now = rematch(rows, [football, stick]);
    expect(planSend(file, body(now, true))).toEqual({ send: false });
    // A changed count or a changed choice is not what was sent either.
    expect(planSend(file, body(rows.map((d) => (d.row === 1 ? { ...d, stock: '5' } : d)), true))).toEqual({ send: false });
    expect(planSend(file, body(rows, false))).toEqual({ send: false });
    // The shelf was read and the choice put back: what goes now is a new action, with a new id and no count added.
    afterSend(file, 'refused');
    const next = planSend(file, body(now, false)) as { send: true; key: string };
    expect(next.send).toBe(true);
    expect(next.key).not.toBe(first.key);
    for (const item of toItems(now, false)) expect(item).not.toHaveProperty('addStock');
  });

  it('what the API answered decides: saved or refused ends the action; no answer keeps its id', () => {
    expect(sendOutcome(new TypeError('Failed to fetch'))).toBe('noAnswer');
    expect(sendOutcome(new ApiError(500, 'x', 'x'))).toBe('noAnswer');
    // Ninth pass: "still being saved" is its own answer (`import-count-not-dropped.test.ts`).
    expect(sendOutcome(new ApiError(409, 'x', 'x', undefined, undefined, { code: 'in_progress' }))).toBe('stillSaving');
    expect(sendOutcome(new ApiError(400, 'Row 2: …', 'x', undefined, undefined, { row: 2, reason: 'name_on_shelf', rows: [2] }))).toBe('refused');
    expect(sendOutcome(new ApiError(409, 'x', 'x', undefined, undefined, { code: 'already_saved' }))).toBe('savedBefore');

    const file = newFileSend();
    const first = planSend(file, 'A') as { send: true; key: string };
    afterSend(file, 'refused');
    expect(file).toEqual(newFileSend());
    const second = planSend(file, 'A') as { send: true; key: string };
    expect(second.key).not.toBe(first.key);
    afterSend(file, 'saved');
    expect(file).toEqual(newFileSend());
    // "Already saved with other numbers": until the shelf was read, the same file goes under the same id, and nothing under a new one.
    const third = planSend(file, 'A') as { send: true; key: string };
    afterSend(file, 'savedBefore');
    expect(planSend(file, 'A')).toEqual(third);
    expect(planSend(file, 'B')).toEqual({ send: false });
  });

  it('the dialog keeps the id, the review sends by it, and a lost answer says the file may be saved', () => {
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toContain('const sent = useRef<FileSend>(newFileSend());');
    expect(dialog).toContain('sent={sent.current}');
    const review = src('./ImportProductReview.tsx');
    expect(review).toContain('const plan = planSend(slot, bodyOf(items), Date.now(), fileId);');
    expect(review).toContain('await api.importProducts(branchId, items, plan.key)');
    expect(review).toContain('afterSend(slot, outcome);');
    expect(review).toContain('await onRecheck?.(true);');
    expect(review).toContain("t('importUnsure')");
    expect(review).not.toContain("t('importFailed')");
    expect(review).not.toContain('requestKey');
    for (const t of [say('en'), say('hi')]) {
      expect(t('importUnsure')).not.toMatch(/nothing was saved|कुछ भी सेव नहीं/);
      expect(t('importMaySaved')).not.toMatch(/nothing was saved|कुछ भी सेव नहीं/);
    }
    // Tenth pass: what to press is its own sentence, left out while Import is off (`import-count-not-dropped.test.ts`).
    expect(say('en')('importUnsure')).toBe('No answer came back, so this file may already be saved.');
    expect(say('en')('importUnsureNext')).toBe('Press Import again: what is already saved is not saved twice.');
    expect(say('en')('importMaySaved')).toContain('may already be saved');
    expect(say('en')('importMaySaved')).toContain('the counts in the file will not be added');
    expect(say('hi')('importUnsure')).toContain('शायद सेव हो चुकी है');
  });
});

describe('the same for sizes', () => {
  const asRead = [
    draft({ row: 1, name: 'Canvas Shoe', size: '8', colour: 'White', price: '', stock: '5', existing: shoe }),
    draft({ row: 2, name: 'Canvas Shoe', size: '10', colour: 'White', price: '', stock: '8', existing: shoe }),
  ];
  const before = [size('8'), size('9')];
  const after = [...before, size('10')];

  it('a size the screen takes for NEW is sent the count it opens with, and no count to add', () => {
    const [item] = toItems(asRead, true, undefined, before);
    expect(item!.sizes).toEqual([
      { row: 1, option1: '8', option2: 'White', stock: 5, addStock: 5 },
      // If somebody opened this size meanwhile, the API does not open it again, and there is no "add": 8 stays 8, not 16.
      { row: 2, option1: '10', option2: 'White', stock: 8 },
    ]);
  });

  it('a size somebody else opened meanwhile is a row that turned: the choice is put back, and the size is named', () => {
    expect(turnedToShelf(asRead, asRead, before, after)).toEqual([{ row: 2, name: 'Canvas Shoe 10 / White', stock: null }]);
    expect(turnedToShelf(asRead, asRead, before, before)).toEqual([]);
    // A new product with sizes that is on the shelf now: each of its rows turned.
    const fresh = asRead.map((d) => ({ ...d, existing: null }));
    expect(turnedToShelf(fresh, rematch(fresh, [shoe]), [], after).map((r) => r.row)).toEqual([1, 2]);
  });

  it('the review sends by the sizes it shows', () => {
    expect(src('./ImportProductReview.tsx')).toContain("const itemsNow = () => toItems(rows, adding, { size: t('fields.size'), colour: t('fields.colour') }, sizes);");
  });
});

describe('the menu importer: no count, nothing matched again — and no "nothing was saved" after a lost answer', () => {
  it('says the menu may already be added, and that adding again adds no dish twice', () => {
    const screen = src('./ImportMenu.tsx');
    expect(screen).toContain("setError(err instanceof ApiError && err.status < 500 ? err.message : t('addUnsure'));");
    expect(screen).not.toContain("t('addFailed')");
    expect(en.products.menuImport.addUnsure).toBe('No answer came back, so the menu may already be added. Press Add again: a dish that is already on the menu is not added twice.');
    expect(hi.products.menuImport.addUnsure).toContain('दोबारा नहीं जुड़ेगी');
  });
});
