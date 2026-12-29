import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product, ProductImportResult } from '../lib/api-types';
import { ImportProductDone } from './ImportProductDone';

// Jira GRW-770 — the Done screen can open Print labels; rendered here on its own, it has no app router to ask.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { ImportProductReview } from './ImportProductReview';
import { buildDrafts, suggest, type ProductDraft } from './product-import';

/**
 * Owner, 2026-10-18 — what the owner sees reviewing a file and after importing it: the rows that are NOT going in
 * and why, the categories that would appear, the stock that is not used, and how their columns were read.
 */
const shelfProduct = (over: Partial<Product>): Product => ({
  id: 'p1', name: 'Argan Oil', priceMinor: '45000', currency: 'INR', stock: 5, imageUrl: null, active: true, locationId: 'loc', sold: 0, costMinor: null,
  lowStockAt: 0, categoryId: null, categoryName: null, sku: null, barcode: '111', gstRateBp: null, hsn: null, ...over,
});

const headers = ['Product name', 'Barcode', 'MRP', 'Qty', 'Category', 'Notes'];
const rows = [
  ['Argan Oil', '111', '500', '9', 'Hair care', ''],
  ['Comb', '222', '99', '50', 'Tools', ''],
  ['Minus stock', '333', '100', '-3', 'Tools', ''],
  ['Hex Key', '444', 'abc', '', 'Tools', ''],
];
const map = suggest(headers);
const shelf = [shelfProduct({})];

const inIntl = (locale: 'en' | 'hi', child: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'UTC', children: child }));

const review = (locale: 'en' | 'hi', drafts: ProductDraft[], categories: string[] = [], addStock = false) =>
  inIntl(locale, createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf, categories, branchId: 'loc', addStock, setAddStock: () => {}, onBack: () => {}, onImported: () => {} }));

describe('the review', () => {
  const drafts = buildDrafts(rows, map, shelf);

  it('says the negative row is not imported and why, and counts it as skipped', () => {
    const html = review('en', drafts);
    expect(html).toContain('Not imported — the stock count is negative');
    expect(html).toContain('1 row will not be imported');
    expect(html).toContain('Include');
  });

  it('flags a row that is not a number and blocks the import until it is fixed', () => {
    const html = review('en', drafts);
    expect(html).toContain('Sell price must be a number');
    expect(html).toContain('Fix 1 row first');
  });

  it('names the categories the file would make — and not the one the shelf has', () => {
    const html = review('en', drafts, ['Tools']);
    expect(html).toContain('1 new category will be made: Hair care');
  });

  it('refuses a file that would make too many categories, and disables the button', () => {
    const many = Array.from({ length: 51 }, (_, i) => [`P${i}`, `${5000 + i}`, '10', '1', `Note ${i}`, '']);
    const html = review('en', buildDrafts(many, map, []));
    expect(html).toContain('This would make 51 new categories');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Import 51 products<\/button>/);
  });

  it('tells the owner the file\'s stock is not used for a product already on the shelf', () => {
    expect(review('en', drafts)).toContain('is already on your shelf, so the stock in your file is not used');
  });

  it('offers to add the file\'s counts instead, and says what that does before it is chosen', () => {
    const html = review('en', drafts);
    expect(html).toContain('Leave counts as they are');
    expect(html).toContain('Add to stock');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Leave counts as they are/);
  });

  it('with Add to stock chosen, says how many products get how many units, and lets the row show it', () => {
    const html = review('en', drafts, [], true);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Add to stock/);
    expect(html).toContain('1 product gets 9 more in stock');
    expect(html).toContain('+9 to stock');
    expect(html).not.toContain('the stock in your file is not used');
  });

  it('says all of it in Hindi too', () => {
    const html = review('hi', drafts);
    expect(html).toContain('इंपोर्ट नहीं हुआ — स्टॉक ऋणात्मक है');
    expect(html).toContain('बिक्री दाम एक संख्या होनी चाहिए');
  });
});

