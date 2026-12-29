import type { Product } from '../lib/api-types';

/** What a product or one of its sizes has that the till refuses. */
type Refused = Partial<Pick<Product, 'expiredUnits' | 'heldUnits'>>;

/**
 * Code review, 2026-12-29 — units past their date or on hold are on the shelf and cannot be sold. Home (`running.shelf`) and To buy
 * leave them out of what is left (Jira GRW-774 fix pass, owner default), so low and out are decided without them here too.
 */
export const notForSale = (p: Refused): number => (p.expiredUnits ?? 0) + (p.heldUnits ?? 0);

/** Why a product with some on the shelf is low or out: "5 expired", "3 expired · 2 on hold", or nothing. */
export const notForSaleWords = (p: Refused, t: (key: 'expiredUnits' | 'heldUnits', values: { n: number }) => string): string =>
  [p.expiredUnits ? t('expiredUnits', { n: p.expiredUnits }) : '', p.heldUnits ? t('heldUnits', { n: p.heldUnits }) : ''].filter(Boolean).join(' · ');

/** Sizes of this style that are low or out (QA 2026-10-23): a total of 79 can hide a size that has run out. */
export const sizesShort = (p: Partial<Pick<Product, 'sizesLow' | 'sizesOut'>>): number => (p.sizesLow ?? 0) + (p.sizesOut ?? 0);

/** One size's state, by the rule the server counts `sizesLow` / `sizesOut` with: none left, or at or under the style's warn line. */
export const sizeTone = (stock: number, lowStockAt: number): 'ok' | 'low' | 'out' =>
  stock <= 0 ? 'out' : lowStockAt > 0 && stock <= lowStockAt ? 'low' : 'ok';

/** The pill's colour: red at zero, amber at or under the owner's line, green otherwise. Retired products carry no pill. */
export const stockTone = (p: Pick<Product, 'stock' | 'lowStockAt' | 'active'> & Partial<Pick<Product, 'sizesLow' | 'sizesOut'>> & Refused): 'ok' | 'low' | 'out' => {
  const tone = sizeTone(p.stock - notForSale(p), p.lowStockAt);
  return tone === 'ok' && sizesShort(p) > 0 ? 'low' : tone;
};
