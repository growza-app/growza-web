import { NOT_RENEWED } from '../lib/session-renewal';
import type { Product, ProductCategory, ShelfShown, Size } from '../lib/api-types';
import { sizeLabel } from '../lib/till-sizes';

/**
 * Retail QA, 29 Dec 2026 — what a delete takes off the shelf, as plain functions (unit-tested in delete-says-shelf.test.ts).
 *
 * Deleting a product with 50 on the shelf said only "₹60 · 0 sold": the 50 went with it and nothing said so. The confirm now
 * names the count, and what they were bought for where that is known:
 *
 *  - no pieces (0, or a count below 0) → no line: the confirm reads as before;
 *  - a role that is not sent costs (`costMinor` absent) → the count alone: no money, and no word about cost;
 *  - no cost typed, or a cost of ₹0 → not in the figure, and counted: "Cost not counted for 4 pieces with no cost.";
 *  - a product with sizes → each size's pieces at its own cost, or the product's where the size has none (Jira GRW-777): the Stock
 *    value's rule, worked out by the API (`costAllSizesMinor`). An API that does not send it: the count alone, no word about cost.
 *
 * Blind QA, 29 Dec 2026 — one product with no cost hid the whole figure ("214 on the shelf will be removed from stock." though
 * about ₹61,000 was known). The figure is now what IS known, and the line says how many pieces it does not count. Blind QA, the same
 * day (2) — a product with sizes was never in the figure, though the Stock value counts it.
 */
type OnShelf = Pick<Product, 'stock' | 'variantCount' | 'stockAllSizes' | 'costAllSizesMinor' | 'piecesNoCost' | 'shelfKey'> & { costMinor?: string | null };

/**
 * Code review, 29 Dec 2026 — the pieces a delete removes. `stock` adds up the sizes ON SALE (the till's number); a delete takes
 * every live size, so a shirt with S on sale (5) and M off sale (10) said 5 and lost 15. `stockAllSizes` is the server's count of
 * exactly what it will remove. An API from before the field does not send it: then `stock`, as before.
 */
export const piecesADeleteRemoves = (p: Pick<Product, 'stock' | 'stockAllSizes'>): number => p.stockAllSizes ?? p.stock;

export interface ShelfGoing {
  pieces: number;
  /** What the pieces with a known cost were bought for, in paise; null when no cost is known (or none is sent to this login). */
  worthMinor: number | null;
  /** The pieces with no cost typed (or ₹0): left out of `worthMinor`. 0 for a login that is not sent costs. */
  noCost: number;
}

export function shelfGoing(products: readonly OnShelf[]): ShelfGoing {
  let pieces = 0;
  let worth = 0;
  let noCost = 0;
  let hidden = false;
  for (const p of products) {
    const held = piecesADeleteRemoves(p);
    if (!(held > 0)) continue;
    pieces += held;
    // The API leaves `costMinor` out for whoever may not see costs (ProductsList `shelfSeesCost`): then nothing is said of cost.
    if (p.costMinor === undefined) hidden = true;
    else if ((p.variantCount ?? 0) > 0) {
      if (p.costAllSizesMinor === undefined || p.piecesNoCost === undefined) hidden = true;
      else {
        worth += Number(p.costAllSizesMinor ?? 0);
        noCost += p.piecesNoCost;
      }
    } else if (Number(p.costMinor ?? 0) > 0) worth += held * Number(p.costMinor);
    else noCost += held;
  }
  if (hidden) return { pieces, worthMinor: null, noCost: 0 };
  return { pieces, worthMinor: worth > 0 ? worth : null, noCost };
}

type ShelfLineKey = 'deleteShelf' | 'deleteShelfWorth' | 'deleteShelfNoCost';
type Say<K extends string> = (key: K, values: Record<string, string | number>) => string;

/**
 * The confirm's second line, or undefined when nothing is on the shelf. `t` is the `products` namespace. One line for the four
 * questions (a product, a row of "Edit / Delete", everything shown, a category). "Cost not counted" is said with a figure and without.
 */
export function deleteShelfLine(going: ShelfGoing, t: Say<ShelfLineKey>, money: (minor: number) => string): string | undefined {
  if (going.pieces <= 0) return undefined;
  const { pieces, worthMinor, noCost } = going;
  const count = worthMinor === null ? t('deleteShelf', { n: pieces }) : t('deleteShelfWorth', { n: pieces, worth: money(worthMinor) });
  return noCost > 0 ? `${count} ${t('deleteShelfNoCost', { count: noCost })}` : count;
}

