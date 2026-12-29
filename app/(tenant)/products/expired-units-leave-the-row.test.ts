import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product, ProductBatches } from '../lib/api-types';
import { stockTone } from './stock-tone';

/**
 * Code review, 2026-12-29 — 10 packs, 5 of them expired and thrown away: the sheet passed on the old product with the new count, so the
 * 5 good packs left read "Out of stock · 5 expired". A date corrected on "Split by date" told the row nothing at all. The product is
 * read again from the API after both, and after a throw-away's undo, so its counts, cost and sizes are the server's.
 */
const productsAll = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ api: { productsAll } }));
const { productAfterBatches } = await import('./product-again');

const OLD = { id: 'p1', locationId: 'b1', name: 'Protein bar', stock: 10, stockAllSizes: 10, lowStockAt: 2, active: true, expiredUnits: 5, heldUnits: 0, costMinor: '4000', sizesOut: 1 } as unknown as Product;
const FRESH = { ...OLD, stock: 5, expiredUnits: 0, costMinor: '4200', sizesOut: 0 } as Product;
const batches = (stock: number) => ({ stock, groups: [{ stock }] }) as unknown as ProductBatches;
beforeEach(() => {
  productsAll.mockReset();
});

describe('the product after its batches changed', () => {
  it('is the API’s own: 5 good packs are in stock, with the new cost and sizes', async () => {
    productsAll.mockResolvedValue([{ ...OLD, id: 'p2' }, FRESH]);
    const now = await productAfterBatches(OLD, batches(5));
    expect(productsAll).toHaveBeenCalledWith('b1');
    expect(now).toEqual(FRESH);
    expect(stockTone(now!)).toBe('ok');
  });
  it('is read again though the count did not move: a corrected date changes what can be sold', async () => {
    productsAll.mockResolvedValue([{ ...OLD, expiredUnits: 0 }]);
    expect((await productAfterBatches(OLD, batches(10)))!.expiredUnits).toBe(0);
  });
  it('when it cannot be read, the batches’ own count still reaches the sheet, and no change says nothing', async () => {
    productsAll.mockRejectedValue(new Error('offline'));
    expect((await productAfterBatches(OLD, batches(5)))!.stock).toBe(5);
    expect(await productAfterBatches(OLD, batches(10))).toBeNull();
    expect(await productAfterBatches(OLD, null)).toBeNull();
  });
});

describe('every way a batch leaves the shelf or changes its date uses it', () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('a throw-away, its undo and a date correction in the sheet', () => {
    const panel = src('./ExpiryPanel.tsx');
    expect(panel).toMatch(/const reloadAfterThrow = async \(\) => tellShelf\(await load\(\)\);/);
    expect(panel).toMatch(/setData\(res\.batches\);\s*setEditing\(null\);\s*void tellShelf\(res\.batches\);/);
    expect(panel).not.toContain('{ ...product, stock:');
  });
  it('the size rows beside it are read again', () => {
    expect(src('./ProductSheet.tsx')).toContain('<SizeStockRows product={product} onChanged={onSaved} reread={batchesChanged + reread} />');
    expect(src('./SizeStockRows.tsx')).toMatch(/if \(reread > 0\) void load\(\);/);
  });
  it('a throw-away from the Expired list, and its undo, read the shelf behind it again', () => {
    expect(src('./ExpiringBatches.tsx').match(/onShelfChanged\(\);/g)).toHaveLength(2);
    expect(src('./ProductsList.tsx')).toContain('onShelfChanged={rereadShelf}');
  });
  it('an answer that comes late neither closes a new product’s form nor covers a newer save', () => {
    const list = src('./ProductsList.tsx');
    expect(list).toContain("cur === 'new' && editing === 'new' ? p : cur");
    expect(list).toMatch(/const rereadShelf = \(\) => \{\s*if \(!owed\.current\) return void readShelfAgain\(true\);/);
    expect(list).toMatch(/if \(unlessChanged && \(rowsRef\.current !== asked \|\| [^\n]*return readShelfAgain\(true\);[\s\S]*?setRows\(nextRows\);\s*setEditing\(/);
  });
});
