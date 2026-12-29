import type { Product } from '../../lib/api-types';
import type { homeCopy } from '../../lib/home-copy';
import { stockTone } from '../../products/stock-tone';

/** The products Home read, and the branch it read them for (null: all). `rows` is null when the read failed. */
export interface HomeShelf {
  branch: string | null;
  rows: Product[] | null;
}

/** `count` is null when it is not known. */
export interface ProductLine {
  key: string;
  count: number | null;
  title: string;
  sub: string;
  tone: 'rose' | 'amber';
  href: string;
}

/**
 * QA, 29 Dec 2026 — a salon's products that are out and that are low, in one line ("2 out of stock · 1 low stock"), by the Products list's
 * own rule. It opens Out, or Low when nothing is out.
 *
 * Code review, the same day — Products shows one branch at a time, so All branches gives a line for each branch, as the shop's Home does. A
 * read that failed is said. Nothing is said while the branch on screen is still being read (`shelf` is then null, or another branch's).
 */
export function productLines(shelf: HomeShelf | null, at: { branch: string | null; branches: ReadonlyArray<{ id: string; name: string }> }, t: ReturnType<typeof homeCopy>): ProductLine[] {
  if (shelf === null || shelf.branch !== at.branch) return [];
  const { rows } = shelf;
  if (rows === null) return [{ key: 'stock', count: null, title: t.productsAttentionTitle, sub: t.couldNotLoad, tone: 'amber', href: `/products${at.branch ? `?branch=${encodeURIComponent(at.branch)}` : ''}` }];
  const several = at.branches.length > 1;
  return at.branches
    .filter((b) => at.branch === null || b.id === at.branch)
    .flatMap((b) => {
      const list = rows.filter((pr) => pr.active && pr.locationId === b.id);
      const out = list.filter((pr) => stockTone(pr) === 'out').length;
      const low = list.filter((pr) => stockTone(pr) === 'low').length;
      if (out + low === 0) return [];
      return [
        {
          key: `stock-${b.id}`,
          count: out + low,
          title: several && at.branch === null ? `${t.productsAttentionTitle} · ${b.name}` : t.productsAttentionTitle,
          sub: [out > 0 ? `${out} ${t.outOfStockLabel.toLowerCase()}` : '', low > 0 ? `${low} ${t.lowStockLabel.toLowerCase()}` : ''].filter(Boolean).join(' · '),
          tone: out > 0 ? ('rose' as const) : ('amber' as const),
          href: `/products?filter=${out > 0 ? 'out' : 'low'}${several ? `&branch=${encodeURIComponent(b.id)}` : ''}`,
        },
      ];
    });
}