/** The most sizes a question names; the rest are "and 3 more". */
const SIZES_NAMED = 6;

/** The sizes read for the question (use-sizes-going.ts), with the key of the shelf they were read from. */
export interface SizesRead {
  variants: readonly Pick<Size, 'option1' | 'option2' | 'stock' | 'costMinor'>[];
  shelfKey?: string;
}

/** The product with everything the question says of it taken from the sizes just read: the count, the cost and the key are of one moment. */
const withSizesRead = (product: OnShelf, sizes: SizesRead | null): OnShelf => {
  if (sizes === null) return product;
  const costOf = (s: Pick<Size, 'costMinor'>) => Number(s.costMinor ?? product.costMinor ?? 0);
  const { variants, shelfKey } = sizes;
  return {
    ...product,
    stockAllSizes: variants.reduce((n, s) => n + s.stock, 0),
    costAllSizesMinor: String(variants.reduce((n, s) => n + s.stock * costOf(s), 0)),
    piecesNoCost: variants.reduce((n, s) => n + (costOf(s) > 0 ? 0 : Math.max(0, s.stock)), 0),
    shelfKey,
  };
};

/**
 * What a question about these products shows, sent with their delete. The keys are added up as the API adds them (`oneShelfKey`,
 * products.ts): one short key however many products there are, in any order. A product without one (an API from before the key, or a
 * count this screen changed itself): the pieces, and their worth where the line can say it.
 */
export function shelfShown(products: readonly OnShelf[]): ShelfShown {
  const { pieces, worthMinor, noCost } = shelfGoing(products);
  // Every piece has a cost or is one of `noCost`: with neither, this login or this API says nothing of cost.
  const worth = worthMinor !== null ? { worthMinor } : noCost > 0 ? { worthMinor: 0 } : {};
  let sum = 0;
  for (const { shelfKey } of products) {
    if (shelfKey === undefined) return { pieces, ...worth };
    sum = (sum + parseInt(shelfKey, 16)) % 2 ** 48;
  }
  return { pieces, ...worth, shelfKey: sum.toString(16).padStart(12, '0') };
}

/**
 * QA judge, 29 Dec 2026 — the same for the question about ONE product: 8 were shown, 3 were sold meanwhile, and Delete took the rest
 * unasked. The number in the line (0 where the line is not there), and the sizes it names.
 */
export const productShown = (product: OnShelf, sizes: SizesRead | null): ShelfShown => shelfShown([withSizesRead(product, sizes)]);

/**
 * QA, 29 Dec 2026 — the line for ONE product: a product with sizes also says which sizes hold the pieces ("Sizes: 6 (4), 7 (5),
 * 9 (3)."). The list does not carry them, so `sizes` is read when the question opens (use-sizes-going.ts); null until then, or
 * when the read failed, and the line is the count alone. Once read, the total is their sum, so the two never disagree.
 */
export function deleteProductLine(
  product: OnShelf,
  sizes: SizesRead | null,
  t: Say<ShelfLineKey | 'deleteShelfSizes' | 'deleteShelfSizesMore'>,
  money: (minor: number) => string,
): string | undefined {
  const line = deleteShelfLine(shelfGoing([withSizesRead(product, sizes)]), t, money);
  if (sizes === null) return line;
  const held = sizes.variants.filter((s) => s.stock > 0);
  if (line === undefined || held.length === 0) return line;
  const list = held
    .slice(0, SIZES_NAMED)
    .map((s) => `${sizeLabel(s)} (${s.stock})`)
    .join(', ');
  const more = held.length - SIZES_NAMED;
  return `${line} ${more > 0 ? t('deleteShelfSizesMore', { list, count: more }) : t('deleteShelfSizes', { list })}`;
}

/**
 * Blind QA, 29 Dec 2026 — the API's answer when a category deleted with its products now holds other products than the question
 * named (409, `code: 'category_changed'`): nothing was deleted, and the screen reads the list and asks again. Read by shape, so
 * this file needs nothing from the request code.
 *
 * QA judge, 29 Dec 2026 — or another number of pieces than it showed; and the same for one product (`product_changed`).
 */
const changed = (err: unknown, code: string): boolean => {
  const e = err as { status?: unknown; body?: { code?: unknown } | null } | null;
  return e?.status === 409 && e.body?.code === code;
};
export const categoryChanged = (err: unknown): boolean => changed(err, 'category_changed');
export const productChanged = (err: unknown): boolean => changed(err, 'product_changed');
export const shownChanged = (err: unknown): boolean => changed(err, 'products_changed');

