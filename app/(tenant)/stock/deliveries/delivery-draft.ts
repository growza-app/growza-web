import type { DeliveryDetail, DeliveryInput, Product, SupplierOrderDetail } from '../../lib/api-types';
import { parseRupees, rupeesText } from '../../lib/kitchen-units';
import { sizeLabel } from '../../lib/till-sizes';
import { blankDate, datesOfLine, readDates, type DateDraft, type DateDraftProblem, type SavedDate } from '../../lib/receive-dates';

export type { DateDraft, DateDraftProblem };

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
  /** Jira GRW-779 — on a delivery against an order: how many of this size were asked for, and how many came before. */
  ordered?: number;
  came?: number;
  /**
   * Jira GRW-783 — on a product with "Has an expiry date": the dates on the packs that came, one row to start ("+ another date"
   * adds more). With one row its count is the size's count; with several, each says how many.
   */
  dates?: DateDraft[];
  /** Fix pass — on a saved line, the dates it brought as saved: one that has passed since may stay (the API's rule). */
  savedDates?: SavedDate[];
}

export interface GroupDraft {
  key: string;
  productId: string;
  name: string;
  sizes: SizeDraft[];
  /** Jira GRW-779 — a product on the order being received: every row may be left at 0 ("didn't come"). */
  fromOrder?: boolean;
  /** Jira GRW-783 — the product keeps its stock by date: each size that came says the date on its packs. */
  hasExpiry?: boolean;
}

/** Why a product's rows cannot be sent; the sheet shows it under that product. */
export type DraftProblem = 'badQty' | 'badPrice' | 'priceNeeded' | DateDraftProblem;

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
  if (p.hasExpiry) return { key: groupKey(), productId: p.id, name: p.name, sizes: sizes.map((s) => ({ ...s, dates: [blankDate()] })), hasExpiry: true };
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
      const hasExpiry = p ? p.hasExpiry === true : Array.isArray(line.batches);
      g = { key: groupKey(), productId: line.productId, name: p?.name ?? line.name, sizes: [], ...(hasExpiry ? { hasExpiry } : {}) };
      if (p?.sizes?.length) {
        g.sizes = p.sizes.map((s) => ({
          variantId: s.id,
          label: sizeLabel(s),
          qty: '',
          price: costText(p, s.costMinor),
          priceTouched: false,
          stock: s.stock,
          ...(hasExpiry ? { dates: [blankDate()] } : {}),
        }));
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
      // Jira GRW-783 — the dates the line brought, as saved; a line saved before the switch opens with one blank row.
      ...(g.hasExpiry ? { dates: datesOfLine(line.batches), savedDates: (line.batches ?? []).map((b) => ({ qty: b.qty, expiresOn: b.expiresOn, batchNo: b.batchNo ?? null })) } : {}),
    };
    const at = g.sizes.findIndex((s) => s.variantId === line.variantId && !s.lineId);
    if (at >= 0) g.sizes[at] = row;
    else g.sizes.push(row);
  }
  return groups;
}

/** Jira GRW-779 — pieces of an order line still to come: ordered less what came, never below 0. */
export const stillOf = (l: { qty: number; came?: number }): number => Math.max(0, l.qty - (l.came ?? 0));

/**
 * Jira GRW-779 FR-01 — a delivery against an order, filled in: each product on the order with every size it is sold in, the sizes
 * asked for filled with what is still to come ("All came") and the price expected (else the cost). A size that has all come is
 * left blank; a product no longer in the list keeps the order's own name and size (the API refuses it, in its words, if it is sent).
 */
export function groupsFromOrder(order: SupplierOrderDetail, products: readonly Product[]): GroupDraft[] {
  const byId = new Map(products.map((p) => [p.id, p] as const));
  const groups: GroupDraft[] = [];
  for (const line of order.lines) {
    if (!line.productId) continue;
    let g = groups.find((x) => x.productId === line.productId);
    const p = byId.get(line.productId);
    if (!g) {
      g = { key: groupKey(), productId: line.productId, name: p?.name ?? line.name, sizes: p ? groupOf(p).sizes : [], fromOrder: true, ...(p?.hasExpiry ? { hasExpiry: true } : {}) };
      groups.push(g);
    }
    const still = stillOf(line);
    const at = g.sizes.findIndex((x) => x.variantId === line.variantId);
    const base: SizeDraft =
      at >= 0
        ? g.sizes[at]!
        : { variantId: line.variantId, label: line.sizeLabel, qty: '', price: '', priceTouched: false, stock: null, ...(g.hasExpiry ? { dates: [blankDate()] } : {}) };
    const expected = typeof line.priceMinor === 'number' ? rupeesText(line.priceMinor) : null;
    const row: SizeDraft = {
      ...base,
      qty: still > 0 ? String(still) : '',
      price: expected ?? base.price,
      priceTouched: expected !== null,
      ordered: line.qty,
      came: line.came ?? 0,
    };
    if (at >= 0) g.sizes[at] = row;
    else g.sizes.push(row);
  }
  return groups;
}

/**
 * Jira GRW-779 — "All came": every size of the order back to what is still to come (anything typed over it put back); products
 * added that are not on the order are kept as they are.
 */
export function allCame(groups: readonly GroupDraft[]): GroupDraft[] {
  const filled = (s: SizeDraft): string => {
    const still = s.ordered === undefined ? 0 : stillOf({ qty: s.ordered, came: s.came });
    return still > 0 ? String(still) : '';
  };
  return groups.map((g) => (g.fromOrder ? { ...g, sizes: g.sizes.map((s) => ({ ...s, qty: filled(s) })) } : g));
}

/** Jira GRW-779 — the draft still reads as "All came": every ordered size at what is still to come, nothing else typed on them. */
export function isAllCame(groups: readonly GroupDraft[]): boolean {
  const filled = allCame(groups);
  return groups.every((g, i) => g.sizes.every((s, j) => s.qty.trim() === filled[i]!.sizes[j]!.qty));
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
 *
 * Jira GRW-783 — a product kept by date sends the dates on its packs (`batches`), checked first against `today`, the business's
 * own day (`readDates`).
 */
export function readDraft(groups: readonly GroupDraft[], today = ''): ReadDraft {
  const lines: DeliveryInput['lines'] = [];
  const problems = new Map<string, DraftProblem>();
  let goodsMinor = 0;
  for (const g of groups) {
    let filled = 0;
    for (const s of g.sizes) {
      // Jira GRW-779 — on an order, a size left at 0 did not come: it is left off like a blank one.
      if (s.qty.trim() === '' || (g.fromOrder && /^0+$/.test(s.qty.trim()))) continue;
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
      // QA round 3 (#14) — the money counts as soon as the count and price read: a date still to fill is said on its line, the
      // Save bar never drops to ₹0 for it.
      goodsMinor += price * qty;
      const dated = g.hasExpiry ? readDates(s, qty, today) : null;
      if (dated && !dated.ok) {
        if (!problems.has(g.key)) problems.set(g.key, dated.problem);
        continue;
      }
      lines.push({
        ...(s.lineId ? { id: s.lineId } : {}),
        productId: g.productId,
        variantId: s.variantId,
        qty,
        priceMinor: price,
        ...(dated?.ok && dated.batches ? { batches: dated.batches } : {}),
      });
    }
    // A product on the order with nothing come is fine; the sheet says "Nothing came?" when that is true of all of them.
    if (filled === 0 && !g.fromOrder) problems.set(g.key, 'badQty');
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
