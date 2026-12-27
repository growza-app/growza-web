import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import enJson from '../../../../messages/en.json';
import hiJson from '../../../../messages/hi.json';
import type { StockReportPage, StockReportQuery, StockReportSize, StockReportStyle, StockReportTotals } from '../../lib/api-types';
import { stockReportParams } from '../../lib/stock-report-params';
import { chipCounts, chipLabel, filterStyles, filtersOnlyThePage, foldLine, hasSizes, matchingStyles, missingCostLine, PAGE_SIZE, readStockPage, stockQuery, wholeRupees } from './stock-report-view';

/**
 * Owner, 2026-12-27 — Reports › Stock, "enough information, not too much noise".
 *
 * Striker showed "All (20)" and "Missing cost (0)" while the card above said "11 sizes have no cost price", over 78 styles on
 * 4 pages: the chips counted the page in hand. "₹8,32,673.77" showed paise where every other report shows whole rupees. And
 * every size of every style made the page very long. These test what the rules DO, not how they are written.
 */
const here = (f: string) => readFileSync(path.resolve(import.meta.dirname, f), 'utf8');
const client = here('./StockReportClient.tsx');
const css = readFileSync(path.resolve(import.meta.dirname, '../../styles/99-stock-report.css'), 'utf8');

const size = (label: string, stock: number, costMinor: string | null): StockReportSize => ({
  id: `${label}-${stock}-${costMinor}`,
  label,
  stock,
  costMinor,
  valueMinor: costMinor === null ? null : String(stock * Number(costMinor)),
});
function style(n: number, sizes: StockReportSize[]): StockReportStyle {
  const costed = sizes.filter((z) => z.valueMinor !== null);
  return {
    id: `style-${n}`,
    name: `Jersey ${n}`,
    categoryId: null,
    branchId: 'b1',
    branchName: 'Main',
    units: sizes.reduce((a, z) => a + z.stock, 0),
    valueMinor: costed.length === 0 ? null : String(costed.reduce((a, z) => a + Number(z.valueMinor), 0)),
    sizesWithoutCost: sizes.filter((z) => z.costMinor === null && z.stock !== 0).length,
    sizes,
  };
}
const totals = (o: Partial<StockReportTotals> = {}): StockReportTotals => ({
  styles: 78, sizes: 312, units: 1_917, valueMinor: '83267377', sizesWithoutCost: 11, sizesWithCost: 301, negativeSizes: 0,
  stylesMissingCost: 6, stylesZeroOrBelow: 9, ...o,
});
/** The API, as the screen calls it: what it was asked, and a page of `rows` with `t` as its totals. */
function apiOf(rows: StockReportStyle[], t: StockReportTotals) {
  const asked: StockReportQuery[] = [];
  const read = async (q: StockReportQuery): Promise<StockReportPage> => {
    asked.push(q);
    return { styles: rows, totals: t, neverCounted: false, page: q.page ?? 1, pageSize: q.pageSize ?? PAGE_SIZE };
  };
  return { read, asked };
}
const en = createTranslator({ locale: 'en', messages: enJson, namespace: 'products.stockReport' }) as unknown as (k: string, v?: { count: number }) => string;
const hiT = createTranslator({ locale: 'hi', messages: hiJson, namespace: 'products.stockReport' }) as unknown as (k: string, v?: { count: number }) => string;

