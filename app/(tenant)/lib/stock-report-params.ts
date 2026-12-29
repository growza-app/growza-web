import type { StockReportQuery } from './api-types';

/**
 * Jira GRW-631 — the filters of the stock report, as a query string (nothing for a filter that is not set).
 *
 * Owner, 2026-12-27 — and the screen's chip (`filter=missing_cost|zero_or_neg`), which the API applies before its paging. Its own
 * file so what the screen asks for is tested without loading the whole API client.
 */
export function stockReportParams(q: StockReportQuery): string {
  const p = new URLSearchParams();
  if (q.location) p.set('location', q.location);
  if (q.categoryId) p.set('categoryId', q.categoryId);
  if (q.q?.trim()) p.set('q', q.q.trim());
  if (q.page !== undefined) p.set('page', String(q.page));
  if (q.pageSize !== undefined) p.set('pageSize', String(q.pageSize));
  if (q.filter) p.set('filter', q.filter);
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  return p.toString();
}
