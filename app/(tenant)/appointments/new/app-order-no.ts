/** Jira GRW-809 — an order number is one app's: it never goes with the order to another app, or to the counter. */
export const orderNoAfter = (from: string, to: string, orderNo: string): string => (from === to ? orderNo : '');
