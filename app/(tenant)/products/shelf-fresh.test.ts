import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromDashboard } from '../lib/dashboard-root';
import { firstShelfOfLoad } from './shelf-fresh';

/**
 * Owner, 2026-12-26 — Badminton Shoes: size 10 raised by one on the Sizes screen, Back, and Stock still said 26 left over sizes
 * that held 27. Back restores the list from the router's cache; now every list but the first of a page load reads its rows
 * again when it opens. The browser half is the API repo's `e2e/verticals/specs/21-sizes-back-to-stock.spec.ts`.
 */
const list = readFileSync(fromDashboard('app/(tenant)/products/ProductsList.tsx'), 'utf8');
const effect = list.slice(list.indexOf('if (firstShelfOfLoad()) return;'), list.indexOf('}, [branchId]);', list.indexOf('if (firstShelfOfLoad()) return;')));
const en = JSON.parse(readFileSync(fromDashboard('messages/en.json'), 'utf8')) as { products: Record<string, unknown> };
const hi = JSON.parse(readFileSync(fromDashboard('messages/hi.json'), 'utf8')) as { products: Record<string, unknown> };

describe('the first list of a page load', () => {
  it('is the first call only; every later list (a Back, a link) is not', () => {
    expect(firstShelfOfLoad()).toBe(true);
    expect(firstShelfOfLoad()).toBe(false);
    expect(firstShelfOfLoad()).toBe(false);
  });
});

describe('a later list reads its rows again', () => {
  it('reads the rows of its own branch', () => {
    expect(effect).toContain('api.productsAll(branchId)');
  });

  it('keeps a change made on this screen while the read was on its way (a stock save in the sheet is newer)', () => {
    expect(effect).toContain('const asked = rowsRef.current;');
    expect(effect).toContain('if (rowsRef.current !== asked) return;');
  });

  it('moves the open sheet to the new rows, so its header is not the old total', () => {
    expect(effect).toMatch(/setEditing\(\(e\) => \(e && e !== 'new' \? \(next\.find\(\(p\) => p\.id === e\.id\) \?\? e\) : e\)\)/);
  });

  it('says so when the read fails, in both languages, rather than leaving the old totals to pass for today', () => {
    expect(effect).toContain('() => readFailed(read)');
    expect(list).toMatch(/const readFailed = [\s\S]{0,260}setError\(\(e\) => \(e === t\('deleteNoAnswer'\) \? e : t\('shelfMayBeOld'\)\)\);/);
    expect(effect).not.toContain('router.refresh()');
    expect(en.products.shelfMayBeOld).toMatch(/out of date/);
    expect(hi.products.shelfMayBeOld).toBeTruthy();
  });
});
