interface DiscountLine {
  qty: number;
  priceMinor?: string;
  paidMinor?: string;
  drawnMinor?: string;
  swappedFromId: string | null;
  cancelReason?: string | null;
  /** `item`, or the service charge and the GST added on top, which no till draws. */
  kind?: string;
}

/** A line of the sale itself: not a size swapped in later, not a dish taken off before it was paid for. */
const isSold = (l: DiscountLine): boolean => l.swappedFromId === null && !l.cancelReason;
/** What the till drew the line at; its own price where the line does not say. */
const drawnOf = (l: DiscountLine): number => (l.drawnMinor === undefined ? Number(l.priceMinor) * l.qty : Number(l.drawnMinor));

/**
 * QA 2026-11-15 — the discount the counter gave on an order, for the order screen.
 *
 * The bill's lines carry what was charged, so a discount shows on an order only as smaller line amounts: the screen
 * said "Tikka ₹150 · Total ₹200" and nothing about the ₹40 that came off a ₹240 bill. This is that ₹40: the lines at
 * their own prices, less what they were charged, less any reward points (which the screen already names on their
 * own line). The order as it was sold — a later return does not change what was given off it.
 *
 * Owner, 2026-12-29 — a price typed on a till row is a price, not a discount: where the line says what the till drew it at
 * (`drawnMinor`), that is what the discount comes off, not the catalogue's price. A line that does not say (an order from
 * before, a delivery app's) is at its own price, as it always was. A dish taken off before the bill was paid
 * (`cancelReason`) was never sold, so its price is not a discount.
 *
 * Lines that replaced another in a size swap are left out: they are the same sale's units again, not a second sale.
 * Null when the viewer is not shown money (no prices on the lines), or nothing came off.
 */
export function orderDiscountMinor(lines: readonly DiscountLine[], rewardDiscountMinor = 0): number | null {
  const sold = lines.filter(isSold);
  if (sold.length === 0 || sold.some((l) => l.priceMinor === undefined || l.paidMinor === undefined)) return null;
  const drawn = sold.reduce((n, l) => n + drawnOf(l), 0);
  const paid = sold.reduce((n, l) => n + Number(l.paidMinor), 0);
  const off = drawn - paid - rewardDiscountMinor;
  return off > 0 ? off : null;
}

/**
 * QA, 2026-12-29 — the coupon and the buy-get offers a bill took, by name, and what is left of `offMinor` (all that came off
 * but the points) for the counter's own discount. An offer that does not fit in it is not named: the bill's lines are already
 * at the price after it (an order that does not say what it was drawn at), and naming it would take it off twice.
 */
export function namedOffers<O extends { offMinor: number }>(offMinor: number, offers: readonly O[]): { offers: O[]; restMinor: number } {
  let restMinor = offMinor;
  const named = offers.filter((o) => o.offMinor > 0 && o.offMinor <= restMinor && (restMinor -= o.offMinor) >= 0);
  return { offers: named, restMinor };
}

/**
 * QA, 2026-12-29 — a total typed UP at the till, ₹300 to ₹400: what was added, so the line stays at ₹300 with "Added ₹100" on its own, as the
 * paid screen has it. What was charged, with all that came off put back, above what the lines were drawn at. Only where every dish or
 * product says what that was: on any other order a price above the list is just the price. 0 when nothing was added.
 */
function addedMinorOn(lines: readonly DiscountLine[], rewardDiscountMinor: number, offersMinor: number): number {
  const sold = lines.filter(isSold);
  if (sold.length === 0 || sold.some((l) => l.paidMinor === undefined || ((l.kind ?? 'item') === 'item' && l.drawnMinor === undefined))) return 0;
  return Math.max(0, sold.reduce((n, l) => n + Number(l.paidMinor) - drawnOf(l), 0) + rewardDiscountMinor + offersMinor);
}

/** All that stands between a bill's lines and its total, but the points: what was added, each offer by name, the counter's own discount. */
export function billOff<O extends { offMinor: number }>(lines: readonly DiscountLine[], rewardDiscountMinor: number, offers: readonly O[]): { offers: O[]; restMinor: number; addedMinor: number } {
  const addedMinor = addedMinorOn(lines, rewardDiscountMinor, offers.reduce((n, o) => n + o.offMinor, 0));
  if (addedMinor > 0) return { offers: offers.filter((o) => o.offMinor > 0), restMinor: 0, addedMinor };
  return { ...namedOffers(orderDiscountMinor(lines, rewardDiscountMinor) ?? 0, offers), addedMinor: 0 };
}

type Points = { points: number; discountMinor: string };

/**
 * Review, 2026-12-29 — the points an order was paid with at the sale. The lines are as they were sold, so points a return gave back since are
 * still what came off them: with only the ones kept, 3 at ₹100 for 30 points, one brought back, read "Discount on the bill −₹10". An older
 * API sends only the ones kept.
 */
export function pointsSpentOn(order: { rewardPoints?: Points | null; pointsRedeemed?: Points | null }): Points | null {
  return order.pointsRedeemed ?? order.rewardPoints ?? null;
}

/** Do the bill's lines say what the till drew, so that less what came off (or with what was added) they are the total? Else each says what was paid for it. */
export function linesAreAsDrawn(lines: readonly DiscountLine[], rewardDiscountMinor = 0): boolean {
  const sold = lines.filter(isSold);
  if (addedMinorOn(lines, rewardDiscountMinor, 0) > 0) return true;
  return sold.some((l) => l.drawnMinor !== undefined) && sold.reduce((n, l) => n + drawnOf(l) - Number(l.paidMinor), 0) - rewardDiscountMinor >= 0;
}

/**
 * What each line of a bill says, in line order (QA, 2026-12-29): what the till drew it at, before the bill's discount, so the
 * lines less "Discount on the bill" (and the points) come to the total. It said what was paid for the line, ₹270, with the
 * ₹30 that made it ₹270 taken off again below it.
 *
 * What was paid for the line, as before, where nothing on the bill says how it was drawn (an order from before), on a line that
 * is not of the sale itself, and where the lines drawn come to less than was charged: there is no discount to explain it.
 * For the eye only — a return gives back what was PAID for a piece. Null for a viewer who is not shown money.
 */
export function orderLineAmounts(lines: readonly DiscountLine[], rewardDiscountMinor = 0): Array<number | null> {
  const asDrawn = linesAreAsDrawn(lines, rewardDiscountMinor);
  return lines.map((l) => (l.paidMinor === undefined ? null : asDrawn && isSold(l) ? drawnOf(l) : Number(l.paidMinor)));
}
