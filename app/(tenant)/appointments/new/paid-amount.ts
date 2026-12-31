/**
 * QA, 29 Dec 2026 — what the paid screen, the WhatsApp bill and the queue's note say was paid.
 *
 * With GST added on top, a ₹1,000 helmet at 12% was collected as ₹1,120 and saved as ₹1,120, while the paid screen said
 * "₹1,000 received" and the customer's WhatsApp bill "Total paid: ₹1,000": the lines were added up again, and the lines are
 * before GST. The figure the desk collected (`dueMinor`) is the answer wherever it is not simply the lines: GST on top, points
 * spent, an offer or a coupon taken.
 */
export function paidOnBill(bill: {
  /** What crossed the counter: after offers and points, and with GST where it goes on top. */
  dueMinor: number;
  /** The bill's own total, before offers, points and GST on top. */
  totalMinor: number;
  /** What the server recorded for the services, and what the products on this bill were charged. */
  linesMinor: number;
  taxOnTop: boolean;
  pointsUsed: boolean;
  offersTaken: boolean;
  /** Kept unpaid in the queue. */
  pending: boolean;
  /** What the points on the till take off, and the GST in `dueMinor`: a pending order spends no points until it is paid. */
  pointsMinor?: number;
  taxMinor?: number;
}): number {
  if (bill.taxOnTop) return bill.pending ? dueWithoutPoints(bill.dueMinor, bill.taxMinor ?? 0, bill.pointsMinor ?? 0) : bill.dueMinor;
  if (bill.pending) return bill.totalMinor;
  return bill.pointsUsed || bill.offersTaken ? bill.dueMinor : bill.linesMinor;
}

/**
 * What the bill owes with no points spent, GST on top. The points came off every line in proportion, so the GST on the whole
 * bill is the same share of it, to within a paisa of the server's own rounding; this is the note on the till, never what is
 * saved. A bill the points paid in full carries no GST to scale: its price is the best the till has.
 */
export function dueWithoutPoints(dueMinor: number, taxMinor: number, pointsMinor: number): number {
  const net = dueMinor - taxMinor;
  if (pointsMinor <= 0) return dueMinor;
  const gross = net + pointsMinor;
  return net > 0 ? gross + Math.round((taxMinor * gross) / net) : gross;
}

/**
 * Review of GRW-801 (#2) — the Total the till shows is the money taken (after a coupon, an offer, points; with GST on top), but its keypad
 * changes the bill BEFORE those: what comes off is worked out again on the figure typed. So the keypad says plainly which figure it
 * takes whenever the two differ, and the cashier never types ₹250 meaning ₹250 paid when it is the bill before a ₹50 coupon.
 */
export type TotalKeypadTitle = 'keypadTitle' | 'keypadTitleNoGst' | 'keypadTitleBeforeOff' | 'keypadTitleBeforeOffNoGst';
export function totalKeypadTitle(bill: { offMinor: number; gstOnTop: boolean }): TotalKeypadTitle {
  if (bill.offMinor > 0) return bill.gstOnTop ? 'keypadTitleBeforeOffNoGst' : 'keypadTitleBeforeOff';
  return bill.gstOnTop ? 'keypadTitleNoGst' : 'keypadTitle';
}
