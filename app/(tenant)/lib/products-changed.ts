/** Jira GRW-800 (FR-3) — a product, a price or a count was changed from this page: what the till keeps for a day with no internet is renewed. */
export const PRODUCTS_CHANGED_EVENT = 'growza:products-changed';

const CHANGES = /^\/api\/v1\/(products|product-categories|addon-groups|stock|buying)\b/;
export const changesProducts = (path: string): boolean => CHANGES.test(path);

export function announceProductsChanged(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(PRODUCTS_CHANGED_EVENT));
  } catch {
    // No window events: the copy is renewed at its next time.
  }
}
