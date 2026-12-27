import type { DeliveryInput, Product } from '../../lib/api-types';
import { marginPct, roundPrice, type Rounding, MAX_PRICE_MINOR } from '../prices/price-math';

/**
 * Owner, 2026-12-27 — Stock came in: landed cost. One piece costs its bill price plus its share of the bill's GST (when the
 * delivery counts it) and of the transport, shared by price: every line goes up by the same share, so a dearer line carries
 * more. 20 kurtis at ₹550, ₹550 GST, ₹450 transport → ₹550 + ₹27.50 GST + ₹22.50 transport = ₹600. The API works out the same
 * cost on save (`landedUnitCosts`, growza buying-cost.ts); this is what the sheet shows before it.
 */
export interface BillExtra {
  gstMinor: number | null;
  transportMinor: number | null;
  gstInCost: boolean;
}

/** One piece's cost, split for the owner to check: price + GST share + transport share = cost (whole paise, half-up). */
export interface PieceCost {
  priceMinor: number;
  gstMinor: number;
  transportMinor: number;
  costMinor: number;
}

export function pieceCosts(lines: ReadonlyArray<{ qty: number; priceMinor: number }>, bill: BillExtra): PieceCost[] {
  const goods = lines.reduce((sum, l) => sum + l.qty * l.priceMinor, 0);
  const gst = bill.gstInCost ? Math.max(0, bill.gstMinor ?? 0) : 0;
  const transport = Math.max(0, bill.transportMinor ?? 0);
  return lines.map((l) => {
    if (goods <= 0 || gst + transport === 0) return { priceMinor: l.priceMinor, gstMinor: 0, transportMinor: 0, costMinor: l.priceMinor };
    const g = (l.priceMinor * gst) / goods;
    const t = (l.priceMinor * transport) / goods;
    // The cost is rounded as the API saves it (growza `landedUnitCosts` then `wholePaise`): to four places half-up in whole
    // numbers, then to the paisa. Code review, 2026-12-27 — rounding once from the exact sum could say a paisa less than is saved.
    const num = BigInt(l.priceMinor) * BigInt(goods + gst + transport) * 10_000n;
    const four = Number((2n * num + BigInt(goods)) / (2n * BigInt(goods))) / 10_000;
    return { priceMinor: l.priceMinor, gstMinor: Math.round(g), transportMinor: Math.round(t), costMinor: Math.round(four) };
  });
}

/**
 * Does the bill's GST count in a piece's cost, before the owner says? A shop on regular GST claims it back as input credit, so it
 * is not a cost there (and its sales are shown before GST): off. Composition or not registered: the GST is money gone, so on.
 * Not known (Settings could not be read: a role without it, an older API, no network): off, as the API saves a delivery that
 * does not say — never a cost the shop may claim back. The owner can still tick it. Code review, 2026-12-27.
 */
export const gstInCostDefault = (status: 'regular' | 'composition' | 'unregistered' | null | undefined): boolean =>
  status === 'composition' || status === 'unregistered';

/** The price a markup on the cost suggests, rounded the shop's way; null for no cost, a markup out of range or too large a price. */
export function suggestedPrice(costMinor: number, markupPct: number, rounding: Rounding): number | null {
  if (!(costMinor > 0) || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 1000) return null;
  const p = roundPrice(costMinor * (1 + markupPct / 100), rounding);
  return p > 0 && p <= MAX_PRICE_MINOR ? p : null;
}

/** A markup typed in the box: a whole or decimal percent from 0 to 1000, else null. */
export function parseMarkup(text: string): number | null {
  const t = text.trim().replace(/%$/, '').trim();
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 1000 ? n : null;
}

/** One product of the delivery, as the Check list shows it: how many came, what one cost you, what it sells at, and the margin. */
export interface CostRow {
  productId: string;
  name: string;
  pieces: number;
  /** The dearest piece of this product on the bill (sizes priced apart): the one a price has to cover. */
  cost: PieceCost;
  sellsAtMinor: number | null;
  /**
   * Code review, 2026-12-27 — it has sizes. A size may sell at a price of its own (and the list's size prices leave out a size
   * with none in stock — often the very one that came in), so one sell price does not say what it sells at, and setting the
   * product's price could move sizes the owner did not mean to. The row sends the owner to the product and offers no "Use".
   */
  hasSizes: boolean;
  marginPct: number | null;
  /** The sell price is below what a piece now costs. */
  belowCost: boolean;
}

export function costRows(lines: DeliveryInput['lines'], products: readonly Product[], bill: BillExtra, names: ReadonlyMap<string, string>): CostRow[] {
  const costs = pieceCosts(lines, bill);
  const rows = new Map<string, CostRow>();
  lines.forEach((l, i) => {
    const c = costs[i]!;
    const p = products.find((x) => x.id === l.productId);
    const sells = p ? Number(p.priceMinor) : null;
    const was = rows.get(l.productId);
    if (was) {
      was.pieces += l.qty;
      if (c.costMinor > was.cost.costMinor) was.cost = c;
    } else {
      const own = l.variantId != null || (p?.variantCount ?? 0) > 0 || p?.sizePriceMinMinor != null;
      rows.set(l.productId, {
        productId: l.productId,
        name: names.get(l.productId) ?? p?.name ?? '',
        pieces: l.qty,
        cost: c,
        sellsAtMinor: own ? null : sells,
        hasSizes: own,
        marginPct: null,
        belowCost: false,
      });
    }
  });
  for (const r of rows.values()) {
    r.marginPct = r.sellsAtMinor === null ? null : marginPct(r.sellsAtMinor, r.cost.costMinor);
    r.belowCost = r.sellsAtMinor !== null && r.cost.costMinor > 0 && r.sellsAtMinor < r.cost.costMinor;
  }
  return [...rows.values()];
}

/**
 * Owner, 2026-12-27 — "Use for all" warns: each product whose chosen new price is below what it sells for now, and by how
 * much. A product with no sell price (sizes) or no new price is never a cut.
 */
export function priceCuts(rows: ReadonlyArray<{ productId: string; sellsAtMinor: number | null }>, chosen: ReadonlyMap<string, number>): Map<string, number> {
  const cuts = new Map<string, number>();
  for (const r of rows) {
    const p = chosen.get(r.productId);
    if (p !== undefined && r.sellsAtMinor !== null && p < r.sellsAtMinor) cuts.set(r.productId, r.sellsAtMinor - p);
  }
  return cuts;
}
