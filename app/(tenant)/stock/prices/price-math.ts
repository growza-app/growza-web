import type { Product } from '../../lib/api-types';

/**
 * Owner, 2026-11-29 — "add the margin so if I want to change the pricing of the product based on the demand I can".
 * Pure: the screen shows exactly what Apply would send, worked out here. Money in paise.
 */

export type RuleKind = 'pctUp' | 'pctDown' | 'rupeesUp' | 'rupeesDown' | 'margin';
export type Rounding = 'rupee' | 'end9' | 'end49';
export interface PriceRule {
  kind: RuleKind;
  /** A percent for pct* and margin; rupees for rupees*. */
  value: number;
  rounding: Rounding;
}

/** The most a price may be: the product sheet's own ceiling, ₹10,00,000. */
export const MAX_PRICE_MINOR = 100_000_000;

/** Margin on the selling price, whole percent: (price − cost) ÷ price. Null without a cost or a price. */
export function marginPct(priceMinor: number, costMinor: number | null): number | null {
  if (costMinor === null || priceMinor <= 0) return null;
  return Math.round(((priceMinor - costMinor) / priceMinor) * 100);
}

/** The price that gives `margin`% on a cost: cost ÷ (1 − margin). Null for a margin of 100% or more. */
export function priceForMargin(costMinor: number, margin: number): number | null {
  if (margin >= 100 || margin <= -100) return null;
  return costMinor / (1 - margin / 100);
}

/**
 * Indian shop prices: to the rupee, or ending in 9 (₹499, ₹1,299: the nearest ₹10, less ₹1), or ending in 49 / 99 (the
 * nearest ₹50, less ₹1). Never below ₹1 once rounded to an ending, never below ₹0.
 */
export function roundPrice(minor: number, rounding: Rounding): number {
  const rupees = minor / 100;
  if (rounding === 'rupee') return Math.max(0, Math.round(rupees)) * 100;
  const step = rounding === 'end9' ? 10 : 50;
  const r = Math.round(rupees / step) * step - 1;
  return Math.max(rounding === 'end9' ? 9 : 49, r) * 100;
}

/**
 * Bug, 2026-12-29 — the NEXT shop price at or above an amount in whole paise: the rupee above, the next price ending in 9, or
 * the next ending in 49 / 99. An amount already on one stays (₹49.00 → ₹49). Never below what goes in: for a price that has
 * to cover a cost (Stock came in). `roundPrice` above goes to the NEAREST, which may be lower — right for Change prices,
 * where the owner may cut a price on purpose, and wrong for a cost: ₹74.65 went to ₹49 on a piece that cost ₹53.32.
 */
export function roundPriceUp(minor: number, rounding: Rounding): number {
  const rupees = Math.max(0, Math.ceil(minor / 100));
  if (rounding === 'rupee') return rupees * 100;
  const step = rounding === 'end9' ? 10 : 50;
  return (Math.ceil((rupees + 1) / step) * step - 1) * 100;
}

/** The new price under a rule, or null when the rule cannot apply (a margin with no cost) or the result is out of range. */
export function newPrice(priceMinor: number, costMinor: number | null, rule: PriceRule): number | null {
  if (!Number.isFinite(rule.value) || rule.value < 0) return null;
  let raw: number;
  switch (rule.kind) {
    case 'pctUp':
      raw = priceMinor * (1 + rule.value / 100);
      break;
    case 'pctDown':
      if (rule.value >= 100) return null;
      raw = priceMinor * (1 - rule.value / 100);
      break;
    case 'rupeesUp':
      raw = priceMinor + rule.value * 100;
      break;
    case 'rupeesDown':
      raw = priceMinor - rule.value * 100;
      break;
    case 'margin': {
      if (costMinor === null || costMinor <= 0) return null;
      const p = priceForMargin(costMinor, rule.value);
      if (p === null) return null;
      raw = p;
      break;
    }
  }
  if (raw < 0) return null;
  const out = roundPrice(raw, rule.rounding);
  return out > MAX_PRICE_MINOR ? null : out;
}

/**
 * One price on the screen: a product's own, or a size's that has its own price or its own cost (0222). A size with
 * neither moves with its product and is not a row of its own.
 */
export interface PriceRow {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  size: string | null;
  category: string | null;
  /** What it sells at now; for a size at the product's price, the product's price. */
  priceMinor: number;
  /** What Apply says it was: the size's own price, or null for a size at the product's price (the server checks the same). */
  fromMinor: number | null;
  /** The size's own cost, else the product's. */
  costMinor: number | null;
}

/** Every price on the shelf, as rows: products first by name, each sized product's sizes with their own price or cost under it. */
export function priceRows(products: readonly Product[]): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const p of [...products].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!p.active) continue;
    const cost = p.costMinor === null || p.costMinor === undefined ? null : Number(p.costMinor);
    rows.push({ key: p.id, productId: p.id, variantId: null, name: p.name, size: null, category: p.categoryName ?? null, priceMinor: Number(p.priceMinor), fromMinor: Number(p.priceMinor), costMinor: cost });
    for (const s of p.sizes ?? []) {
      const ownCost = s.costMinor === null || s.costMinor === undefined ? null : Number(s.costMinor);
      if (s.priceMinor === null && ownCost === null) continue;
      rows.push({
        key: `${p.id}|${s.id}`,
        productId: p.id,
        variantId: s.id,
        name: p.name,
        size: s.option2 ? `${s.option1} / ${s.option2}` : s.option1,
        category: p.categoryName ?? null,
        priceMinor: Number(s.priceMinor ?? p.priceMinor),
        fromMinor: s.priceMinor === null ? null : Number(s.priceMinor),
        costMinor: ownCost ?? cost,
      });
    }
  }
  return rows;
}

/**
 * What Apply sends: only rows whose price changes, each with the price it was when the list was read. A size at the
 * product's price that would land on the product's own new price is not sent: it moves with the product, and stays
 * moving with it. One that lands anywhere else (a margin on its own cost) is given a price of its own — even when that
 * is today's price, if the product is moving away from it.
 */
export function changesFor(rows: readonly PriceRow[], chosen: ReadonlySet<string>, rule: PriceRule) {
  const out: Array<{ productId: string; variantId: string | null; fromMinor: number | null; toMinor: number }> = [];
  const productTo = new Map<string, number>();
  for (const r of rows) {
    if (r.variantId !== null || !chosen.has(r.key)) continue;
    productTo.set(r.productId, newPrice(r.priceMinor, r.costMinor, rule) ?? r.priceMinor);
  }
  for (const r of rows) {
    if (!chosen.has(r.key)) continue;
    const to = newPrice(r.priceMinor, r.costMinor, rule);
    if (to === null) continue;
    // Where it would be after Apply without a change of its own: a size at the product's price follows the product.
    const after = r.variantId !== null && r.fromMinor === null ? (productTo.get(r.productId) ?? r.priceMinor) : r.priceMinor;
    if (to === after) continue;
    out.push({ productId: r.productId, variantId: r.variantId, fromMinor: r.fromMinor, toMinor: to });
  }
  return out;
}
