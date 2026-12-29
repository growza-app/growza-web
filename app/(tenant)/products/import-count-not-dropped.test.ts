import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { ApiError } from '../lib/api';
import type { Product, ProductImportResult, ShelfSize } from '../lib/api-types';
import { ImportProductDone } from './ImportProductDone';
import { ImportProductReview } from './ImportProductReview';
import { afterSend, newFileSend, planSend, saidWith, sendOutcome } from './import-once';
import { countsNotOpened, needsSizes, suggest, toItems, type ProductDraft } from './product-import';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

/**
 * Code review 2026-12-29, ninth pass — two things the fix for the double count left.
 *
 * 1. (MEDIUM) A size the screen takes for new is sent the count it opens with, and nothing to add. If the size is there by then
 *    (somebody opened it after the screen last read the shelf, or the sizes could not be read and every size read as new), the
 *    API does not use that count, answered 200, and the Done screen said nothing: 8 pieces of the file were dropped without a
 *    word. The API now names those sizes, and Done says each one. And a sizes read that FAILED is not "this product has no such
 *    size": the review says the shelf could not be read, and Import waits for "Try again".
 * 2. (LOW) "Still being saved" kept the file's id. If the API stopped in the middle of that save, the same file was told "still
 *    being saved" for ever. After that answer, the next Import reads the shelf, puts "Leave counts" back, and goes under a new id.
 */
const product = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Nivia Football Size 5', priceMinor: '64900', currency: 'INR', stock: 10, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null, ...over,
});
const draft = (over: Partial<ProductDraft>): ProductDraft => ({
  row: 1, skipReason: null, name: 'X', brand: '', size: '', colour: '', price: '', stock: '', barcode: '', sku: '', category: '', supplier: '', gst: '', hsn: '', cost: '', lowStock: '', expiry: '', batch: '', existing: null, skip: false, ...over,
});
const shoe = product({ id: 'shoe', name: 'Canvas Shoe', priceMinor: '219900', stock: 0, variantCount: 2, optionAxes: [{ name: 'Size', values: ['8', '9'] }, { name: 'Colour', values: ['White'] }] });
const size = (option1: string): ShelfSize => ({ id: `v${option1}`, productId: 'shoe', option1, option2: 'White', active: true, sku: null, barcode: null, priceMinor: '219900', costMinor: null });
const asRead = [
  draft({ row: 2, name: 'Canvas Shoe', size: '8', colour: 'White', stock: '5', existing: shoe }),
  draft({ row: 3, name: 'Canvas Shoe', size: '10', colour: 'White', stock: '8', existing: shoe }),
];
const shelf = [size('8'), size('9')];
const answer = (over: Partial<ProductImportResult> = {}): ProductImportResult => ({ created: 0, updated: 1, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [], sizesCreated: 0, sizesUpdated: 2, productIds: ['shoe'], uncodedIds: [], ...over });
/** What the API answers when size 10 was opened with 3 by somebody else, a moment before this file landed with "Leave counts". */
const told = answer({
  sizesAlreadyThere: [
    { row: 2, productId: 'shoe', option1: '8', option2: 'White', onShelf: 4, inFile: 5 },
    { row: 3, productId: 'shoe', option1: '10', option2: 'White', onShelf: 3, inFile: 8 },
  ],
});
const src = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const say = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products.import' });
const inIntl = (locale: 'en' | 'hi', child: ReactElement) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC', children: child }));

