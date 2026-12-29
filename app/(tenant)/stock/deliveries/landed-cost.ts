import type { DeliveryInput, Product } from '../../lib/api-types';
import { marginPct, roundPriceUp, type Rounding, MAX_PRICE_MINOR } from '../prices/price-math';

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

/**
 * Cost + the markup, in whole paise, rounded up. Worked in whole numbers (the markup box takes two decimals at most): ₹590 +
 * 10% is ₹649.00 exactly, where 59000 × 1.1 is a hair over it and would send "End in 49 or 99" on to ₹699.
 */
export function markupTarget(costMinor: number, markupPct: number): number {
  return Math.ceil((costMinor * (10_000 + Math.round(markupPct * 100))) / 10_000);
}

/**
 * The price a markup on the cost suggests, rounded the shop's way; null for no cost, a markup out of range or too large a price.
 * Bug, 2026-12-29 — rounded UP to the next matching price, so it is never below cost + the markup, and so never below the
 * cost: ₹53.32 + 40% = ₹74.65 is ₹75 to the rupee, ₹79 ending in 9, ₹99 ending in 49 or 99 (it said ₹49, the nearest).
 */
export function suggestedPrice(costMinor: number, markupPct: number, rounding: Rounding): number | null {
  if (!(costMinor > 0) || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 1000) return null;
  const p = roundPriceUp(markupTarget(costMinor, markupPct), rounding);
  return p > 0 && p <= MAX_PRICE_MINOR ? p : null;
}

/**
 * Bug, 2026-12-29 — the second guard on "Use": a price BELOW the piece cost is never offered or sent; the row says why. A
 * price equal to the cost is not a loss (0% on a ₹49.00 cost) and is allowed. With the rounding above a suggestion is never
 * below the cost; this holds if that ever changes. Not about today's sell price: a price below THAT may be used, and is
 * warned (`priceCuts`).
 */
export const coversCost = (priceMinor: number, costMinor: number): boolean => priceMinor >= costMinor;

/**
 * Bug, 2026-12-29 — the chosen prices that hold NOW. After "Use ₹75" the owner may change the bill price, the GST tick, the
 * transport or the quantity, and the piece cost may go above ₹75: that choice is not kept, so the product keeps its old price
 * and Save sends nothing below cost. Code review, 2026-12-29 — worked out each time from the choices as tapped, which are
 * never changed here: GST and transport are shared, so a half-typed quantity ("2" on the way to "20") makes every piece cost
 * jump for one keystroke, and the choice has to be there again when the cost comes back. A choice for a product not on the
 * bill now is left as it was (Save sends only what is on the bill).
 */
export function pricesToUse(rows: ReadonlyArray<{ productId: string; cost: { costMinor: number } }>, chosen: ReadonlyMap<string, number>): Map<string, number> {
  const kept = new Map(chosen);
  for (const r of rows) {
    const p = kept.get(r.productId);
    if (p !== undefined && !coversCost(p, r.cost.costMinor)) kept.delete(r.productId);
  }
  return kept;
}

/** A row of the cost list, as far as a price for it goes. */
type PricedRow = Pick<CostRow, 'productId' | 'hasSizes' | 'sellsAtMinor'> & { cost: { costMinor: number } };

/**
 * Code review, 2026-12-29 — what Save sends: one sell price for each product on the bill that has a kept choice (above) and
 * no sizes. Nothing for a product taken off the bill after "Use", and nothing below a piece cost.
 */
export function pricesToSave(rows: ReadonlyArray<Pick<PricedRow, 'productId' | 'hasSizes' | 'cost'>>, chosen: ReadonlyMap<string, number>): Array<{ productId: string; priceMinor: number }> {
  const kept = pricesToUse(rows, chosen);
  const out: Array<{ productId: string; priceMinor: number }> = [];
  for (const r of rows) {
    const priceMinor = kept.get(r.productId);
    if (priceMinor !== undefined && !r.hasSizes) out.push({ productId: r.productId, priceMinor });
  }
  return out;
}

/**
 * The price a row offers under "Use": the markup's suggestion, or null — no markup typed, a product with sizes, a free piece
 * (no cost to add to), a price out of range, or one below the piece cost (the second guard).
 */
export function offeredPrice(row: Pick<PricedRow, 'hasSizes' | 'cost'>, markupPct: number | null, rounding: Rounding): number | null {
  if (markupPct === null || row.hasSizes) return null;
  const p = suggestedPrice(row.cost.costMinor, markupPct, rounding);
  return p !== null && coversCost(p, row.cost.costMinor) ? p : null;
}

/** Every row with a price to offer. "Use for all" shows when there is more than one: a free piece or a product with sizes is not counted. */
export function offeredPrices(rows: ReadonlyArray<Pick<PricedRow, 'productId' | 'hasSizes' | 'cost'>>, markupPct: number | null, rounding: Rounding): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const p = offeredPrice(r, markupPct, rounding);
    if (p !== null) out.set(r.productId, p);
  }
  return out;
}

/** What "Use for all" takes: every offered price that changes what the product sells at. These become the chosen prices. */
export function pricesForAll(rows: ReadonlyArray<PricedRow>, markupPct: number | null, rounding: Rounding): Map<string, number> {
  const out = offeredPrices(rows, markupPct, rounding);
  for (const r of rows) if (out.get(r.productId) === r.sellsAtMinor) out.delete(r.productId);
  return out;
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
