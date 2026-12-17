import type { PayoutApp, PayoutAppSummary, PayoutCheckFile } from '../lib/api-types';

/**
 * Jira GRW-794 — the few sums the Delivery apps tab does over the API's per-app figures, as plain functions so they are read in one
 * place and tested without a browser. The API works out every order's group and money; here they are only added across apps.
 */

/** What the apps are short by: the extra commission taken, and the expected payout of orders missing from the file (FR-12). */
export function shortByMinor(apps: readonly Pick<PayoutAppSummary, 'chargedMore' | 'notInFile'>[]): number {
  return apps.reduce((a, x) => a + x.chargedMore.shortMinor + x.notInFile.shortMinor, 0);
}

/**
 * QA 2026-12-15 #2 — whether any live file of the chosen app (or of any app, for "Both") covers at least one of the days shown. With none, the
 * page has checked nothing, and "All paid" would read as a check that passed: the tab says "not checked" instead.
 */
export function anyFileCovers(files: readonly Pick<PayoutCheckFile, 'app' | 'from' | 'to'>[], app: PayoutApp | 'all', from: string, to: string): boolean {
  return files.some((f) => (app === 'all' || f.app === app) && f.from <= to && f.to >= from);
}

/** Cancelled out of all orders, whole percent; null with no orders (nothing to be a percentage of). */
export function cancelledPercent(cancelled: number, orders: number): number | null {
  if (orders <= 0) return null;
  return Math.round((cancelled / orders) * 100);
}

export type MoneyPartKey = 'bank' | 'commission' | 'gst' | 'ads' | 'tds' | 'other';

/**
 * Where the food money of delivered orders went, across apps (FR-14). The six parts add up to the food total exactly: `other` is what
 * the file took that is not a named column, and is shown even when 0 so the legend never changes shape between weeks. A negative
 * `other` (the app paid more than the food, e.g. a refund it covered) is shown as 0 and the bank part carries it.
 */
export function moneyParts(apps: readonly Pick<PayoutAppSummary, 'money'>[]): Array<{ key: MoneyPartKey; minor: number }> {
  const sum = (f: (m: PayoutAppSummary['money']) => number) => apps.reduce((a, x) => a + f(x.money), 0);
  const other = sum((m) => m.otherMinor);
  return [
    { key: 'bank', minor: sum((m) => m.bankMinor) + Math.min(other, 0) },
    { key: 'commission', minor: sum((m) => m.commissionMinor) },
    { key: 'gst', minor: sum((m) => m.commissionGstMinor) },
    { key: 'ads', minor: sum((m) => m.adsMinor) },
    { key: 'tds', minor: sum((m) => m.tdsMinor) },
    { key: 'other', minor: Math.max(other, 0) },
  ];
}
