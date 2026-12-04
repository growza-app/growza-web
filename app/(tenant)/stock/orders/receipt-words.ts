import type { SupplierOrderDetail } from '../../lib/api-types';

/**
 * Jira GRW-779 AC-03 — a Done order in one line: "Socks +2 · Caps 10 didn't come · Ball — not on the order". Empty when everything
 * came exactly as asked (the page then says "Everything came"). `t` is the `buying.receive` translator.
 */
export function doneSummary(order: Pick<SupplierOrderDetail, 'lines' | 'extras'>, t: (key: 'summaryExtra' | 'summaryShort' | 'summaryNotOnOrder', values: Record<string, string | number>) => string): string {
  const parts: string[] = [];
  for (const l of order.lines) {
    if (typeof l.came !== 'number') continue;
    const name = l.sizeLabel ? `${l.name} ${l.sizeLabel}` : l.name;
    if (l.came > l.qty) parts.push(t('summaryExtra', { name, n: l.came - l.qty }));
    else if (l.came < l.qty) parts.push(t('summaryShort', { name, n: l.qty - l.came }));
  }
  for (const e of order.extras ?? []) parts.push(t('summaryNotOnOrder', { name: e.sizeLabel ? `${e.name} ${e.sizeLabel}` : e.name }));
  return parts.join(' · ');
}
