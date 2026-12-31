import type { Product, SizeAxis, TillSize } from './api-types';

/**
 * Jira GRW-599 — what the till does with a product that has sizes, as plain functions.
 *
 * The rules the shopkeeper meets: tapping a shirt opens its sizes (never a dropdown), a size is added at quantity one,
 * a size with none left is shown but cannot go on the bill (the same rule a plain product has at this till), and a
 * size's count caps how many can be added. The bill's line carries the size so the server takes the unit off the right
 * count, and the name carries it so the receipt and the history say which.
 */

/** "30 / White" — what a bill line and a message call a size. */
export const sizeLabel = (s: Pick<TillSize, 'option1' | 'option2'>): string => (s.option2 ? `${s.option1} / ${s.option2}` : s.option1);

/** The bill line's name: the product's, with the size in brackets — the same copy the server keeps on the bill. */
export const sizedName = (p: Pick<Product, 'name'>, s: Pick<TillSize, 'option1' | 'option2'>): string => `${p.name} (${sizeLabel(s)})`;

/** What a size sells for: its own price, else the product's. */
export const sizePriceMinor = (p: Pick<Product, 'priceMinor'>, s: Pick<TillSize, 'priceMinor'>): number => Number(s.priceMinor ?? p.priceMinor ?? 0);

/** A product whose sizes the till holds: tapping it opens its sizes. */
export const hasSizes = (p: Product): boolean => (p.sizes?.length ?? 0) > 0;

/** The bill's key for a line: a plain product's is `p:<id>` as ever; a size adds its own id. */
export const productLineKey = (productId: string, variantId?: string, addons?: readonly string[]): string =>
  // Jira GRW-712 — the same dish with different add-ons is a different line ("+ Cheese" is not "+ Olives").
  `${variantId ? `p:${productId}:${variantId}` : `p:${productId}`}${addons && addons.length > 0 ? `:a:${[...addons].sort().join(',')}` : ''}`;

/** The second option's values that some size actually uses, in the owner's order — the colour chips. Empty for one option. */
export function colourChoices(p: Product): string[] {
  const second = (p.optionAxes ?? [])[1];
  if (!second) return [];
  const used = new Set((p.sizes ?? []).map((s) => (s.option2 ?? '').toLowerCase()));
  return second.values.filter((v) => used.has(v.toLowerCase()));
}

/** The sizes to show for one colour (or all of them, with one option), in the owner's order — the API sends them so. */
export function sizesFor(p: Product, colour: string | null): TillSize[] {
  return (p.sizes ?? []).filter((s) => colour === null || (s.option2 ?? '').toLowerCase() === colour.toLowerCase());
}

/** Can one more of this size go on the bill? Not when none are left, and never more than there are. */
/** A size goes on the bill while there is one left — or always, where nothing is counted (a kitchen cooks a dish to order, Jira GRW-712). */
export const canAddSize = (s: TillSize, onBill: number, counted = true): boolean => !counted || (s.stock > 0 && onBill < s.stock);

/**
 * The size a scanned code names, across the whole shelf: its barcode or SKU, whole, without regard to case. Null for
 * none — and for more than one, which the shelf's own rule (one code, one thing at a branch) should make impossible,
 * so the till refuses to guess if it ever happens.
 */