describe('the chips count every style, and a chip asks the API for its own styles', () => {
  it('Striker: 78 styles over 4 pages — the chips say the API’s counts, not the 20 in hand', () => {
    expect(chipCounts(totals())).toEqual({ all: 78, missing_cost: 6, zero_or_neg: 9 });
    expect(chipLabel('all', 78, en)).toBe('All (78)');
    expect(chipLabel('missing_cost', 6, en)).toBe('Missing cost (6)');
    expect(chipLabel('zero_or_neg', 9, hiT)).toBe('शून्य / माइनस (9)');
  });

  it('an older API that sends no counts gets chips with no number, never a wrong one', () => {
    const old = totals({ stylesMissingCost: undefined, stylesZeroOrBelow: undefined });
    const counts = chipCounts(old);
    expect(counts).toEqual({ all: 78, missing_cost: null, zero_or_neg: null });
    expect(chipLabel('missing_cost', counts.missing_cost, en)).toBe('Missing cost');
    expect(chipLabel('zero_or_neg', counts.zero_or_neg, en)).toBe('Zero / Below zero');
    expect(chipLabel('missing_cost', null, hiT)).toBe('लागत नहीं');
    // It ignores `filter`, so the pages are over every style.
    expect(matchingStyles(old, 'missing_cost')).toBe(78);
  });

  it('a chip is the request’s `filter`, one page of 20; "All" sends none', async () => {
    const { read, asked } = apiOf([], totals());
    await readStockPage(read, stockQuery({ branch: 'b-1', categoryId: '', q: 'jersey', page: 1, filter: 'missing_cost' }), 'missing_cost');
    await readStockPage(read, stockQuery({ branch: '', categoryId: 'c-9', q: '', page: 1, filter: 'all' }), 'all');
    expect(asked).toEqual([
      { location: 'b-1', categoryId: undefined, q: 'jersey', page: 1, pageSize: 20, filter: 'missing_cost' },
      { location: undefined, categoryId: 'c-9', q: '', page: 1, pageSize: 20 },
    ]);
    expect(asked.map(stockReportParams)).toEqual(['location=b-1&q=jersey&page=1&pageSize=20&filter=missing_cost', 'categoryId=c-9&page=1&pageSize=20']);
  });

  it('pages a chip by its own count: page 2 of "Missing cost" with 26 such styles', async () => {
    expect(matchingStyles(totals({ stylesMissingCost: 26 }), 'missing_cost')).toBe(26);
    expect(matchingStyles(totals(), 'all')).toBe(78);
    const rows = Array.from({ length: 6 }, (_, i) => style(i, [size('S', 2, null)]));
    const res = await readStockPage(apiOf(rows, totals({ stylesMissingCost: 26 })).read, stockQuery({ branch: '', categoryId: '', q: '', page: 2, filter: 'missing_cost' }), 'missing_cost');
    expect(res).toEqual({ data: expect.objectContaining({ styles: rows }) });
  });

  it('a page that emptied under the person steps back to the last page with styles', async () => {
    // Page 4 of All, then "Missing cost" holds 26 styles: 2 pages.
    const narrowed = await readStockPage(apiOf([], totals({ stylesMissingCost: 26 })).read, stockQuery({ branch: '', categoryId: '', q: '', page: 4, filter: 'missing_cost' }), 'missing_cost');
    expect(narrowed).toEqual({ stepBackTo: 2 });
    // Nothing at all matches: page 1 is shown (empty), not a step back.
    const none = await readStockPage(apiOf([], totals({ stylesZeroOrBelow: 0 })).read, stockQuery({ branch: '', categoryId: '', q: '', page: 1, filter: 'zero_or_neg' }), 'zero_or_neg');
    expect(none).toEqual({ data: expect.objectContaining({ styles: [] }) });
  });

  it('an older API sends every style under a chip: the page in hand is filtered as a safety net', () => {
    const rows = [style(1, [size('S', 2, '100')]), style(2, [size('S', 2, null)]), style(3, [size('S', 0, '100')])];
    expect(filterStyles(rows, 'missing_cost').map((s) => s.id)).toEqual(['style-2']);
    expect(filterStyles(rows, 'zero_or_neg').map((s) => s.id)).toEqual(['style-3']);
    expect(filterStyles(rows, 'all')).toHaveLength(3);
  });

  it('an older API: a chip filters only the page in hand, says so, and keeps the pages instead of "nothing matches"', () => {
    const old = totals({ stylesMissingCost: undefined, stylesZeroOrBelow: undefined });
    expect(filtersOnlyThePage(old, 'missing_cost')).toBe(true);
    expect(filtersOnlyThePage(old, 'zero_or_neg')).toBe(true);
    expect(filtersOnlyThePage(old, 'all')).toBe(false);
    expect(filtersOnlyThePage(totals(), 'missing_cost')).toBe(false);
    // Page 1 of an older API: the top 20 by worth, none with a missing cost. The chip's page is empty, but 78 styles remain to page.
    const top = Array.from({ length: 20 }, (_, i) => style(i, [size('S', 2, '100')]));
    expect(filterStyles(top, 'missing_cost')).toEqual([]);
    expect(matchingStyles(old, 'missing_cost')).toBe(78);
    expect(client).toContain('data.totals.styles === 0 || data.neverCounted || (visibleStyles.length === 0 && !pageOnly)');
    expect(client).toMatch(/\{pageOnly \? \(\s*<p className="srp-hint" role="status">\s*\{t\('pageOnlyNote'\)\}/);
    expect(en('pageOnlyNote')).toBe('Counts need the latest update. Showing matches on this page only.');
    expect(hiT('pageOnlyNote')).toBe('गिनती के लिए नया अपडेट चाहिए। सिर्फ़ इस पेज के मिलते स्टाइल दिख रहे हैं।');
  });

  it('the screen reads one page at a time, the chip in the request, and pages by the chip’s count', () => {
    expect(client).toContain('readStockPage(api.stockReport, stockQuery({ branch, categoryId: liveCategory, q, page: livePage, filter: stockFilter }), stockFilter)');
    expect(client).toContain('<Pagination page={livePage} total={matchingStyles(data.totals, stockFilter)}');
    expect(client).not.toContain('readEveryStyle');
  });
});

describe('whole rupees, as every other report', () => {
  it('the worth and a style’s worth have no paise', () => {
    expect(wholeRupees('83267377', 'en')).toBe('₹8,32,674');
    expect(wholeRupees('1427280', 'en')).toBe('₹14,273');
    expect(wholeRupees(1427249, 'en')).toBe('₹14,272');
    expect(wholeRupees(null, 'en')).toBe('—');
    expect(wholeRupees('83267377', 'hi')).not.toContain('.');
  });

  it('every amount on the tab goes through it, the thrown-away card too', () => {
    expect(client).toContain('const money = (minor: string | number | null) => wholeRupees(minor, locale);');
    expect(client).not.toContain('formatMoney');
    const thrown = here('./ThrownAwayCard.tsx');
    expect(thrown).toContain('const money = (minor: number) => wholeRupees(minor, locale);');
    expect(thrown).not.toContain('formatMoney');
  });
});

describe('a style’s sizes fold to one line', () => {
  const tEn = en as (k: string, v: { count: number }) => string;
  const tHi = hiT as (k: string, v: { count: number }) => string;
  const eight = style(1, [
    size('28', 0, '30000'),
    size('30', 4, '30000'),
    size('32', 0, '30000'),
    size('34', 5, null),
    size('36', -1, '30000'),
    size('38', 2, '30000'),
    size('40', 3, '30000'),
    size('42', 1, '30000'),
  ]);

  it('says how many sizes, how many at zero and below it, and keeps the missing cost on the line', () => {
    expect(foldLine(eight, tEn)).toEqual({ line: '8 sizes · 2 at zero · 1 below zero', noCost: '1 size has no cost price' });
    const four = style(2, ['S', 'M', 'L', 'XL'].map((l) => size(l, 3, '20000')));
    expect(foldLine(four, tEn)).toEqual({ line: '4 sizes', noCost: null });
    expect(foldLine(style(3, [size('S', 2, null), size('M', 1, null)]), tEn).noCost).toBe('2 sizes have no cost price');
  });

  it('in Hindi', () => {
    expect(foldLine(eight, tHi)).toEqual({ line: '8 साइज़ · 2 शून्य पर · 1 शून्य से नीचे', noCost: '1 साइज़ की लागत कीमत नहीं है' });
    expect(tHi('showSizes', { count: 0 })).toBe('साइज़ देखें');
    expect(tHi('hideSizes', { count: 0 })).toBe('साइज़ छिपाएँ');
  });

  it('a product with no sizes has nothing to fold', () => {
    const plain = { ...style(4, [size('Jersey 4', 5, '10000')]) };
    expect(hasSizes(plain)).toBe(false);
    expect(hasSizes(eight)).toBe(true);
  });

  it('at 344px the wide table scrolls inside its own box, so the Sizes column and its button are reached (blind QA 2026-12-27)', () => {
    const box = /\n\.srp-table-card \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(box).toContain('overflow-x: auto;');
    expect(box).not.toMatch(/overflow:\s*hidden/);
    expect(client).toContain(`<div className="srp-table-card" role="region" aria-label={t('tableLabel')} tabIndex={0}>`);
    expect(en('tableLabel')).toBe('Stock by style (scrolls sideways)');
    expect(hiT('tableLabel')).toBe('स्टाइल के हिसाब से स्टॉक (बगल में खिसकाएँ)');
  });

  it('the card and the table row show the line, and a 44px button opens the full list', () => {
    expect(client).toContain('aria-expanded={open}');
    expect(client).toContain('aria-controls={listId}');
    expect(client).toContain("{open ? t('hideSizes') : t('showSizes')}");
    expect(client.match(/<SizeFold style=/g)).toHaveLength(2);
    // A product with no sizes keeps its count pill in the table (review 2026-12-27): a list of one, nothing to fold.
    expect(client).toContain('{hasSizes(s) ? <SizeFold style={s} count={count} /> : <SizeList style={s} count={count} />}');
    expect(css).toMatch(/\.srp-fold-btn \{[^}]*min-height: 2\.75rem;/);
  });
});

describe('the cost card names the uncosted sizes and the products that hold them', () => {
  type T = (k: string, v: Record<string, number>) => string;
  const enL = en as unknown as T;
  const hiL = hiT as unknown as T;
  /** The API's totals over these styles (reports.stock.ts): the chip's count and the card's products, apart. */
  const totalsOf = (styles: StockReportStyle[]): StockReportTotals =>
    totals({
      styles: styles.length,
      sizesWithoutCost: styles.reduce((a, s) => a + s.sizesWithoutCost, 0),
      stylesMissingCost: filterStyles(styles, 'missing_cost').length,
      stylesWithUncostedSizes: styles.filter((s) => s.sizesWithoutCost > 0).length,
    });
  /** S costed, M not, both on the shelf: its S is in the worth. */
  const partly = (n: number) => style(n, [size('S', 2, '40000'), size('M', 3, null)]);
  /** No cost and nothing on the shelf: the chip holds it, but it holds none of the uncosted sizes. */
  const emptyNoCost = style(90, [size('S', 0, null), size('M', 0, null)]);

  it('partly costed products and a zero-stock product with no cost: the card counts only the products holding the sizes, the chip all', () => {
    const t = totalsOf([partly(1), partly(2), style(3, [size('S', 1, null), size('M', 4, null), size('L', 2, '30000')]), emptyNoCost]);
    expect(t).toMatchObject({ sizesWithoutCost: 4, stylesWithUncostedSizes: 3, stylesMissingCost: 4 });
    expect(missingCostLine(t, enL)).toBe('4 sizes in 3 products have no cost price, so they are not in this worth.');
    expect(missingCostLine(t, hiL)).toBe('3 प्रोडक्ट के 4 साइज़ की लागत कीमत नहीं है, इसलिए वे इस कीमत में शामिल नहीं हैं।');
    expect(chipLabel('missing_cost', chipCounts(t).missing_cost, en)).toBe('Missing cost (4)');
  });

  it('as many sizes as products (one uncosted size each, the rest costed): still names both, never "the products are not in this worth"', () => {
    const t = totalsOf([partly(1), partly(2), partly(3), partly(4), partly(5)]);
    expect(t).toMatchObject({ sizesWithoutCost: 5, stylesWithUncostedSizes: 5, stylesMissingCost: 5 });
    expect(missingCostLine(t, enL)).toBe('5 sizes in 5 products have no cost price, so they are not in this worth.');
    expect(missingCostLine(t, hiL)).toBe('5 प्रोडक्ट के 5 साइज़ की लागत कीमत नहीं है, इसलिए वे इस कीमत में शामिल नहीं हैं।');
  });

  it('one product holding several: "3 sizes in 1 product"', () => {
    const t = totalsOf([style(1, [size('S', 1, null), size('M', 2, null), size('L', 1, null), size('XL', 2, '10000')]), emptyNoCost]);
    expect(t).toMatchObject({ sizesWithoutCost: 3, stylesWithUncostedSizes: 1, stylesMissingCost: 2 });
    expect(missingCostLine(t, enL)).toBe('3 sizes in 1 product have no cost price, so they are not in this worth.');
    expect(missingCostLine(t, hiL)).toBe('1 प्रोडक्ट के 3 साइज़ की लागत कीमत नहीं है, इसलिए वे इस कीमत में शामिल नहीं हैं।');
  });

  it('one size in one product: singular in both languages', () => {
    const t = totalsOf([style(1, [size('S', 2, '40000'), size('M', 1, null)])]);
    expect(t).toMatchObject({ sizesWithoutCost: 1, stylesWithUncostedSizes: 1 });
    expect(missingCostLine(t, enL)).toBe('1 size in 1 product has no cost price, so it is not in this worth.');
    expect(missingCostLine(t, hiL)).toBe('1 प्रोडक्ट के 1 साइज़ की लागत कीमत नहीं है, इसलिए वह इस कीमत में शामिल नहीं है।');
  });

  it('Striker, 11 sizes in 6 products', () => {
    const t = totals({ sizesWithoutCost: 11, stylesWithUncostedSizes: 6 });
    expect(missingCostLine(t, enL)).toBe('11 sizes in 6 products have no cost price, so they are not in this worth.');
    expect(missingCostLine(t, hiL)).toBe('6 प्रोडक्ट के 11 साइज़ की लागत कीमत नहीं है, इसलिए वे इस कीमत में शामिल नहीं हैं।');
  });

  it('an older API that sends no product count for the card keeps the sizes sentence, even when it sends the chip’s', () => {
    const old = totals({ stylesWithUncostedSizes: undefined });
    expect(old.stylesMissingCost).toBe(6);
    expect(missingCostLine(old, enL)).toBe('11 sizes have no cost price, so they are not in this worth.');
    expect(missingCostLine(old, hiL)).toBe('11 साइज़ की लागत कीमत नहीं है, इसलिए वे इस कीमत में शामिल नहीं हैं।');
    expect(missingCostLine(totals({ sizesWithoutCost: 1, stylesWithUncostedSizes: undefined }), enL)).toBe('1 size has no cost price, so it is not in this worth.');
    expect(missingCostLine(totals({ sizesWithoutCost: 1, stylesWithUncostedSizes: undefined }), hiL)).toBe('1 साइज़ की लागत कीमत नहीं है, इसलिए वह इस कीमत में शामिल नहीं है।');
  });
});
