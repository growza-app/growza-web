import { lineKey, lineMinor, onePrice, type BillLine } from './BillCard';

/**
 * Owner, 2026-12-29 — the price typed for a bill row is the price of ONE piece, at every till: a shop's product, a
 * salon's "Haircut × 2", a kitchen's dish. This replaces the rule of 2026-10-14, where the figure was the row's total
 * spread over its pieces: "School Belt Black" ₹150 × 2 with 140 typed read "₹70 × 2" and took ₹140 for two belts.
 *
 * The bill holds one line per piece, so the rule is one sentence: every piece of the row is charged the typed figure.
 * Nothing is divided, so no paisa is lost or made, and what the route is sent — a product's count with what its pieces
 * add up to, a service leg per piece — is the row as it is drawn. A package row is not pieces: its figure is the
 * package price, as it always was.
 *
 * The exception (review, 2026-12-29) — a SERVICE row whose pieces are NOT all one price (`onePrice`): a booking's Haircut
 * at ₹300 with one stylist and ₹500 with another, or a booked ₹300 Haircut joined by one at today's ₹350. "The price of
 * one" is not one number there, and writing one figure on every piece would charge the ₹300 leg ₹500. That row keeps the
 * 2026-10-14 meaning — the figure is the row's TOTAL, shared by list price — and the keypad says so: no "one" in its
 * title, the row's total in its figure.
 *
 * A PRODUCT row has no such exception: its pieces are the same thing, whatever each listed at when it was tapped (two
 * footballs held at ₹899 and one added at today's ₹949; a dish picked before its table's +10% area). The typed figure is
 * always one piece's. While its pieces cost different prices now, there is no figure to open the keypad on, so it opens
 * empty. That is also a bill held under the old rule (three pens, 100 typed: 33.33 / 33.33 / 33.34): it comes back at
 * ₹100 and changes only when a price is typed.
 *
 * And a figure left as the keypad opened on it is not a price typed: nothing is written.
 *
 * Plain functions, apart from the screen, so the sums are tested without a browser.
 */

/**
 * A total shared over lines in proportion to their list prices, the last line with a price taking the rounding.
 * The API wants an amount per leg; the owner wants to type one number.
 *
 * Review, 2026-12-29 — never a free line, and never less than 0: 3 × ₹100 and a dish typed ₹0 last, ₹100 off, is
 * 6667 × 3 = 20001, and the free dish was sent −1, which the server refuses. With no price on any line, the last takes it all.
 */
export function spread(lines: readonly { priceMinor: number }[], totalMinor: number): number[] {
  const list = lines.reduce((sum, l) => sum + l.priceMinor, 0);
  const last = list === 0 ? lines.length - 1 : lines.map((l) => l.priceMinor > 0).lastIndexOf(true);
  let left = totalMinor;
  const shares = lines.map((l, i) => {
    if (i === last || list === 0) return 0;
    const share = Math.min(left, Math.round((totalMinor * l.priceMinor) / list));
    left -= share;
    return share;
  });
  if (last >= 0) shares[last] = left;
  return shares;
}

/**
 * What the till asks the server about the bill's offers: the lines, and the counter's discount.
 *
 * A coupon goes on the bill at its prices before the discount (it and the discount never stack); else the lines as they will be sent.
 * Review, 2026-12-29 — a total typed UP is a price, not a discount, so none is sent (−₹100 was, the server refused it, and the coupon went
 * with no word): the coupon stays, on the lines as they are charged.
 */
export function offersOnBill(baseAmounts: readonly number[], totalMinor: number, couponOn: boolean): { amounts: readonly number[]; discountMinor: number } {
  const listMinor = baseAmounts.reduce((n, m) => n + m, 0);
  const amounts = couponOn && totalMinor <= listMinor ? baseAmounts : spread(baseAmounts.map((priceMinor) => ({ priceMinor })), totalMinor);
  return { amounts, discountMinor: Math.max(0, listMinor - totalMinor) };
}

/** A piece of the row `key`: a single with that key. A package's legs are never pieces of a single's row. */
const inRow = (l: BillLine, key: string): boolean => !l.pkg && lineKey(l) === key;

