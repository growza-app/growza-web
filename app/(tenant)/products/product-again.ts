import { api } from '../lib/api';
import type { Product, ProductBatches } from '../lib/api-types';

/**
 * Code review, 2026-12-29 — the product as the API has it now, after its batches changed (a throw-away, its undo, a corrected date):
 * what cannot be sold, the cost and the sizes move with them, not the count alone. If it cannot be read, the batches' own count; null
 * when there is nothing to say.
 */
export async function productAfterBatches(product: Product, batches: ProductBatches | null): Promise<Product | null> {
  const now = await api.productsAll(product.locationId).then(
    (rows) => rows.find((p) => p.id === product.id),
    () => undefined,
  );
  return now ?? (batches && batches.stock !== product.stock ? { ...product, stock: batches.stock } : null);
}
