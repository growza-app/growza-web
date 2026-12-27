import { MAX_PAGE_SIZE } from '@growza-app/shared';
import type { StockReportPage, StockReportStyle } from '../../lib/api-types';
import { formatMoney } from '../../lib/format';

/**
 * Owner, 2026-12-27 — "enough information, not too much noise" on Reports › Stock.
 *
 * The rules of the screen that are not drawing, kept here so they are tested by what they do:
 *   - the filter chips count EVERY style the search, category and branch let through, not the page in hand ("All (20)" and
 *     "Missing cost (0)" beside "11 sizes have no cost price" over 78 styles);
 *   - every amount is whole rupees, as on every other report;
 *   - a style's sizes fold to one line ("8 sizes · 2 at zero").
 */

export type StockFilter = 'all' | 'missing_cost' | 'zero_or_neg';

/** Styles per page on the screen. */
export const PAGE_SIZE = 20;
/** Styles per read from the API: its own largest page, so a shop of 78 styles is one read. */
export const READ_PAGE_SIZE = MAX_PAGE_SIZE;
/** Reads in flight at once when a shop has more styles than one read holds. */
const READS_AT_ONCE = 4;

/** Owner rule — whole rupees, Indian commas, no paise: the same rounding as `rupees` in RestaurantReports. */
export const wholeRupees = (minor: string | number | null, locale: string): string =>
  formatMoney(minor === null ? null : Math.round(Number(minor) / 100) * 100, 'INR', locale);

/**
 * Every style that passes the filters, read from the API a page at a time. The API pages the report and sends totals over
 * all of it, but no count of styles with a missing cost or a size at zero, and no filter for them, so the screen reads
 * every page once and counts and filters what it holds. The totals stay the API's own, from the first read.
 */
export async function readEveryStyle(readPage: (page: number, pageSize: number) => Promise<StockReportPage>): Promise<StockReportPage> {
  const first = await readPage(1, READ_PAGE_SIZE);
  const pages = Math.ceil(first.totals.styles / READ_PAGE_SIZE);
  const styles = [...first.styles];
  for (let next = 2; next <= pages; next += READS_AT_ONCE) {
    const batch = Array.from({ length: Math.min(READS_AT_ONCE, pages - next + 1) }, (_, i) => readPage(next + i, READ_PAGE_SIZE));
    for (const res of await Promise.all(batch)) styles.push(...res.styles);
  }
  // A count that changed between two reads can move a style across a page edge: keep each style once.
  const seen = new Set<string>();
  const once = styles.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  return { ...first, styles: once, page: 1, pageSize: once.length };
}

/** A style the "Missing cost" chip holds: no worth at all, or a size on the shelf with no cost price. */
export const isMissingCost = (s: StockReportStyle): boolean => s.valueMinor === null || s.sizesWithoutCost > 0;
/** A style the "Zero / Below zero" chip holds. */
export const isZeroOrBelow = (s: StockReportStyle): boolean => s.sizes.some((z) => z.stock <= 0);

export function filterCounts(styles: StockReportStyle[]): Record<StockFilter, number> {
  return { all: styles.length, missing_cost: styles.filter(isMissingCost).length, zero_or_neg: styles.filter(isZeroOrBelow).length };
}

export function filterStyles(styles: StockReportStyle[], filter: StockFilter): StockReportStyle[] {
  return filter === 'missing_cost' ? styles.filter(isMissingCost) : filter === 'zero_or_neg' ? styles.filter(isZeroOrBelow) : styles;
}

/** One page of a list, and the page it really is (a filter that narrowed the list steps back to its last page). */
export function pageOf<T>(list: T[], page: number, pageSize = PAGE_SIZE): { page: number; rows: T[] } {
  const last = Math.max(1, Math.ceil(list.length / pageSize));
  const at = Math.min(Math.max(1, page), last);
  return { page: at, rows: list.slice((at - 1) * pageSize, at * pageSize) };
}

/** A product with no sizes is one "size" carrying its own name: it has nothing to fold. */
export const hasSizes = (s: StockReportStyle): boolean => s.sizes.length > 1 || s.sizes[0]?.label !== s.name;

/** The folded line of a style: how many sizes, how many at zero, how many below it, and how many have no cost price. */
export function sizeSummary(s: StockReportStyle): { sizes: number; zero: number; negative: number; withoutCost: number } {
  return {
    sizes: s.sizes.length,
    zero: s.sizes.filter((z) => z.stock === 0).length,
    negative: s.sizes.filter((z) => z.stock < 0).length,
    withoutCost: s.sizesWithoutCost,
  };
}

/** The folded line, in the reader's words: "8 sizes · 2 at zero · 1 below zero", and the missing cost said on its own. */
export function foldLine(s: StockReportStyle, t: (key: string, values: { count: number }) => string): { line: string; noCost: string | null } {
  const sum = sizeSummary(s);
  const parts = [t('foldSizes', { count: sum.sizes })];
  if (sum.zero > 0) parts.push(t('foldZero', { count: sum.zero }));
  if (sum.negative > 0) parts.push(t('foldNegative', { count: sum.negative }));
  return { line: parts.join(' · '), noCost: sum.withoutCost > 0 ? t('foldNoCost', { count: sum.withoutCost }) : null };
}