/**
 * QA, 29 Dec 2026 — the API's answers when somebody else already deleted the category, or the product, the question is about. The
 * question stayed open on "Category not found"; the screen now says so, closes it and reads the list again. By the API's own
 * sentence, because a 404 is also "No such branch".
 */
const notFound = (err: unknown, sentence: string): boolean => {
  const e = err as { status?: unknown; body?: { error?: unknown } | null } | null;
  return e?.status === 404 && e.body?.error === sentence;
};
export const categoryGone = (err: unknown): boolean => notFound(err, 'Category not found');
export const productGone = (err: unknown): boolean => notFound(err, 'Product not found');

/** The same for "Delete all shown": the products the API no longer finds on the shelf (400 with their ids); none for any other refusal. */
export function shownGoneIds(err: unknown): string[] {
  const e = err as { status?: unknown; body?: { field?: unknown; productIds?: unknown } | null } | null;
  if (e?.status !== 400 || e.body?.field !== 'ids' || !Array.isArray(e.body.productIds)) return [];
  return e.body.productIds.filter((id): id is string => typeof id === 'string');
}

/**
 * Review, 29 Dec 2026 — "Delete all shown" stopped part way: how many went here (`deleted`) before the reason it stopped. The reason
 * alone when none did.
 */
export const shownFailedLine = (deleted: number, reason: string, t: Say<'bulkTable.deletedCount'>): string =>
  deleted > 0 ? `${t('bulkTable.deletedCount', { count: deleted })} ${reason}`.trim() : reason;

/**
 * Blind QA, 29 Dec 2026 — the API answers that some are already gone (`gone`). The ones this screen asked for in a request whose
 * answer was lost (`unsure`) went by this person's own delete: the next try told them "Somebody already deleted 100 of these items".
 */
export function whoDeleted(gone: readonly string[], unsure: ReadonlySet<string>): { here: string[]; elsewhere: string[] } {
  return { here: gone.filter((id) => unsure.has(id)), elsewhere: gone.filter((id) => !unsure.has(id)) };
}

/**
 * Review, 29 Dec 2026 — a delete that got no answer: no connection, or a 5xx. It may have gone through. Not the
 * browser's own 503 for a session that could not be renewed: that delete was refused before anything was done.
 */
export const noAnswer = (err: unknown): boolean => {
  if ((err as { code?: unknown } | null)?.code === NOT_RENEWED) return false;
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status < 400 || status >= 500;
};

/** How many of `items` the list as it is `now` no longer holds. */
export const notIn = (now: readonly { id: string }[], items: readonly { id: string }[]): number => {
  const held = new Set(now.map((p) => p.id));
  return items.filter((p) => !held.has(p.id)).length;
};

/** The products and the categories of a branch, of one read. */
export interface Shelf {
  products: Product[];
  categories: ProductCategory[];
}

/**
 * Blind QA, 29 Dec 2026 — the list was read again after deletes whose answer was lost (`unsure`): the products that did go, and what to
 * say. The person was told "That didn't work", so they do not leave without a word. Null when none went.
 */
export function lostWent(
  before: Shelf,
  now: Shelf,
  unsure: ReadonlySet<string>,
  t: Say<'deletedNotice' | 'bulkTable.deletedCount' | 'categories.deletedNotice' | 'categories.deletedWithProductsNotice'>,
): { ids: string[]; line: string } | null {
  const went = <T extends { id: string }>(was: readonly T[], is: readonly T[]) => {
    const held = new Set(is.map((x) => x.id));
    return was.filter((x) => unsure.has(x.id) && !held.has(x.id));
  };
  const products = went(before.products, now.products);
  const category = went(before.categories, now.categories)[0];
  const ids = [...products, ...(category ? [category] : [])].map((x) => x.id);
  if (category) return { ids, line: categoryDeletedLine(category.name, products.filter((p) => p.categoryId === category.id).length, t) };
  if (products.length === 0) return null;
  return { ids, line: products.length === 1 ? t('deletedNotice', { name: products[0]!.name }) : t('bulkTable.deletedCount', { count: products.length }) };
}

/**
 * Review, 29 Dec 2026 — how many of the ones `asked` about went by this person's own deletes: the ones answered for (`done`), and the
 * ones whose answer was lost (`unsure`) that are not among the `left`. Each is counted once, however many times it was asked for: with
 * 150 shown and 100 gone it said "200 items deleted."
 */
