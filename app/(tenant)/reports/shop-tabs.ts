/**
 * Owner, 2026-11-28 — a retail shop's Reports tabs, in order (ShopReports.tsx). A plain module, not the client component's:
 * the server page reads this list to pick the tab a link asked for (`?view=`), as restaurant-tabs.ts does.
 */
// Owner, 2026-11-28 — the Stock report and the Reorder list are tabs themselves, not a summary with links to them.
export type ShopTab = 'overview' | 'sales' | 'customers' | 'products' | 'stock' | 'reorder' | 'returns' | 'expenses';
// Jira GRW-789 — Expenses last; it reads its own days (ExpensesReport).
export const SHOP_TABS: readonly ShopTab[] = ['overview', 'sales', 'customers', 'products', 'stock', 'reorder', 'returns', 'expenses'];
