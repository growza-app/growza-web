import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { branchFromAddress, resolveBranchState } from '../lib/branch-context';
import { branchInAddress, oneBranchOnly } from '../lib/branch-routes';

/**
 * Develop QA 2026-12-27 — Reports said one branch and showed another.
 *
 * Striker Sports House, two branches. Sector 17 picked in the sidebar, then `/reports?view=overview&branch=all` opened
 * (a reload, a bookmark, a typed link): the picker said "All branches" — it read the address — while every card fetched
 * `location=<Sector 17>` — they read the remembered choice. Sales ₹1,53,603 under "All branches" (all was ₹2,18,648).
 *
 * The rule the server pages already follow (Stock, Services, Clients): on a screen drawn from `?branch=`, the address is
 * what the person asked for. `BranchProvider` now gives it to `resolveBranchState` the same way, so the cards, the
 * picker and the requests read one answer.
 */
const src = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const BRANCHES = [
  { id: 's17', name: 'Sector 17' },
  { id: 's35', name: 'Sector 35' },
];
/** What the dashboard reads on a screen: the address's ask where it has one, else the remembered choice. */
const onScreen = (pathname: string, inAddress: string | null, remembered: string | null, role = 'owner', memberLocationId: string | null = null) => {
  const fromAddress = branchFromAddress(pathname, inAddress, BRANCHES);
  return resolveBranchState({ branches: BRANCHES, role, memberLocationId, wanted: fromAddress === undefined ? remembered : fromAddress });
};

describe('the branch a screen drawn from its address is looking at', () => {
  it('is "all branches" at ?branch=all, even with Sector 17 remembered — the bug', () => {
    expect(onScreen('/reports', 'all', 's17').choice).toBeNull();
  });

  it('is the branch the address names, over the one remembered', () => {
    expect(onScreen('/reports', 's35', 's17').choice).toBe('s35');
  });

  it('is the remembered one when the address names none, or a closed or mistyped id', () => {
    expect(onScreen('/reports', null, 's17').choice).toBe('s17');
    expect(onScreen('/reports', 'gone', 's17').choice).toBe('s17');
    expect(branchFromAddress('/reports', 'gone', BRANCHES)).toBeUndefined();
  });

  it('every Reports address counts (the hub, its tabs by ?view=, and the older pages under /reports)', () => {
    for (const p of ['/reports', '/reports/customers', '/reports/payments', '/reports/profit']) expect(branchFromAddress(p, 'all', BRANCHES)).toBeNull();
  });

  it('does not reach screens that follow the shared choice — Orders, Home, the Stock report and Reorder list', () => {
    for (const p of ['/orders', '/orders/returns', '/', '/stock/report', '/stock/order']) {
      expect(branchFromAddress(p, 'all', BRANCHES)).toBeUndefined();
      expect(onScreen(p, 'all', 's17').choice).toBe('s17');
    }
  });

  it('a one-branch screen at ?branch=all shows the main branch, as its server page draws (resolveBranchState)', () => {
    expect(onScreen('/stock', 'all', 's35').one).toBe('s17');
  });

  it('a receptionist held to a branch stays on it whatever the address says', () => {
    expect(onScreen('/reports', 'all', null, 'receptionist', 's35').choice).toBe('s35');
  });
});

describe('the screen, the picker and the requests read one answer', () => {
  // What the provider itself answers is rendered in components/branch-provider-address.test.ts.
  it('the picker names the provider\u2019s answer, not a second reading of the address', () => {
    const picker = src('../components/HeaderBranchPicker.tsx');
    expect(picker).not.toMatch(/params\.get\('branch'\)/);
    expect(picker).toMatch(/const shownId = oneOnly \? branch\.one : branch\.choice;/);
  });

  it('every Reports tab fetches the provider\u2019s choice (Overview to Returns, Stock, To buy, Expenses)', () => {
    for (const f of ['ShopReports.tsx', 'RestaurantReports.tsx', 'SalonReports.tsx', 'money/ExpensesReport.tsx', '../stock/report/StockReportClient.tsx', '../stock/order/OrderClient.tsx']) {
      expect(src(f), f).toMatch(/branchContext\.ready && branchContext\.multi \? \(branchContext\.choice \?\? ''\) : ''/);
    }
  });

  it('the Reports hubs remember the address\u2019s branch for every other screen (BranchUrlSync), as the older tabs do', () => {
    const page = src('page.tsx');
    expect(page.match(/<BranchUrlSync \/>/g)?.length).toBe(2);
    expect(page).toMatch(/<BranchUrlSync \/>\s*<div className="page-body srp-page">\s*\{mayOpenShopReports && areasOf\(me\)\.tables/);
    expect(page).toMatch(/<BranchUrlSync \/>\s*<div className="page-body srp-page">\s*\{\/\* The salon reads/);
  });

  it('a pick from inside a report moves the address too, or the address would hold the old branch', () => {
    expect(src('money/ExpensesReport.tsx')).toMatch(/onClick=\{\(\) => pickBranch\(home\)\}/);
    expect(src('../components/ChooseBranchHere.tsx')).toMatch(/const go = usePickBranch\(\);/);
  });
});

describe('code review 2026-12-27 — Inventory is drawn from its address, like Stock', () => {
  it('Stock, Suppliers and Reports carry ?branch=, so a pick there moves the address', () => {
    for (const p of ['/inventory', '/inventory/suppliers', '/inventory/reports']) expect(branchInAddress(p), p).toBe(true);
  });

  it('Stock and Suppliers show one branch (the server draws `.one`), so "All" is not offered there; Reports offers it', () => {
    expect(oneBranchOnly('/inventory')).toBe(true);
    expect(oneBranchOnly('/inventory/suppliers')).toBe(true);
    expect(oneBranchOnly('/inventory/reports')).toBe(false);
    // At ?branch=all the header names the branch the stock is drawn for: the main one, as InventoryScreen resolves it.
    expect(onScreen('/inventory', 'all', 's35').one).toBe('s17');
    expect(onScreen('/inventory/reports', 'all', 's35').choice).toBeNull();
  });

  it('Bookings and the demo chat stay off the list: their ?location= / ?branch= is not a branch drawn by the server', () => {
    for (const p of ['/appointments', '/try-whatsapp']) expect(branchInAddress(p), p).toBe(false);
  });

  it('nothing else moved: every other screen on the lists answers as before', () => {
    for (const p of ['/customers', '/services', '/products', '/stock', '/reports', '/availability', '/offers', '/packages', '/settings']) expect(branchInAddress(p), p).toBe(true);
    for (const p of ['/', '/orders', '/stock/report', '/stock/order', '/products/sell', '/attendance']) expect(branchInAddress(p), p).toBe(false);
    for (const p of ['/reports', '/customers', '/offers', '/stock/report']) expect(oneBranchOnly(p), p).toBe(false);
  });
});