describe('the report after the import', () => {
  const drafts = buildDrafts(rows, map, shelf);
  const result: ProductImportResult = { created: 1, updated: 1, stockAdded: 0, unitsAdded: 0, categoriesCreated: 2, categoryNames: ['Hair care', 'Tools'] };
  const done = (locale: 'en' | 'hi', r = result, addStock = false) => inIntl(locale, createElement(ImportProductDone, { result: r, drafts, addStock, headers, map, onClose: () => {} }));

  it('gives the counts and the categories the file made', () => {
    const html = done('en');
    expect(html).toContain('1 product added');
    expect(html).toContain('1 product updated');
    expect(html).toContain('New categories: Hair care, Tools');
  });

  it('lists each row that was not imported by its number in the file, with the reason', () => {
    const html = done('en');
    expect(html).toContain('Row 3 · Minus stock');
    expect(html).toContain('Not imported — the stock count is negative');
    expect(html).toContain('1 row was not imported');
  });

  it('shows how each column was read, and which were not used, so a wrong guess is caught now', () => {
    const html = done('en');
    expect(html).toContain('How your columns were read');
    expect(html).toMatch(/MRP<\/span><span[^>]*>Sell price \(₹\)/);
    expect(html).toContain('Not used: Notes');
  });

  it('reports the stock that was added, and stops saying the file\'s counts were not used', () => {
    const html = done('en', { ...result, stockAdded: 2, unitsAdded: 14 }, true);
    expect(html).toContain('Stock added to 2 products — 14 in all');
    expect(html).not.toContain('the stock in your file is not used');
  });

  it('says so plainly when nothing was added or changed', () => {
    expect(done('en', { created: 0, updated: 0, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [] })).toContain('Nothing was added or changed.');
  });

  it('has the same report in Hindi', () => {
    const html = done('hi');
    expect(html).toContain('आपके कॉलम ऐसे पढ़े गए');
    expect(html).toContain('पंक्ति 3 · Minus stock');
  });
});

describe('closing and refreshing', () => {
  const dialog = readFileSync(new URL('./ImportProducts.tsx', import.meta.url), 'utf8');
  const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');

  it('asks before throwing away a reviewed list — a tap outside or Escape must not', () => {
    expect(dialog).toMatch(/requestClose = \(\) => \(step === 'review' \? setLeaving\(true\) : onClose\(\)\)/);
    expect(dialog).toContain('onClick={busy || leaving ? undefined : requestClose}');
    expect(dialog).toContain('useDialog(dialogRef, { onClose: busy || leaving ? undefined : requestClose })');
  });

  it('reads the shelf once after an import — a second router.refresh is not also needed', () => {
    const body = list.slice(list.indexOf('const imported = async'), list.indexOf('const fail = (err: unknown)'));
    expect(body).toContain('setRows(await api.productsAll(branchId))');
    expect(body.match(/router\.refresh\(\)/g)).toHaveLength(1); // only as the fallback when the re-read fails
  });
});

describe('QA 2026-12-01 — an open problem row on a phone', () => {
  const review = readFileSync(new URL('./ImportProductReview.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/47-price-list-import.css', import.meta.url), 'utf8');

  it('the problem field takes the whole row, so the value and its error are not squeezed into half', () => {
    expect(review).toMatch(/compact \|\| isBad \? 'rv-field-wide'/);
    expect(css).toMatch(/\.rv-edit \.rv-field-wide,[\s\S]*?grid-column: 1 \/ -1/);
  });

  it('the problem is said once — under its field when that field is open, not on the summary too', () => {
    expect(review).toMatch(/saidUnderField \? null : <span className="import-issue rv-flag">/);
  });
});

