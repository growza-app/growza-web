/**
 * Jira GRW-758 — the restaurant's Reports tabs, in order. A plain module, not the client component's: the server page reads
 * this list to pick the tab a link asked for, and a value exported from a 'use client' file is only a reference on the server.
 */
export type RestaurantTab = 'overview' | 'sales' | 'items' | 'inventory' | 'customers' | 'delivery' | 'tips' | 'expenses';
// Owner, 2026-11-26 — Guests third, right after the money, instead of second last.
// Jira GRW-789 — Expenses last; it reads its own days (ExpensesReport).
// Jira GRW-794 — Delivery apps after Inventory, for a business that takes Swiggy or Zomato orders; it reads its own weeks.
export const RESTAURANT_TABS: readonly RestaurantTab[] = ['overview', 'sales', 'customers', 'items', 'inventory', 'delivery', 'tips', 'expenses'];
