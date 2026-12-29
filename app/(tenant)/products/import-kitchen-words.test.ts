import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ProductImportResult } from '../lib/api-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
// A kitchen: the business keeps no count (`catalog.stock_counted` off), which is all these screens ask about it.
vi.mock('../components/SessionProvider', async (original) => {
  const real = await original<typeof import('../components/SessionProvider')>();
  return { ...real, useAreas: () => ({ ...real.useAreas(), stock: false }) };
});
import { ImportProductDone } from './ImportProductDone';
import { ImportProductReview } from './ImportProductReview';
import { buildDrafts, csvHeadings, notOffered, suggest, type ProductDraft } from './product-import';

/**
 * Retail QA 2026-12-29 (blind QA, point 5) — a restaurant imports its MENU. The match step said "Dish name"; the Done screen said
 * "Product name", "3 products added", "on your shelf", offered "Make 3 barcodes, then print labels", and its "Not imported" file
 * was headed "Product name". A kitchen has dishes on a menu, and no barcodes. Annapurna Bhojnalaya, Hazratganj.
 */
const kitchen = notOffered({ sizesOn: false, suppliersOn: false, expiryOn: false, counted: false, seesCost: true });
const headers = ['Dish name', 'Category', 'Price', 'GST %'];
const rows = [['Butter Chicken', 'Main Course', '320', '5'], ['Paneer Tikka', 'Starters', '240', '5'], ['Garlic Naan', 'Breads', '60', '5']];
const map = suggest(headers);
const result: ProductImportResult = { created: 2, updated: 1, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [], productIds: ['a', 'b'], uncodedIds: ['a', 'b'] };
const naan: Product = {
  id: 'naan', name: 'Garlic Naan', priceMinor: '5500', currency: 'INR', stock: 0, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: null, gstRateBp: null, hsn: null,
};
const inIntl = (locale: 'en' | 'hi', child: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC', children: child }));
const done = (locale: 'en' | 'hi', drafts: ProductDraft[]) =>
  inIntl(locale, createElement(ImportProductDone, { result, drafts, addStock: false, headers, rows, map, without: kitchen, hidden: {}, branchId: 'loc', onClose: () => {} }));

describe('the Done screen of a kitchen speaks of dishes on a menu', () => {
  const drafts = buildDrafts(rows, map, [naan]);

  it('"2 dishes added", "Dish name", "on your menu" — and no product, shelf or barcode word', () => {
    const html = done('en', drafts);
    expect(html).toContain('2 dishes added');
    expect(html).toContain('1 dish updated');
    expect(html).toContain('Dish name');
    expect(html).toContain('dishes already on your menu are updated, not copied');
    expect(html).not.toMatch(/product|shelf|barcode/i);
  });

  it('offers no "Make barcodes, then print labels"', () => {
    expect(done('en', drafts)).not.toContain('import-done-make');
    // The same answer for a shop does offer it: the button is the kitchen's to lose, not the test's.
    expect(readFileSync(new URL('./ImportProductDone.tsx', import.meta.url), 'utf8')).toContain('counted && (result.uncodedIds ?? result.productIds ?? []).length > 0 && branchId');
  });

  it('in Hindi too', () => {
    const html = done('hi', drafts);
    expect(html).toContain('2 डिश जुड़ीं');
    expect(html).toContain('डिश का नाम');
    expect(html).not.toMatch(/प्रोडक्ट|शेल्फ़|बारकोड/);
  });

  it('a row set aside is listed with the dish words, and the "Not imported" file is headed "Dish name"', () => {
    const twice = buildDrafts([...rows, ['Butter Chicken', 'Main Course', '330', '5']], map, [naan]);
    const html = done('en', twice);
    expect(html).toContain('Not imported — this dish is already in the file above');
    expect(html).not.toMatch(/product/i);
    const screen = readFileSync(new URL('./ImportProductDone.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('columns: csvHeadings(label, t(\'csvRow\'), t(\'csvError\'))');
    expect(screen).toContain("const label = (f: Field) => (!counted && f === 'name' ? t('fields.nameUncounted') : t(`fields.${f}`));");
    // What that makes: the heading the match step used.
    const headings = csvHeadings((f) => (f === 'name' ? en.products.import.fields.nameUncounted : en.products.import.fields[f]), 'Row', 'Problem');
    expect(headings.name).toBe('Dish name');
  });
});

describe('the review of a kitchen speaks of dishes on a menu', () => {
  const drafts = buildDrafts(rows, map, [naan]);
  const html = (locale: 'en' | 'hi', list: ProductDraft[] = drafts) =>
    inIntl(locale, createElement(ImportProductReview, { drafts: list, setDrafts: () => {}, shelf: [naan], categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, without: kitchen, onBack: () => {}, onImported: () => {} }));

  it('"On your menu at ₹55 — will be updated", "Already on your menu"', () => {
    const page = html('en');
    expect(page).toContain('On your menu at ₹55 — will be updated');
    expect(page).toContain('Already on your menu');
    expect(page).not.toMatch(/shelf/i);
    expect(html('hi')).toContain('मेन्यू में ₹55 में है — अपडेट होगा');
    expect(html('hi')).not.toContain('शेल्फ़');
  });

  it('a dish named twice says "this dish"', () => {
    const page = html('en', buildDrafts([...rows, ['Butter Chicken', 'Main Course', '330', '5']], map, [naan]));
    expect(page).toContain('Not imported — this dish is already in the file above');
  });
});

describe('6 — "Bring in your menu" names the columns it reads nothing from', () => {
  it('"Not used: Cost, Stock, …" at "Check your menu", from the API\u2019s own list, in both languages', () => {
    const screen = readFileSync(new URL('./ImportMenu.tsx', import.meta.url), 'utf8');
    expect(screen).toContain("{review.notUsed && review.notUsed.length > 0 ? <p className=\"mi-note\">{t('notUsed', { list: review.notUsed.join(', ') })}</p> : null}");
    expect(en.products.menuImport.notUsed).toBe('Not used: {list}');
    expect(hi.products.menuImport.notUsed).toContain('{list}');
    expect(readFileSync(new URL('../lib/api-types.ts', import.meta.url), 'utf8')).toMatch(/notUsed\?: string\[\];/);
  });
});