/** Retail QA 2026-12-29 — a new product's Expiry and Batch cells: used, refused on the row, or said to be not saved. Never silent. */
describe('the review of a file with Expiry and Batch columns for new products', () => {
  const dated = ['Product', 'Size', 'MRP', 'Qty', 'Expiry', 'Batch'];
  const draftsOf = (file: string[][]) => buildDrafts(file, suggest(dated), shelf);
  const sizedReview = (locale: 'en' | 'hi', drafts: ProductDraft[]) =>
    inIntl(locale, createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf, categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, sizesOn: true, onBack: () => {}, onImported: () => {} }));

  it('a batch number with no date is refused on its row, with the Expiry and Batch cells to fix it', () => {
    const html = review('en', draftsOf([['Amul Paneer 200 g', '', '95', '8', '', 'AP-4']]));
    expect(html).toContain('A batch number needs the expiry date. Write the date on the pack, or clear Batch.');
    expect(html).toContain('Fix 1 row first');
    expect(html).toContain('aria-label="Row 1, Expiry date (on the pack)"');
    expect(html).toContain('aria-label="Row 1, Batch"');
    expect(review('hi', draftsOf([['Amul Paneer 200 g', '', '95', '8', '', 'AP-4']]))).toContain(hi.products.import.problems.batchNoDate);
  });

  it('a good date blocks nothing', () => {
    const html = review('en', draftsOf([['Amul Butter 500 g', '', '285', '24', '31/05/2099'.replace('2099', String(new Date().getFullYear() + 1)), 'AB-118']]));
    expect(html).toContain('Import 1 product');
    expect(html).not.toContain('Fix 1 row first');
  });

  it('a new product with sizes says its date is not saved, in both languages, and still goes in', () => {
    const file = [['Dabur Honey', '250 g', '120', '4', '31/03/2028', 'DH-1']];
    const html = sizedReview('en', draftsOf(file));
    expect(html).toContain(en.products.import.notes.expirySizes);
    expect(html).toContain('Import 1 product');
    expect(sizedReview('hi', draftsOf(file))).toContain(hi.products.import.notes.expirySizes);
  });

  it('after the import the screen says how many dates were not saved', () => {
    const drafts = draftsOf([['Dabur Honey', '250 g', '120', '4', '31/03/2028', 'DH-1']]);
    const result = { created: 1, updated: 0, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [], sizesCreated: 1, sizesUpdated: 0 } as unknown as ProductImportResult;
    const done = (locale: 'en' | 'hi') => inIntl(locale, createElement(ImportProductDone, { result, drafts, addStock: false, headers: dated, map: suggest(dated), onClose: () => {} }));
    expect(done('en')).toContain('The expiry date of 1 row was not saved.');
    expect(done('hi')).toContain('1 पंक्ति की एक्सपायरी तारीख़ सेव नहीं हुई।');
  });
});

/**
 * Code review 2026-12-29 #3 — the dashboard can be one deploy ahead of the API. An API from before a new product kept its date
 * takes the date, drops it, and answers with no `datesSaved`: the Done screen then says the dates were not saved.
 */
describe('after the import, against an API that says how many dates it saved — or does not say', () => {
  const dated = ['Product', 'MRP', 'Qty', 'Expiry', 'Batch'];
  const drafts = buildDrafts([['Amul Butter 500 g', '285', '24', '31/05/2027', 'AB-118'], ['Britannia Bread 400 g', '45', '12', '04/01/2027', '']], suggest(dated), shelf);
  const base = { created: 2, updated: 0, stockAdded: 0, unitsAdded: 0, categoriesCreated: 0, categoryNames: [] };
  const done = (result: object, locale: 'en' | 'hi' = 'en') =>
    inIntl(locale, createElement(ImportProductDone, { result: result as unknown as ProductImportResult, drafts, addStock: false, headers: dated, map: suggest(dated), onClose: () => {} }));

  it('the API saved both: nothing is said to be lost', () => {
    expect(done({ ...base, datesSaved: 2 })).not.toContain('not saved');
  });

  it('an API a deploy behind (no answer): both dates are said to be not saved, in both languages', () => {
    expect(done(base)).toContain('The expiry dates of 2 rows were not saved.');
    expect(done(base, 'hi')).toContain('2 पंक्तियों की एक्सपायरी तारीख़ सेव नहीं हुई।');
  });

  it('the API saved one of the two: the other is said', () => {
    expect(done({ ...base, datesSaved: 1 })).toContain('The expiry date of 1 row was not saved.');
  });
});

/**
 * Code review 2026-12-29, sixth pass #1 · #2 — the review draws the cells of the ONE list (`without`): no "Bought for" cell for
 * a viewer who is not sent cost, and for a business that keeps no count the HSN cell (kept, printed on the bill) and none of the
 * five the columns step calls "Not used".
 */
