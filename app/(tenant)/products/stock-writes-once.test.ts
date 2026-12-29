import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Product } from '../lib/api-types';
import { ApiError } from '../lib/api';
import { isStockRepeat, newRequestKey } from '../lib/request-key';
import { buildDrafts, reviewProblems, SAMPLE_SIZES_CSV, suggest, toItems } from './product-import';

/**
 * Retail hardening 2026-11-28 — "Receive 8" tapped again after a lost answer put 16 on the shelf, and a delivery file
 * could not add stock to a product with sizes at all. One request id per action, kept across its retries; and a Size
 * column, one row per size.
 */
const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');

const shirt: Product = {
  id: 'shirt',
  name: 'School Shirt',
  priceMinor: '45000',
  currency: 'INR',
  stock: 30,
  imageUrl: null,
  active: true,
  locationId: 'loc',
  sold: 0,
  costMinor: null,
  lowStockAt: 0,
  categoryId: null,
  categoryName: null,
  sku: null,
  barcode: null,
  gstRateBp: null,
  hsn: null,
  optionAxes: [{ name: 'Size', values: ['30', '32', '34'] }],
  variantCount: 3,
};
const belt: Product = { ...shirt, id: 'belt', name: 'School Belt', stock: 10, optionAxes: [], variantCount: 0 };

const rowsOf = (csv: string) => csv.trim().split('\n').map((l) => l.split(','));

describe('a request id per stock action', () => {
  it('is a uuid, new each time', () => {
    const a = newRequestKey();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(newRequestKey()).not.toBe(a);
  });

  it('knows the API’s "already saved" and "still saving", and nothing else', () => {
    expect(isStockRepeat(new ApiError(409, 'x', 'x', undefined, undefined, { code: 'already_saved' }))).toBe(true);
    expect(isStockRepeat(new ApiError(409, 'x', 'x', undefined, undefined, { code: 'in_progress' }))).toBe(true);
    expect(isStockRepeat(new ApiError(409, 'Not enough stock', 'Not enough stock'))).toBe(false);
    expect(isStockRepeat(new Error('network'))).toBe(false);
  });

  it('the stock sheet, the sizes move and the file review each send one, kept until the action is done', () => {
    for (const f of ['StockPanel.tsx', 'MoveSizesSheet.tsx']) {
      const src = read(f);
      expect(src, f).toContain('requestKey.current ??= newRequestKey()');
      expect(src, f).toContain('requestKey.current = null');
      expect(src, f).toContain('isStockRepeat(err)');
    }
    expect(read('StockPanel.tsx')).toMatch(/transferProduct\(product\.id, \{[^}]*idempotencyKey,/s);
    expect(read('StockPanel.tsx')).toContain('qty: n, note: note.trim() || undefined, idempotencyKey, ');
    expect(read('MoveSizesSheet.tsx')).toContain('idempotencyKey: requestKey.current');
    // Code review 2026-12-29, eighth pass — the file review's id lives with the FILE (the dialog keeps it over Back and Next), and
    // is kept for the same rows only: `import-once.ts`, proved in `import-rematch-counts.test.ts`.
    const review = read('ImportProductReview.tsx');
    expect(review).toContain("const itemsNow = () => toItems(rows, adding, { size: t('fields.size'), colour: t('fields.colour') }, sizes);");
    expect(review).toContain('const plan = planSend(slot, bodyOf(items), Date.now(), fileId);');
    expect(review).toContain('await api.importProducts(branchId, items, plan.key)');
    // The id outlives the answer: it is let go when "Import finished" is closed (black-box QA 2026-12-29).
    expect(review).toContain('savedNotSeen(slot, bodyOf(items), fileId);');
    expect(read('ImportProducts.tsx')).toContain("afterSend(file, 'saved');");
    expect(review).toContain('afterSend(slot, outcome);');
    expect(read('ImportProducts.tsx')).toContain('sent={sent.current}');
  });
});

describe('a delivery file for products with sizes', () => {
  const [headers, ...body] = rowsOf(SAMPLE_SIZES_CSV);
  const map = suggest(headers!);

  it('reads a Size column', () => {
    expect(headers![map.size]).toBe('Size');
    expect(headers![map.stock]).toBe('Stock');
  });

  it('one row per size: the product goes once, each size with what arrived for it (Jira GRW-770)', () => {
    const drafts = buildDrafts(body, map, [shirt]);
    expect(drafts.map((d) => d.skip)).toEqual([false, false, false]);
    // Sizes on: with them off the API refuses every size row, so the review does too (code review 2026-12-01 #6).
    expect(reviewProblems(drafts, [shirt], { addStock: true, sizesOn: true })).toEqual([null, null, null]);
    expect(toItems(drafts, true)).toEqual([
      {
        mode: 'update',
        row: 1,
        existingId: 'shirt',
        sizes: [
          { row: 1, option1: '30', stock: 10, addStock: 10 },
          { row: 2, option1: '32', stock: 12, addStock: 12 },
          { row: 3, option1: '34', stock: 8, addStock: 8 },
        ],
      },
    ]);
  });

  it('a price on a size row is that size’s own price (Jira GRW-770: a size can sell for more)', () => {
    const m = suggest(['Product name', 'Size', 'Price', 'Stock']);
    const drafts = buildDrafts([['School Shirt', '30', '499', '5']], m, [shirt]);
    expect(toItems(drafts, true)).toEqual([{ mode: 'update', row: 1, existingId: 'shirt', sizes: [{ row: 1, option1: '30', priceMinor: 49900, stock: 5, addStock: 5 }] }]);
  });

  it('the same size twice is a repeat; "32/White" and "32 / white" are one size', () => {
    const drafts = buildDrafts([['School Shirt', '32/White', '', '4'], ['School Shirt', '32 / white', '', '4']], suggest(['Product name', 'Size', 'Price', 'Stock']), [shirt]);
    expect(drafts[1]!.skip).toBe(true);
    expect(drafts[1]!.skipReason).toBe('repeat');
  });

  it('says what to fix: no size for a product with sizes, a size for one without, a size on a new product', () => {
    const m = suggest(['Product name', 'Size', 'Price', 'Stock']);
    const drafts = buildDrafts([['School Shirt', '', '', '5'], ['School Belt', '30', '', '5'], ['School Skirt', '30', '480', '5']], m, [shirt, belt]);
    expect(reviewProblems(drafts, [shirt, belt], true)).toEqual(['needsSize', 'notSized', 'sizeNewProduct']);
  });

  it('a product with sizes and no Size column still takes its price', () => {
    const m = suggest(['Product name', 'Price']);
    const drafts = buildDrafts([['School Shirt', '499']], m, [shirt]);
    expect(reviewProblems(drafts, [shirt], false)).toEqual([null]);
    expect(toItems(drafts, false)).toEqual([{ mode: 'update', row: 1, existingId: 'shirt', priceMinor: 49900 }]);
  });
});