export function wentHere(asked: readonly string[], done: readonly string[], unsure: ReadonlySet<string>, left: ReadonlySet<string>): number {
  return new Set([...done, ...asked.filter((id) => unsure.has(id) && !left.has(id))]).size;
}

/**
 * What it then says: how many were already deleted, and how many still are not (`left`; null when the list could not be read again).
 * `deleted`: how many went here first, so they are not taken for somebody else's.
 */
export function shownGoneLine(
  gone: number,
  left: number | null,
  t: Say<'bulkTable.goneShown' | 'bulkTable.goneShownAll' | 'bulkTable.goneShownLeft' | 'bulkTable.deletedCount'>,
  deleted = 0,
): string {
  if (left === 0 && deleted === 0) return t('bulkTable.goneShownAll', { count: gone });
  return shownFailedLine(deleted, [...(gone > 0 ? [t('bulkTable.goneShown', { count: gone })] : []), ...(left ? [t('bulkTable.goneShownLeft', { count: left })] : [])].join(' '), t);
}

/**
 * Review, 29 Dec 2026 — "Delete all shown" goes 100 at a time, and one request was refused because the pieces are not the ones the
 * question showed: how many went before it (`deleted`), and that the rest has changed. The question stays open on the rest.
 */
export const shownChangedLine = (deleted: number, t: Say<'bulkTable.changedShown' | 'bulkTable.changedShownRest'>): string =>
  deleted > 0 ? t('bulkTable.changedShownRest', { count: deleted }) : t('bulkTable.changedShown', {});

/**
 * Code review, 29 Dec 2026 — the products the category confirm's own button deletes. A category's `count` is its products ON SALE,
 * and Confirm deletes products only when that is above 0; at 0 it deletes the category alone and whatever is filed under it (a
 * retired product, say) stays with no category — so there is nothing to say about the shelf. When Confirm does delete products,
 * the server takes EVERY product in the category, retired ones too, and the total covers exactly those.
 */
export function categoryDeleteTakes<P extends { categoryId: string | null }>(category: { id: string; count: number }, products: readonly P[]): P[] {
  return category.count > 0 ? products.filter((p) => p.categoryId === category.id) : [];
}

/**
 * Re-review, 29 Dec 2026 — the number the category confirm names: how many products Confirm deletes (0 when it deletes the
 * category alone). The category's own `count` is only its products on sale, so "Delete X & 2 items" was followed by "Deleted X
 * and its 3 items." It is also what "keep" keeps: the server un-files every product of the category, retired ones too. A list
 * that is behind the count never says fewer than the count.
 */
export function categoryDeleteCount(category: { id: string; count: number }, products: readonly { categoryId: string | null }[]): number {
  return category.count > 0 ? Math.max(categoryDeleteTakes(category, products).length, category.count) : 0;
}

/**
 * Re-review, 29 Dec 2026 — the product after a throw-away (or its undo), from the batches answer: `stock` as the answer gives it,
 * and `stockAllSizes` as the sum of every live size it lists (one group for a product with no sizes). Null when neither moved.
 * An answer with no groups (dates switched off) cannot say the total: it is dropped, so the delete confirm reads `stock`. The cost of
 * its sizes and its shelf key are of the count before, and are dropped too.
 */
export function afterThrowAway<P extends Pick<Product, 'stock' | 'stockAllSizes' | 'costAllSizesMinor' | 'piecesNoCost' | 'shelfKey'>>(product: P, next: { stock: number; groups: readonly { stock: number }[] }): P | null {
  const allSizes = next.groups.length > 0 ? next.groups.reduce((n, g) => n + g.stock, 0) : undefined;
  if (next.stock === product.stock && (allSizes === undefined || allSizes === product.stockAllSizes)) return null;
  const { costAllSizesMinor: _cost, piecesNoCost: _none, shelfKey: _key, ...rest } = product;
  return { ...(rest as P), stock: next.stock, stockAllSizes: allSizes };
}

/**
 * What the screen says once a category is deleted: with the `items` that went with it, or — none went (kept with no category, or
 * the category was empty) — the category alone. Never "0 items deleted.". `t` is the `products` namespace.
 */
export function categoryDeletedLine(
  name: string,
  items: number,
  t: (key: 'categories.deletedNotice' | 'categories.deletedWithProductsNotice', values: Record<string, string | number>) => string,
): string {
  return items > 0 ? t('categories.deletedWithProductsNotice', { name, n: items }) : t('categories.deletedNotice', { name });
}
