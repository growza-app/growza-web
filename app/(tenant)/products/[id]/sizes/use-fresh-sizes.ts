import { useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import type { ProductSizes } from '../../../lib/api-types';
import type { NotRead } from './SizesScreen';

/**
 * Review, 29 Dec 2026 — the page was read again (back in the app, `LiveRefresh`): `take` puts the new sizes under what is typed.
 *
 * Not while a save is under way: its answer comes first. After a save the page may have been read before it, and would bring the old
 * numbers back, so the sizes are asked for once more. True while the newest sizes could not be read (`notRead`, or that second ask).
 */
export function useFreshSizes(sizes: ProductSizes, busy: boolean, take: (now: ProductSizes) => void, notRead?: NotRead): boolean {
  const seen = useRef(sizes);
  const saves = useRef(0);
  const [asked, setAsked] = useState<ProductSizes | null>(null);
  const [missed, setMissed] = useState(false);
  useEffect(() => setMissed(notRead !== undefined), [notRead]);
  useEffect(() => {
    if (!busy) return;
    saves.current += 1;
    setMissed(false);
  }, [busy]);
  useEffect(() => {
    if (busy || sizes === seen.current) return;
    seen.current = sizes;
    if (saves.current === 0) return take(sizes);
    const at = saves.current;
    api.productSizes(sizes.product.id).then(
      (now) => {
        if (at !== saves.current) return;
        setMissed(false);
        setAsked(now);
      },
      () => {
        if (at === saves.current) setMissed(true);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizes, busy]);
  useEffect(() => {
    if (asked && !busy) take(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  return missed;
}