export function sizeByCode(shelf: readonly Product[], typed: string): { product: Product; size: TillSize } | null {
  const code = typed.trim().toLowerCase();
  if (code === '') return null;
  const hits: Array<{ product: Product; size: TillSize }> = [];
  for (const product of shelf) {
    for (const size of product.sizes ?? []) {
      if ((size.barcode ?? '').toLowerCase() === code || (size.sku ?? '').toLowerCase() === code) hits.push({ product, size });
    }
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** A product line as the counter-sale route takes it: which product, and which size of it when it has sizes. */
export interface SoldProduct {
  productId: string;
  variantId?: string;
  /** Jira GRW-712 — the add-on options chosen on the line. */
  addons?: string[];
  qty: number;
  paidMinor: number;
  /** Owner, 2026-12-29 — what the line was drawn at (its typed price), before the bill's discount: for the order page, never for money. */
  drawnMinor?: number;
  /**
   * Jira GRW-804 (FR-2) — with no internet the till showed none left, and the cashier said the piece was in their hand. Review C5 — how many
   * of the entry's pieces went on past the till's 0: only those are "by hand".
   */
  handCounted?: number;
  /** Jira GRW-804 (FR-5) — a quick item: a barcode the till did not know, by what was typed. `productId` is then `QUICK_LINE_ID`. */
  quick?: QuickItem;
}

/** Jira GRW-804 (FR-5) — what a quick item says of itself: the name, the GST rate (from the shop's rates) and the code scanned. */
export interface QuickItem {
  name: string;
  gstRateBp: number | null;
  barcode?: string;
}
/** The product id a quick item's line goes to the server with: the API's `QUICK_LINE_ID`. */
export const QUICK_LINE_ID = '00000000-0000-0000-0000-000000000000';
/** A quick item's line on the bill has a product id of its own, so two quick items are two rows. */
export const QUICK_PREFIX = 'quick-';
export const isQuickLine = (id: string): boolean => id.startsWith(QUICK_PREFIX);
/** As a product's barcode may be (the API's 0119): printable ASCII with no space, at most 64. */
export const QUICK_BARCODE_MAX = 64;
/**
 * Jira GRW-804 (review C4) — a scanned code as a quick item keeps it: what is not printable ASCII (a Code 39's space, a line break) becomes `_`,
 * and past 64 it is cut (a QR code's long address), as the server keeps it. Null: nothing left of it, and no quick item is offered.
 */
export function quickBarcode(raw: string): string | null {
  const code = raw.trim().replace(/[^!-~]+/g, '_').slice(0, QUICK_BARCODE_MAX);
  return code === '' ? null : code;
}

/**
 * The bill's product lines (one per unit) grouped for the route: one entry per product, and per SIZE of a product that
 * has sizes — the size is what the server takes the unit from, so two sizes of one shirt are two entries, never one.
 * `amounts[i]` is what line i came to; `drawn[i]`, when given, what it was drawn at before the bill's discount.
 */
export function groupProductLines(
  lines: ReadonlyArray<{ product?: { id: string; variantId?: string; addons?: readonly string[]; handCounted?: true; quick?: QuickItem } }>,
  amounts: readonly number[],
  drawn?: readonly number[],
): SoldProduct[] {
  const sold = new Map<string, SoldProduct>();
  lines.forEach((l, i) => {
    if (!l.product) return;
    const key = productLineKey(l.product.id, l.product.variantId, l.product.addons);
    // Jira GRW-804 (FR-5) — a quick item goes as the API's quick line, with what was typed; the bill keeps its own id for it.
    const quick = l.product.quick;
    const at = sold.get(key) ?? {
      productId: quick ? QUICK_LINE_ID : l.product.id,
      ...(l.product.variantId && !quick ? { variantId: l.product.variantId } : {}),
      ...(l.product.addons && l.product.addons.length > 0 && !quick ? { addons: [...l.product.addons] } : {}),
      qty: 0,
      paidMinor: 0,
      ...(drawn ? { drawnMinor: 0 } : {}),
      ...(quick ? { quick: { name: quick.name, gstRateBp: quick.gstRateBp, ...(quick.barcode ? { barcode: quick.barcode } : {}) } } : {}),
    };
    // Jira GRW-804 (FR-2; review C5) — each piece put on past the till's 0 is counted by hand; the ones before it are not.
    if (l.product.handCounted && !quick) at.handCounted = (at.handCounted ?? 0) + 1;
    at.qty += 1;
    at.paidMinor += amounts[i] ?? 0;
    if (drawn) at.drawnMinor = (at.drawnMinor ?? 0) + (drawn[i] ?? 0);
    sold.set(key, at);
  });
  return [...sold.values()];
}

/** The option's own name, for a chip row's label ("Colour"). */
export const secondAxisName = (p: Product): string => (p.optionAxes ?? [])[1]?.name ?? '';

/** Re-export the axis type so a caller needs one import. */
export type { SizeAxis };

/**
 * QA, 2026-12-29 — the products of a bill as its receipt lists them: each as it was drawn (the price typed on its row, before
 * the bill's discount), and what came off them all, for the one Discount line (below 0: what a total typed up added). A line that does
 * not say is at what was charged.
 */
export function rungUpLines(sold: readonly SoldProduct[]): { lines: Array<{ qty: number; eachMinor: number; amountMinor: number }>; offMinor: number } {
  const lines = sold.map((p) => {
    const amountMinor = p.drawnMinor ?? p.paidMinor;
    return { qty: p.qty, eachMinor: Math.round(amountMinor / Math.max(1, p.qty)), amountMinor };
  });
  return { lines, offMinor: lines.reduce((n, l) => n + l.amountMinor, 0) - sold.reduce((n, p) => n + p.paidMinor, 0) };
}

/**
 * QA, 2026-12-29 — the slip of a bill kept offline, so that it adds up: its lines, less the discount and the offers, plus the GST
 * added on top, are what was paid. The GST is what the paid amount has over the rest.
 */
export function slipSums(rung: ReturnType<typeof rungUpLines>, offers: ReadonlyArray<{ offMinor: number }>, paidMinor: number): { subTotalMinor: number; taxMinor: number } {
  const subTotalMinor = rung.lines.reduce((n, l) => n + l.amountMinor, 0);
  return { subTotalMinor, taxMinor: Math.max(0, paidMinor - (subTotalMinor - rung.offMinor - offers.reduce((n, o) => n + o.offMinor, 0))) };
}
