import type { DeliveryDetail, DeliveryInput, Product } from '../../lib/api-types';
import { parseRupees, rupeesText } from '../../lib/kitchen-units';
import { sizeLabel } from '../../lib/till-sizes';

/**
 * Jira GRW-776 — the "Stock came in" form as plain data: a product picked once, with a row for each of its sizes (or one row for a
 * product with none), how many came and the price a piece. Kept apart from the sheet so the rules are tested without a browser.
 */

/** The API's limits (buying-deliveries.controller.ts): pieces a line, paise a piece, lines a delivery. */
export const MAX_QTY = 1_000_000;
export const MAX_PRICE_MINOR = 100_000_000;
export const MAX_LINES = 200;

export interface SizeDraft {
  /** Null for a product with no sizes. */
  variantId: string | null;
  /** "30 / White"; null for a product with no sizes. */
  label: string | null;
  /** The saved line this row edits, on a delivery opened again. */
  lineId?: string;
  qty: string;
  price: string;
  /** Typed (or read from the bill) — a supplier picked later does not overwrite it with their last price. */
  priceTouched: boolean;
  /** The count on the shelf now; null when the size is no longer sold. */
  stock: number | null;
}

export interface GroupDraft {
  key: string;
  productId: string;
  name: string;
  sizes: SizeDraft[];
}

/** Why a product's rows cannot be sent; the sheet shows it under that product. */
export type DraftProblem = 'badQty' | 'badPrice' | 'priceNeeded';

let nextKey = 0;
export const groupKey = (): string => `g${++nextKey}`;

/** The price a row starts with: the size's own cost, else the product's (FR-04's fallback). Blank when neither is known. */
export function costText(p: Pick<Product, 'costMinor'>, sizeCost?: string | null): string {
  const minor = sizeCost ?? p.costMinor;
  return minor === null || minor === undefined || minor === '' ? '' : rupeesText(Number(minor));
}

/** A product as a new group: every size it is sold in, none filled yet (only the sizes that came are typed in). */
export function groupOf(p: Product): GroupDraft {
  const sizes: SizeDraft[] =
    p.sizes && p.sizes.length > 0
      ? p.sizes.map((s) => ({ variantId: s.id, label: sizeLabel(s), qty: '', price: costText(p, s.costMinor), priceTouched: false, stock: s.stock }))
      : [{ variantId: null, label: null, qty: '', price: costText(p), priceTouched: false, stock: p.stock }];
  return { key: groupKey(), productId: p.id, name: p.name, sizes };
}

/**
 * A saved delivery as groups: its lines, in the bill's order, with each product's other sizes beside them (blank) so a size
 * that was missed can be added. A line whose product or size is no longer on sale keeps the name and size the delivery carries.
 */
export function groupsOf(d: DeliveryDetail, products: readonly Product[]): GroupDraft[] {
  const byId = new Map(products.map((p) => [p.id, p] as const));
  const groups: GroupDraft[] = [];
  for (const line of d.lines) {
    let g = groups.find((x) => x.productId === line.productId);
    if (!g) {
      const p = byId.get(line.productId);
      g = { key: groupKey(), productId: line.productId, name: p?.name ?? line.name, sizes: [] };
      if (p?.sizes?.length) {
        g.sizes = p.sizes.map((s) => ({ variantId: s.id, label: sizeLabel(s), qty: '', price: costText(p, s.costMinor), priceTouched: false, stock: s.stock }));
      }
      groups.push(g);
    }
    const row: SizeDraft = {
      variantId: line.variantId,
      label: line.sizeLabel,
      lineId: line.id,
      qty: String(line.qty),
      price: typeof line.priceMinor === 'number' ? rupeesText(line.priceMinor) : '',
      priceTouched: typeof line.priceMinor === 'number',
      stock: line.stock,
    };
    const at = g.sizes.findIndex((s) => s.variantId === line.variantId && !s.lineId);
    if (at >= 0) g.sizes[at] = row;
    else g.sizes.push(row);
  }
  return groups;
}

/** Fill the prices nobody typed with what this supplier charged last (FR-04). `prices` is the API's answer for one product. */
export function withLastPrices(g: GroupDraft, prices: ReadonlyArray<{ variantId: string | null; priceMinor: number }>): GroupDraft {
  const last = new Map(prices.map((p) => [p.variantId, p.priceMinor] as const));
  return {
    ...g,
    sizes: g.sizes.map((s) => (!s.priceTouched && last.has(s.variantId) ? { ...s, price: rupeesText(last.get(s.variantId)!) } : s)),
  };
}

/** Whole pieces, 1 or more — never 0, a minus, or a part ("Write how many came (1 or more)"). */
export function parseQty(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_QTY ? n : null;
}

export interface ReadDraft {
  lines: DeliveryInput['lines'];
  /** The lines before GST, in paise — what the pinned bar adds GST to. */
  goodsMinor: number;
  /** Each product that cannot be sent, by its group key. */
  problems: Map<string, DraftProblem>;
  tooMany: boolean;
}

/**
 * What the sheet would send. A blank row is a size that did not come and is left off (on a saved delivery, that takes the line
 * off); a product with every row blank is a mistake ("Write how many came"). The total counts every row that reads.
 */
export function readDraft(groups: readonly GroupDraft[]): ReadDraft {
  const lines: DeliveryInput['lines'] = [];
  const problems = new Map<string, DraftProblem>();
  let goodsMinor = 0;
  for (const g of groups) {
    let filled = 0;
    for (const s of g.sizes) {
      if (s.qty.trim() === '') continue;
      filled++;
      const qty = parseQty(s.qty);
      if (qty === null) {
        problems.set(g.key, 'badQty');
        continue;
      }
      if (s.price.trim() === '') {
        if (!problems.has(g.key)) problems.set(g.key, 'priceNeeded');
        continue;
      }
      const price = parseRupees(s.price);
      if (price === null || price > MAX_PRICE_MINOR) {
        if (!problems.has(g.key)) problems.set(g.key, 'badPrice');
        continue;
      }
      goodsMinor += price * qty;
      lines.push({ ...(s.lineId ? { id: s.lineId } : {}), productId: g.productId, variantId: s.variantId, qty, priceMinor: price });
    }
    if (filled === 0) problems.set(g.key, 'badQty');
  }
  return { lines, goodsMinor, problems, tooMany: lines.length > MAX_LINES };
}

/** A scanned code: the size (or the product with no sizes) it is printed on, at this branch. */
export function findCode(products: readonly Product[], code: string): { product: Product; variantId: string | null } | null {
  const c = code.trim();
  if (!c) return null;
  for (const p of products) {
    for (const s of p.sizes ?? []) if (s.barcode === c || s.sku === c) return { product: p, variantId: s.id };
    if (!(p.sizes?.length) && (p.barcode === c || p.sku === c)) return { product: p, variantId: null };
  }
  return null;
}

/** One more piece of a size (or of the product), from a scan: the product's group is added when it is not on the bill yet. */
export function addOne(groups: readonly GroupDraft[], product: Product, variantId: string | null): GroupDraft[] {
  const at = groups.findIndex((g) => g.productId === product.id);
  const base = at >= 0 ? groups[at]! : groupOf(product);
  const bump = (s: SizeDraft): SizeDraft => (s.variantId === variantId ? { ...s, qty: String((parseQty(s.qty) ?? 0) + 1) } : s);
  const next = { ...base, sizes: base.sizes.map(bump) };
  return at >= 0 ? groups.map((g, i) => (i === at ? next : g)) : [...groups, next];
}
