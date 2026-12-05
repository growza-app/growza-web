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

/** Fix pass (D16) — who may open a Done order again: the owner and a manager (D3), as the API now allows. Null role = the owner's own login. */
export function mayReopenOrder(role: string | null | undefined): boolean {
  return role == null || role === 'owner' || role === 'manager';
}

/**
 * Fix pass — the request id for Close or Re-open: one per ACTION, kept for a retry of that same action after a dropped answer. A
 * Close whose answer was lost, then a Re-open, must not send Close's id (the API would answer it with the stored close).
 */
export function settleKey(slot: { what: 'close' | 'reopen'; key: string } | null, what: 'close' | 'reopen', fresh: () => string): { what: 'close' | 'reopen'; key: string } {
  return slot && slot.what === what ? slot : { what, key: fresh() };
}

/**
 * Fix pass — the first line of an order being saved whose product was deleted since ("Socks · M"), or null. Such a line cannot be sent
 * back as an edit (it has no product to name), and the API takes off every line not sent: the page refuses instead of losing it unsaid.
 */
export function goneLine(lines: ReadonlyArray<{ productId: string | null; name: string; sizeLabel: string | null }>): string | null {
  const l = lines.find((x) => x.productId === null);
  return l ? (l.sizeLabel ? `${l.name} · ${l.sizeLabel}` : l.name) : null;
}
