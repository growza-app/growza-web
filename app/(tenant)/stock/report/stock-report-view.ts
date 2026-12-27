import type { StockReportPage, StockReportQuery, StockReportStyle, StockReportTotals } from '../../lib/api-types';
import { formatMoney } from '../../lib/format';

/**
 * Owner, 2026-12-27 — "enough information, not too much noise" on Reports › Stock.
 *
 * The rules of the screen that are not drawing, kept here so they are tested by what they do:
 *   - the filter chips count EVERY style the search, category and branch let through, not the page in hand ("All (20)" and
 *     "Missing cost (0)" beside "11 sizes have no cost price" over 78 styles). The API counts them (`stylesMissingCost`,
 *     `stylesZeroOrBelow`) and pages a chip's styles itself (`filter=`), so the screen reads one page at a time;
 *   - every amount is whole rupees, as on every other report;
 *   - a style's sizes fold to one line ("8 sizes · 2 at zero").
 */

export type StockFilter = 'all' | 'missing_cost' | 'zero_or_neg';

/** Styles per page on the screen. */
export const PAGE_SIZE = 20;

/** Owner rule — whole rupees, Indian commas, no paise: the same rounding as `rupees` in RestaurantReports. */
export const wholeRupees = (minor: string | number | null, locale: string): string =>
  formatMoney(minor === null ? null : Math.round(Number(minor) / 100) * 100, 'INR', locale);

/** What the screen asks the API for: one page, and the chip as `filter` (none for "All"). */
export function stockQuery(o: { branch: string; categoryId: string; q: string; page: number; filter: StockFilter }): StockReportQuery & { page: number } {
  return {
    location: o.branch || undefined,
    categoryId: o.categoryId || undefined,
    q: o.q,
    page: o.page,
    pageSize: PAGE_SIZE,
    ...(o.filter === 'all' ? {} : { filter: o.filter }),
  };
}

/** How many styles each chip holds, over every style; null where an older API does not say (the chip then shows no number). */
export function chipCounts(totals: StockReportTotals): Record<StockFilter, number | null> {
  return { all: totals.styles, missing_cost: totals.stylesMissingCost ?? null, zero_or_neg: totals.stylesZeroOrBelow ?? null };
}

/** The chip's words: "Missing cost (6)", or "Missing cost" when the count is not known — never a wrong number. */
export function chipLabel(filter: StockFilter, count: number | null, t: (key: string, values?: { count: number }) => string): string {
  const key = filter === 'all' ? 'filterAll' : filter === 'missing_cost' ? 'filterMissingCost' : 'filterZeroOrNeg';
  return count === null ? t(`${key}Plain`) : t(key, { count });
}

/**
 * An older API sends no chip counts and ignores `filter=`: a chip can then filter only the page in hand, so the screen says so and
 * keeps the pages, instead of "nothing matches" over a page that was never filtered on the server.
 */
export function filtersOnlyThePage(totals: StockReportTotals, filter: StockFilter): boolean {
  return filter !== 'all' && (totals.stylesMissingCost === undefined || totals.stylesZeroOrBelow === undefined);
}

/** How many styles the chosen chip holds, for the pages: an older API that ignores `filter` pages every style. */
export function matchingStyles(totals: StockReportTotals, filter: StockFilter): number {
  return chipCounts(totals)[filter] ?? totals.styles;
}

/**
 * One page from the API. A page that emptied under the person (a sale or a filter narrowed the list) is not shown as nothing:
 * the answer is the last page that has styles, to read instead.
 */
export async function readStockPage(
  read: (q: StockReportQuery) => Promise<StockReportPage>,
  query: StockReportQuery & { page: number },
  filter: StockFilter,
): Promise<{ data: StockReportPage } | { stepBackTo: number }> {
  const res = await read(query);
  const matching = matchingStyles(res.totals, filter);
  if (res.styles.length === 0 && matching > 0 && query.page > 1) return { stepBackTo: Math.max(1, Math.ceil(matching / PAGE_SIZE)) };
  return { data: res };
}

/** A style the "Missing cost" chip holds: no worth at all, or a size on the shelf with no cost price (the API's own rule). */
export const isMissingCost = (s: StockReportStyle): boolean => s.valueMinor === null || s.sizesWithoutCost > 0;
/** A style the "Zero / Below zero" chip holds. */
export const isZeroOrBelow = (s: StockReportStyle): boolean => s.sizes.some((z) => z.stock <= 0);

/** The page's styles under the chip: what the API already filtered, and the page in hand from an older API that does not filter. */
export function filterStyles(styles: StockReportStyle[], filter: StockFilter): StockReportStyle[] {
  return filter === 'missing_cost' ? styles.filter(isMissingCost) : filter === 'zero_or_neg' ? styles.filter(isZeroOrBelow) : styles;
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

/**
 * Owner, 2026-12-27 — the cost card said "11 sizes have no cost price" beside the chip "Missing cost (6)": sizes beside products,
 * so one looked wrong. The chip keeps counting products (its number is the cards it shows); the card names the sizes and the
 * products that hold them: "11 sizes in 6 products have no cost price". Its products are `stylesWithUncostedSizes`, not the chip's
 * `stylesMissingCost`: the chip also holds a product with no cost and nothing on the shelf, which holds none of the sizes. An older
 * API that sends no such count keeps the sizes sentence.
 */
export function missingCostLine(totals: StockReportTotals, t: (key: string, values: Record<string, number>) => string): string {
  const products = totals.stylesWithUncostedSizes;
  if (products === undefined) return t('withoutCost', { count: totals.sizesWithoutCost });
  return t('withoutCostInProducts', { sizes: totals.sizesWithoutCost, products });
}
