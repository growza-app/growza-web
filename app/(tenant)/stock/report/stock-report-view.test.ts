import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { StockReportPage, StockReportSize, StockReportStyle } from '../../lib/api-types';
import { filterCounts, filterStyles, foldLine, hasSizes, pageOf, READ_PAGE_SIZE, readEveryStyle, wholeRupees } from './stock-report-view';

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
/** A shop of `total` styles: the costed ones first (the server ranks by worth), the ones with no cost price last. */
function shop(total: number, withoutCost: number, zeroAt: number[] = []): StockReportStyle[] {
  return Array.from({ length: total }, (_, i) =>
    i >= total - withoutCost
      ? style(i, [size('S', 3, null), size('M', 2, null)])
      : style(i, [size('S', zeroAt.includes(i) ? 0 : 4, '35000'), size('M', 6, '35000')]),
  );
}
/** The API: pages of the styles, and totals over every one of them. */
function serverOf(styles: StockReportStyle[]) {
  const asked: Array<[number, number]> = [];
  const readPage = async (page: number, pageSize: number): Promise<StockReportPage> => {
    asked.push([page, pageSize]);
    return {
      styles: styles.slice((page - 1) * pageSize, page * pageSize),
      totals: { styles: styles.length, sizes: styles.length * 2, units: 0, valueMinor: '0', sizesWithoutCost: 0, sizesWithCost: 0, negativeSizes: 0 },
      neverCounted: false,
      page,
      pageSize,
    };
  };
  return { readPage, asked };
}

describe('the chips count every style, not the page in hand', () => {
  it('Striker: 78 styles, the 6 with no cost price at the end — one read, and the chips say 78 and 6', async () => {
    const { readPage, asked } = serverOf(shop(78, 6, [3, 40]));
    const all = await readEveryStyle(readPage);
    expect(asked).toEqual([[1, READ_PAGE_SIZE]]);
    expect(filterCounts(all.styles)).toEqual({ all: 78, missing_cost: 6, zero_or_neg: 2 });
    // The old count, over the first 20 only, was "Missing cost (0)".
    expect(filterCounts(all.styles.slice(0, 20)).missing_cost).toBe(0);
  });

  it('a shop larger than one read is read page after page, every style once, with the server’s totals', async () => {
    const styles = shop(2 * READ_PAGE_SIZE + 30, 9);
    const { readPage, asked } = serverOf(styles);
    const all = await readEveryStyle(readPage);
    expect(asked.map(([p]) => p)).toEqual([1, 2, 3]);
    expect(all.styles.map((s) => s.id)).toEqual(styles.map((s) => s.id));
    expect(all.totals.styles).toBe(styles.length);
    expect(filterCounts(all.styles).missing_cost).toBe(9);
  });

  it('a style that moved across a page edge between two reads is kept once', async () => {
    const styles = shop(READ_PAGE_SIZE + 5, 0);
    const readPage = async (page: number, pageSize: number): Promise<StockReportPage> => {
      const base = await serverOf(styles).readPage(page, pageSize);
      // The second read starts one style early: the last style of page 1 is sent again.
      return page === 2 ? { ...base, styles: styles.slice(pageSize - 1, 2 * pageSize) } : base;
    };
    const all = await readEveryStyle(readPage);
    expect(all.styles).toHaveLength(styles.length);
  });

  it('a filter shows every style it counts, across the screen’s pages', () => {
    const styles = shop(78, 26);
    const missing = filterStyles(styles, 'missing_cost');
    expect(missing).toHaveLength(26);
    expect(pageOf(missing, 1).rows).toHaveLength(20);
    expect(pageOf(missing, 2).rows).toHaveLength(6);
    // Page 4 of All, then the filter narrows to 2 pages: the screen steps back to the last one rather than showing nothing.
    expect(pageOf(missing, 4)).toMatchObject({ page: 2 });
    expect(pageOf([], 3)).toEqual({ page: 1, rows: [] });
  });

  it('the screen counts and pages what it read, and turns the page itself', () => {
    expect(client).toContain('const counts = filterCounts(allStyles);');
    expect(client).toContain("t('filterMissingCost', { count: counts.missing_cost })");
    expect(client).toContain('const shown = pageOf(visibleStyles, livePage);');
    expect(client).not.toContain('pageStyles');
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
  const tEn = createTranslator({ locale: 'en', messages: en, namespace: 'products.stockReport' }) as unknown as (k: string, v: { count: number }) => string;
  const tHi = createTranslator({ locale: 'hi', messages: hi, namespace: 'products.stockReport' }) as unknown as (k: string, v: { count: number }) => string;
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

  it('the card and the table row show the line, and a 44px button opens the full list', () => {
    expect(client).toContain('aria-expanded={open}');
    expect(client).toContain('aria-controls={listId}');
    expect(client).toContain("{open ? t('hideSizes') : t('showSizes')}");
    expect(client.match(/<SizeFold style=/g)).toHaveLength(2);
    expect(client).not.toMatch(/<td className="srp-td-sizes">\s*<SizeList/);
    expect(css).toMatch(/\.srp-fold-btn \{[^}]*min-height: 2\.75rem;/);
  });
});