describe('the review draws only the fields that are offered here', () => {
  const file = ['Product', 'MRP', 'Bought for', 'HSN', 'Brand'];
  // A name over 120 characters: the row opens with every cell (its problem is about no single field).
  const long = 'Amul Butter '.repeat(11);
  const drafts = buildDrafts([[long, '285', '252', '0405', 'Amul']], suggest(file), shelf);
  const reviewWithout = (without?: string[]) =>
    inIntl('en', createElement(ImportProductReview, { drafts, setDrafts: () => {}, shelf, categories: [], branchId: 'loc', addStock: false, setAddStock: () => {}, onBack: () => {}, onImported: () => {}, ...(without ? { without } : {}) } as never));

  it('everything offered: the cost, HSN and Brand cells are there', () => {
    const html = reviewWithout();
    expect(html).toContain('aria-label="Row 1, Bought for (₹)"');
    expect(html).toContain('aria-label="Row 1, HSN code"');
    expect(html).toContain('aria-label="Row 1, Brand"');
  });

  it('a viewer who is not sent cost has no cost cell to type in', () => {
    const html = reviewWithout(['cost']);
    expect(html).not.toContain('aria-label="Row 1, Bought for (₹)"');
    expect(html).toContain('aria-label="Row 1, Sell price (₹)"');
  });

  it('a business that keeps no count: the HSN cell, and no Stock, Barcode, SKU, Low-stock or Brand cell', () => {
    const html = reviewWithout(['stock', 'lowStock', 'barcode', 'sku', 'brand', 'colour', 'supplier', 'expiry', 'batch']);
    expect(html).toContain('aria-label="Row 1, HSN code"');
    for (const gone of ['Stock', 'Barcode', 'SKU', 'Low-stock alert at', 'Brand']) expect(html, gone).not.toContain(`aria-label="Row 1, ${gone}"`);
  });
});

/** Code review 2026-12-29, sixth pass #3 — the API says 0 when it saved none of the dates it was sent: that is not an older API. */
describe('after the import, when the API says it saved none of the dates', () => {
  const dated = ['Product', 'MRP', 'Qty', 'Expiry', 'Batch'];
  const kept = shelfProduct({ id: 'p9', name: 'Amul Butter 500 g', barcode: null, hasExpiry: true } as Partial<Product>);
  const drafts = buildDrafts([['Amul Butter 500 g', '285', '24', '31/05/2027', 'AB-118']], suggest(dated), [kept]);
  const base = { created: 0, updated: 0, stockAdded: 1, unitsAdded: 24, categoriesCreated: 0, categoryNames: [] };
  const done = (result: object) =>
    inIntl('en', createElement(ImportProductDone, { result: result as unknown as ProductImportResult, drafts, addStock: true, headers: dated, map: suggest(dated), onClose: () => {} }));

  it('a delivery row whose date was sent and not saved is said', () => {
    expect(done({ ...base, datesSaved: 0 })).toContain('The expiry date of 1 row was not saved.');
  });

  it('saved: nothing is said; an API a deploy behind saved a delivery\u2019s date then as now', () => {
    expect(done({ ...base, datesSaved: 1 })).not.toContain('not saved');
    expect(done(base)).not.toContain('not saved');
  });
});

/**
 * Code review 2026-12-29, seventh pass #1 — the review reads "already expired" on the business's own day. A window of every zone
 * on earth let yesterday's date through: the row went to the API, which refused the import, one row at a time.
 */
describe('the review refuses yesterday\u2019s date on its row, on the business\u2019s own day', () => {
  const dated = ['Product', 'MRP', 'Qty', 'Expiry'];
  const at = (now: string, date: string) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    try {
      return review('en', buildDrafts([['Amul Dahi 400 g', '65', '8', date]], suggest(dated), shelf));
    } finally {
      vi.useRealTimers();
    }
  };

  it('11:30 in the morning in India on 29 Dec: a pack dated 28 Dec is refused, one dated 29 Dec is not', () => {
    // 06:00 UTC: it is still 28 Dec twelve hours behind UTC, and the shop's day is the 29th.
    const gone = at('2026-12-29T06:00:00Z', '28/12/2026');
    // (The sentence has an apostrophe, which the markup escapes: its first words are enough.)
    expect(en.products.import.problems.expiryPast).toContain('This has already expired');
    expect(gone).toContain('This has already expired');
    expect(gone).toContain('Fix 1 row first');
    const good = at('2026-12-29T06:00:00Z', '29/12/2026');
    expect(good).not.toContain('Fix 1 row first');
    expect(good).toContain('Import 1 product');
  });
});