/**
 * What the keypad opens with for the row `key`, and what its figure means.
 *
 * `perPiece` — the figure is ONE piece's (a product row always; a service row whose pieces are one price): `listMinor`
 * and `nowMinor` are a piece's list price (the newest piece's) and what it costs now — null for product pieces that cost
 * different prices now. Otherwise (a service row of unlike pieces, or a package) the figure is the whole row's, and both
 * are the row's. `count` is how many pieces; a package is one.
 */
export function rowPiece(lines: readonly BillLine[], key: string): { name: string; count: number; perPiece: boolean; listMinor: number; nowMinor: number | null } | null {
  const pkgLine = lines.find((l) => l.pkg?.key === key);
  if (pkgLine) return { name: pkgLine.pkg!.title, count: 1, perPiece: false, listMinor: pkgLine.pkg!.priceMinor, nowMinor: pkgLine.pkg!.priceMinor };
  const own = lines.filter((l) => inRow(l, key));
  const first = own[0];
  if (!first) return null;
  const even = onePrice(own);
  if (even || first.product) return { name: first.name, count: own.length, perPiece: true, listMinor: own[own.length - 1]!.priceMinor, nowMinor: even ? lineMinor(first) : null };
  return { name: first.name, count: own.length, perPiece: false, listMinor: own.reduce((sum, l) => sum + l.priceMinor, 0), nowMinor: own.reduce((sum, l) => sum + lineMinor(l), 0) };
}

/**
 * The bill with the row `key` priced at `minor`, as the keypad's figure for that row means it (`rowPiece`): each piece
 * at `minor`; for a service row of unlike pieces, `minor` shared over them by list price; for a package, its price.
 * The same array back when there is nothing to do: no such row, or `minor` is what the keypad opened on.
 */
export function priceRow<L extends BillLine>(lines: L[], key: string, minor: number): L[] {
  const row = rowPiece(lines, key);
  if (!row || row.nowMinor === minor) return lines;
  if (lines.some((l) => l.pkg?.key === key)) return lines.map((l) => (l.pkg?.key === key ? { ...l, pkg: { ...l.pkg!, priceMinor: minor } } : l));
  if (row.perPiece) return lines.map((l) => (inRow(l, key) ? { ...l, paidMinor: minor } : l));
  const at = lines.map((l, i) => (inRow(l, key) ? i : -1)).filter((i) => i >= 0);
  const shares = spread(at.map((i) => lines[i]!), minor);
  const next = [...lines];
  at.forEach((i, k) => (next[i] = { ...lines[i]!, paidMinor: shares[k]! }));
  return next;
}

/**
 * One more piece for the bill, charged as its row is: at the price typed for that row (2 belts at ₹140, a third
 * added → ₹420), else at its list price. A product joins at the row's typed price even if its shelf price has moved since.
 * A service only if it lists at the row's own price. A row of unlike pieces has no one price to join at.
 */
export function joinRow<L extends BillLine>(lines: readonly L[], piece: L): L {
  const next = { ...piece };
  delete next.paidMinor;
  if (piece.pkg) return next;
  const own = lines.filter((l) => inRow(l, lineKey(piece)));
  const first = own[0];
  if (first && onePrice(own) && (piece.product || first.priceMinor === piece.priceMinor) && own.some((l) => l.paidMinor !== undefined)) next.paidMinor = lineMinor(first);
  return next;
}

/**
 * What the bill is worth at its list prices, whatever was typed on it: a bill charged ₹0 of that is a free one, the owner's
 * with a reason (Jira GRW-725). Counted as the server counts it (`listPriceOf`): a package at its own price, or its services'
 * prices when that is not known.
 */
export function worthMinor(lines: readonly BillLine[], packagePrice: (id: string) => number | null): number {
  let sum = 0;
  const seen = new Set<string>();
  for (const l of lines) {
    const whole = l.pkg ? packagePrice(l.pkg.id) : null;
    if (whole === null) sum += l.priceMinor;
    else if (!seen.has(l.pkg!.key)) sum += whole;
    if (l.pkg) seen.add(l.pkg.key);
  }
  return sum;
}