describe('1 — a count that came for a size that was already there is said, not dropped', () => {
  it('the screen sent that size the count to open with, and nothing to add', () => {
    expect(toItems(asRead, false, undefined, shelf)[0]!.sizes).toEqual([
      { row: 2, option1: '8', option2: 'White', stock: 5 },
      { row: 3, option1: '10', option2: 'White', stock: 8 },
    ]);
  });

  it('of the sizes the API names, the ones this screen took for NEW are the ones to say', () => {
    // Size 8 was known to be there and "Leave counts as they are" was the choice: the line about that choice says it already.
    expect(countsNotOpened(told, asRead, shelf)).toEqual([{ name: 'Canvas Shoe, 10 / White', onShelf: 3, inFile: 8 }]);
  });

  it('the sizes read failed (no size known), so both rows were taken for new by the product\u2019s own list: size 10 is said', () => {
    expect(countsNotOpened(told, asRead, [])).toEqual([{ name: 'Canvas Shoe, 10 / White', onShelf: 3, inFile: 8 }]);
    // "8 / White" written in one column read as a size nobody has: it is said too.
    const oneColumn = [draft({ row: 2, name: 'Canvas Shoe', size: '8 / White', stock: '5', existing: shoe })];
    expect(countsNotOpened(told, oneColumn, [])).toEqual([{ name: 'Canvas Shoe, 8 / White', onShelf: 4, inFile: 5 }]);
  });

  it('an older API names no size, a row set aside is not said, and nothing is made up', () => {
    expect(countsNotOpened(answer(), asRead, shelf)).toEqual([]);
    expect(countsNotOpened(told, asRead.map((d) => ({ ...d, skip: true, skipReason: 'owner' as const })), shelf)).toEqual([]);
    expect(countsNotOpened(answer({ sizesAlreadyThere: [{ row: 99, productId: 'x', option1: 'M', option2: null, onShelf: 1, inFile: 2 }] }), asRead, shelf)).toEqual([]);
  });

  it('Done says it: "Canvas Shoe, 10 / White was already on your shelf with 3. The 8 in your file were not added." — in both languages', () => {
    const done = (locale: 'en' | 'hi', result: ProductImportResult) =>
      inIntl(locale, createElement(ImportProductDone, { result, drafts: asRead, addStock: false, headers: ['Name'], map: suggest(['Name']), sizes: shelf, onClose: () => {} }));
    expect(done('en', told)).toContain('<p class="confirm-body">Canvas Shoe, 10 / White was already on your shelf with 3. The 8 in your file were not added.</p>');
    expect(done('en', told)).not.toContain('Canvas Shoe, 8 / White was already');
    expect(done('en', answer())).not.toContain('was already on your shelf with');
    const hindi = done('hi', told);
    expect(hindi).toContain('Canvas Shoe, 10 / White पहले से आपकी शेल्फ़ पर था, गिनती 3। आपकी फ़ाइल के 8 नहीं जोड़े गए।');
    expect(say('hi')('sizeAlreadyThere', { name: '', onShelf: 3, inFile: 8 })).not.toMatch(/[A-Za-z]{2,}/);
    expect(say('en')('sizeAlreadyThere', { name: 'Team Jersey, L', onShelf: 0, inFile: 1 })).toBe('Team Jersey, L was already on your shelf with 0. The 1 in your file was not added.');
  });

  it('more than five are counted, not listed for ever', () => {
    const many = Array.from({ length: 7 }, (_, i) => draft({ row: i + 2, name: 'Canvas Shoe', size: String(10 + i), colour: 'White', stock: '2', existing: shoe }));
    const result = answer({ sizesAlreadyThere: many.map((d) => ({ row: d.row, productId: 'shoe', option1: d.size, option2: 'White', onShelf: 1, inFile: 2 })) });
    const html = inIntl('en', createElement(ImportProductDone, { result, drafts: many, addStock: false, headers: ['Name'], map: suggest(['Name']), sizes: shelf, onClose: () => {} }));
    expect(html.match(/was already on your shelf with 1\./g)).toHaveLength(5);
    expect(html).toContain('2 more sizes were already on your shelf, and their counts were not added.');
    expect(say('hi')('sizeAlreadyThereMore', { count: 2 })).not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe('1 — a sizes read that failed is not "no sizes"', () => {
  const review = (over: object) =>
    inIntl(
      'en',
      createElement(ImportProductReview, { drafts: asRead, setDrafts: () => {}, shelf: [shoe], categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, sizesOn: true, onRecheck: async () => {}, onBack: () => {}, onImported: () => {}, ...over }),
    );

  it('only a file with a size of a product on the shelf needs that list', () => {
    expect(needsSizes(asRead)).toBe(true);
    expect(needsSizes([draft({ name: 'Nivia Football Size 5', stock: '4', existing: product({}) })])).toBe(false);
    expect(needsSizes([draft({ name: 'New Shoe', size: '8', colour: 'White' })])).toBe(false);
    expect(needsSizes(asRead.map((d) => ({ ...d, skip: true, skipReason: 'owner' as const })))).toBe(false);
  });

  it('the review says the shelf could not be read, offers "Try again", and Import waits', () => {
    const html = review({ sizes: [], sizesUnread: true });
    expect(html).toContain('We could not read the sizes on your shelf, so we cannot tell which sizes in this file are new. Try again before you import.');
    expect(html).toMatch(/<div role="alert" class="field-error rv-refusal">We could not read[^<]*<div class="rv-refusal-act"><button type="button" class="btn btn-ghost">Try again<\/button>/);
    expect(html).toMatch(/<button type="button" class="btn" disabled="">Import 1 product<\/button>/);
  });

  it('read, or with no size row that needs it, nothing is said and Import is open', () => {
    for (const html of [review({ sizes: shelf, sizesUnread: false }), review({ drafts: [draft({ name: 'Nivia Football Size 5', price: '649', existing: product({}) })], shelf: [product({})], sizes: [], sizesUnread: true })]) {
      expect(html).not.toContain('We could not read the sizes');
      expect(html).toMatch(/<button type="button" class="btn">Import 1 product<\/button>/);
    }
  });

  it('the dialog knows a read that failed from a shelf with no sizes, at the start and on every read again', () => {
    const dialog = src('./ImportProducts.tsx');
    expect(dialog).toMatch(/api\.importSizes\(branchId\)\.then\(\s*\(list\) => \{\s*if \(!live\) return;\s*sizesRead\.current = true;\s*setSizes\(list\);\s*setSizesUnread\(false\);\s*\},\s*\(\) => live && setSizesUnread\(true\),/);
    expect(dialog).toContain('if (counted) setSizesUnread(!own);');
    expect(dialog).toContain('sizesUnread={sizesUnread}');
    expect(say('hi')('sizesUnread')).not.toMatch(/[A-Za-z]{2,}/);
    expect(say('hi')('sizesTryAgain')).toBe('फिर कोशिश करें');
  });
});

describe('2 — "still being saved" does not hold the file for ever, and does not let it go too soon', () => {
  const stillSaving = new ApiError(409, 'This is still being saved. Wait a moment, then look at the count.', 'x', undefined, undefined, { code: 'in_progress' });
  const MINUTE = 60_000;
  const at = (ms: number) => vi.setSystemTime(new Date(Date.UTC(2026, 11, 29, 10, 0, 0) + ms));
  beforeEach(() => {
    vi.useFakeTimers();
    at(0);
  });
  afterEach(() => vi.useRealTimers());

  /*
   * Tenth pass (LOW) — letting the id go at once opened a double count: the first request still running, the shelf still showing
   * the old count, "Add to stock" picked again, and a new id. The id is kept while its first send is younger than 10 minutes.
   */
  it('for 10 minutes from its first send the same rows go under the SAME id: the answer is the saved one when it is done', () => {
    const file = newFileSend();
    const first = planSend(file, 'the file') as { send: true; key: string };
    expect(sendOutcome(stillSaving)).toBe('stillSaving');
    afterSend(file, sendOutcome(stillSaving));
    at(5_000);
    expect(planSend(file, 'the file')).toEqual(first);
    afterSend(file, 'stillSaving');
    at(9 * MINUTE + 59_000);
    expect(planSend(file, 'the file')).toEqual(first);
    // It is done: the first answer comes back, and the action is over.
    afterSend(file, 'saved');
    expect(file).toEqual(newFileSend());
  });

  /*
   * Eleventh pass (MEDIUM) — changed rows in those 10 minutes made no request, so the screen never learnt that the first import
   * had ended, and said "still being saved" for 10 minutes. They go under the OLD id: the API says "still being saved" while the
   * first runs, "already saved" when it is done (the shelf is read, the counts left), and saves them when the first one failed.
   */
  it('in those 10 minutes changed rows go under the OLD id, never a new one: the API says how the first one ended', () => {
    const file = newFileSend();
    const first = planSend(file, 'the file, counts added') as { send: true; key: string };
    afterSend(file, 'stillSaving');
    at(30_000);
    // "Add to stock" picked again on rows that read as on the shelf, a changed count, a row set aside.
    expect(planSend(file, 'the file, read again, counts added')).toEqual({ send: true, key: first.key, changed: true });
    expect(planSend(file, 'the file, counts left')).toEqual({ send: true, key: first.key, changed: true });
    // The same rows as the first time are not "changed".
    expect(planSend(file, 'the file, counts added')).toEqual(first);
  });

  it('still running: wait, the id stays. Done ("already saved"): the shelf is read, then the id is let go. Failed: saved, and over', () => {
    const file = newFileSend();
    const first = planSend(file, 'the file, counts added') as { send: true; key: string };
    afterSend(file, 'stillSaving');
    at(20_000);
    planSend(file, 'changed rows');
    afterSend(file, sendOutcome(stillSaving));
    expect(file).toMatchObject({ key: first.key, saving: true });
    at(40_000);
    planSend(file, 'changed rows');
    afterSend(file, sendOutcome(new ApiError(409, 'This was already saved. Look at the count before you send it again.', 'x', undefined, undefined, { code: 'already_saved' })));
    // Kept as "not sure" until the shelf was read (that read can fail), and only then let go.
    expect(file).toMatchObject({ key: first.key, saving: false, unsure: true });
    expect(planSend(file, 'changed rows')).toEqual({ send: false });
    afterSend(file, 'refused');
    expect(file).toEqual(newFileSend());

    const other = newFileSend();
    planSend(other, 'the file');
    afterSend(other, 'stillSaving');
    planSend(other, 'changed rows');
    afterSend(other, 'saved');
    expect(other).toEqual(newFileSend());
  });

  it('after 10 minutes a save that never ended is let go: the shelf is read first, and what goes then has a new id', () => {
    const file = newFileSend();
    const first = planSend(file, 'the file') as { send: true; key: string };
    afterSend(file, 'stillSaving');
    at(10 * MINUTE);
    // The very same rows: not sent under the id that may never be closed.
    expect(planSend(file, 'the file')).toEqual({ send: false });
    // The review read the shelf and put "Leave counts as they are" back.
    afterSend(file, 'refused');
    const next = planSend(file, 'the file, counts left') as { send: true; key: string };
    expect(next.send).toBe(true);
    expect(next.key).not.toBe(first.key);
  });

  it('the 10 minutes are counted from the FIRST send of the id, not from the last "still being saved"', () => {
    const file = newFileSend();
    planSend(file, 'the file');
    afterSend(file, 'stillSaving');
    at(9 * MINUTE);
    planSend(file, 'the file');
    afterSend(file, 'stillSaving');
    at(10 * MINUTE + 1);
    expect(planSend(file, 'the file')).toEqual({ send: false });
  });

  it('a device clock put back does not hold the id for longer: an age below zero is let go as an old one is', () => {
    const file = newFileSend();
    planSend(file, 'the file');
    afterSend(file, 'stillSaving');
    // The clock of the phone is put back by an hour: the first send reads as 59 minutes in the future.
    at(-60 * MINUTE + 60_000);
    expect(planSend(file, 'the file')).toEqual({ send: false });
    expect(planSend(file, 'changed rows')).toEqual({ send: false });
  });

  it('a lost answer still keeps the id, with no time limit: the same rows again are answered as saved', () => {
    const file = newFileSend();
    const first = planSend(file, 'the file');
    afterSend(file, sendOutcome(new TypeError('Failed to fetch')));
    at(45 * MINUTE);
    expect(planSend(file, 'the file')).toEqual(first);
    expect(planSend(file, 'other rows')).toEqual({ send: false });
  });

  it('the review says "still being saved" and what to press; told "already saved", it reads the shelf at once and says so', () => {
    const review = src('./ImportProductReview.tsx');
    expect(review).not.toContain('plan.wait');
    expect(review).toContain("if (outcome === 'stillSaving') say(t(plan.changed ? 'importStillSavingChanged' : 'importStillSaving'), t('importStillSavingNext'));");
    expect(review).toMatch(/if \(outcome === 'savedBefore'\) \{\s*try \{\s*await onRecheck\?\.\(true\);\s*afterSend\(slot, 'refused'\);\s*say\(t\('importWasSaved'\), t\('importMaySavedNext'\)\);\s*\} catch \{\s*say\(t\('recheckFailed'\), t\('recheckFailedNext'\)\);\s*\}\s*return;/);
    expect(say('en')('importStillSaving')).toBe('This file is still being saved.');
    expect(say('en')('importStillSavingNext')).toBe('Wait a moment, then press Import again.');
    expect(say('en')('importStillSavingChanged')).toBe('The Import you pressed before is still being saved, so what you changed since is not saved yet.');
    expect(say('en')('importWasSaved')).toBe('The Import you pressed before was saved. Your list was read again, and the counts in the file will not be added.');
    for (const k of ['importWasSaved', 'importStillSavingChanged'] as const) {
      expect(say('hi')(k), k).not.toMatch(/[A-Za-z]{2,}/);
      expect(say('hi')(k), k).not.toMatch(/इंपोर्ट दबाएँ|इंपोर्ट दोबारा दबाएँ/);
    }
  });
});

/*
 * Tenth pass (MEDIUM) — with the sizes not read AND another error in the footer, Import was off and "Try again" was not drawn:
 * "Try again" pressed with the connection still down ("We could not check again"), or the products read after a lost answer and
 * the sizes not ("Check the rows, then press Import", with Import off). Nothing was left to press.
 */
describe('3 — "Try again" is there whenever the sizes are not read, and no words ask for a button that is off', () => {
  const review = src('./ImportProductReview.tsx');

  it('the sizes line and its "Try again" are drawn with or without another error, after it', () => {
    expect(review).not.toContain('{!error && sizesBlind && (');
    expect(review).toMatch(/\{error && \(\s*<div ref=\{alertRef\} role="alert"[\s\S]*?\n        \)\}\s*\{sizesBlind && \(\s*<div role="alert" className="field-error rv-refusal">\s*\{t\('sizesUnread'\)\}\s*<div className="rv-refusal-act">\s*<button type="button" className="btn btn-ghost" disabled=\{rechecking \|\| busy\} onClick=\{\(\) => void checkAgain\(\)\}>/);
  });

  it('what to press with Import is a sentence of its own, said only while Import can be pressed', () => {
    expect(saidWith('This file may already be saved.', 'Check the rows, then press Import.', false)).toBe('This file may already be saved. Check the rows, then press Import.');
    expect(saidWith('This file may already be saved.', 'Check the rows, then press Import.', true)).toBe('This file may already be saved.');
    expect(saidWith('Row 2: the barcode is taken', null, false)).toBe('Row 2: the barcode is taken');
    expect(review).toContain('{saidWith(error, errorNext, sizesBlind)}');
    expect(review).toMatch(/await onRecheck\?\.\(true\);\s*setAside\(slot\);\s*if \(alive\.current\) onSentChange\?\.\(\);\s*say\(t\('importMaySaved'\), t\('importMaySavedNext'\)\);/);
    expect(review).toContain("say(t('importUnsure'), t('importUnsureNext'));");
  });

  it('in both languages: the first sentence names no button, the second one does', () => {
    const press = /press Import|Import again|इंपोर्ट दबाएँ|इंपोर्ट दोबारा दबाएँ/;
    for (const t of [say('en'), say('hi')]) {
      for (const k of ['importUnsure', 'importMaySaved', 'importStillSaving', 'importStillSavingChanged', 'recheckFailed', 'sizesUnread'] as const) expect(t(k), k).not.toMatch(press);
      for (const k of ['importUnsureNext', 'importMaySavedNext', 'importStillSavingNext'] as const) expect(t(k), k).toMatch(press);
    }
    for (const k of ['importUnsure', 'importUnsureNext', 'importMaySaved', 'importMaySavedNext', 'importStillSaving', 'importStillSavingNext', 'importStillSavingChanged'] as const) expect(say('hi')(k), k).not.toMatch(/[A-Za-z]{2,}/);
    expect(say('en')('importMaySaved')).toBe('This file may already be saved, because the last try gave no clear answer. Your list was read again, and the counts in the file will not be added.');
    expect(say('en')('importMaySavedNext')).toBe('Check the rows, then press Import.');
    expect(say('hi')('importMaySaved')).toContain('शायद सेव हो चुकी है');
  });

  it('"We could not check again" does not say "Try once more" with nothing to try: it names the button that is there', () => {
    expect(say('en')('recheckFailed')).toBe('We could not check again.');
    expect(review).toMatch(/\{there && onRecheck && \(/);
    // After a read that failed on Import itself, Import is the button, and it reads again.
    expect(review).toContain("say(t('recheckFailed'), t('recheckFailedNext'));");
    expect(say('en')('recheckFailedNext')).toBe('Press Import to try once more.');
  });
});
