/*
 * COPY — do not edit here. Copied from the growza API repo, shared/src/money/paise.ts, at commit f7af382f (Jira GRW-801).
 * The dashboard pins @growza-app/shared 1.0.89, which has no money rules yet; this copy stands in until a published shared has them,
 * then these imports move to '@growza-app/shared' and the folder goes. Change the API's file and copy it again; money-rules.test.ts
 * runs the API's own fixed cases against this copy. The one change: relative imports without '.js'.
 */
/**
 * Jira GRW-801 — the rounding and sharing rules of money, in whole paise. The API and the till use these, and nothing else.
 *
 * One rounding rule: half away from zero, to the paisa (`Math.round` for an amount that is not below 0).
 */

/** The GST on top of an amount at a rate in basis points (18% = 1800): half away from zero, to the paisa. */
export function taxOn(amountMinor: number, rateBp: number): number {
  return Math.round((amountMinor * rateBp) / 10_000);
}

/**
 * The GST inside a price that includes it: the price less the price ÷ (1 + rate). The taxable part is rounded half up and the GST
 * is what is left, so taxable + GST is the price exactly. ₹1,180 at 18% holds ₹180. 0% holds nothing.
 */
export function taxIncludedIn(totalMinor: number, rateBp: number): number {
  if (rateBp <= 0) return 0;
  const taxable = Math.round((totalMinor * 10_000) / (10_000 + rateBp));
  return totalMinor - taxable;
}

/** A % of an amount, in basis points (12.5% = 1250): half up, to the paisa. */
export function percentOf(amountMinor: number, bp: number): number {
  return Math.floor((amountMinor * bp + 5_000) / 10_000);
}

/** Parts that add to `target` exactly, in proportion to `weights`: the floors, then a paisa each to the largest remainders, ties to the earlier. */
export function apportion(weights: readonly number[], target: number): number[] {
  const total = weights.reduce((s, a) => s + a, 0);
  if (total <= 0 || target <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (w * target) / total);
  const out = exact.map((e) => Math.floor(e));
  let left = target - out.reduce((s, v) => s + v, 0);
  const order = exact.map((e, i) => ({ i, rem: e - Math.floor(e) })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

/**
 * Jira GRW-648 — one discount taken off the lines of a bill, each line in proportion to what it is (BR-2: the parts add up to the
 * paisa). Returns what each line is after it. A line never goes below 0, and a discount larger than the bill takes all of it.
 *
 * Largest remainder, never a floor per line: the paise a floor loses would be the business keeping part of a discount it gave. The
 * same bill always shares the same way, so a receipt printed again says what it said the first time.
 */
export function spreadDiscount(amountsMinor: readonly number[], discountMinor: number): number[] {
  const net = amountsMinor.map((a) => Math.max(0, Math.trunc(a)));
  if (discountMinor <= 0) return net;
  const total = net.reduce((s, a) => s + a, 0);
  if (total <= 0) return net;
  if (discountMinor >= total) return net.map(() => 0);
  const share = apportion(net, discountMinor);
  return net.map((a, i) => a - share[i]!);
}
