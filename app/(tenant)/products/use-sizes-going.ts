'use client';

import { useEffect, useState } from 'react';
import { api, type Product } from '../lib/api';
import type { SizesRead } from './delete-says-shelf';

/**
 * QA, 29 Dec 2026 — the sizes of the product a delete question is about, read when it opens: the list carries only their total.
 * Null for a product with no sizes, where stock is not counted, while they are on their way, and when the read failed: the
 * question then gives the count alone (`deleteProductLine`).
 *
 * QA judge, 29 Dec 2026 — `looks` goes up when the API said the product has changed: the same product's sizes are read again.
 */
export function useSizesGoing(product: Pick<Product, 'id' | 'variantCount'> | null, counted: boolean, looks: number): SizesRead | null {
  const id = counted && product !== null && (product.variantCount ?? 0) > 0 ? product.id : null;
  const [read, setRead] = useState<{ id: string; looks: number; sizes: SizesRead } | null>(null);
  useEffect(() => {
    setRead(null);
    if (id === null) return;
    let closed = false;
    api.productSizes(id).then(
      (r) => {
        if (!closed) setRead({ id, looks, sizes: r });
      },
      () => {},
    );
    return () => {
      closed = true;
    };
  }, [id, looks]);
  return read !== null && read.id === id && read.looks === looks ? read.sizes : null;
}
