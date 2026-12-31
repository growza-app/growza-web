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
 * Review of GRW-801 (#2, money) — the figure typed on the Total is what the customer pays. The Total shows the money taken (after the
 * offers, the coupon and the points, with GST on top), so its keypad takes that figure, and the till works it back to the bill's own total
 * (before them), which is what it sends: the server takes the offers and points off and puts GST on again with the same arithmetic
 * (`workOutBill`) and arrives at the figure typed.
 *
 * `dueAt` is the money taken at a bill total, rising as it rises. The answer is the lowest total that takes `wantMinor`. GST on top is
 * rounded per line, and a paisa can step over the figure (5% on top: ₹238.09 takes ₹249.99, ₹238.10 takes ₹250.01): then the nearer
 * of the two, and of two as near the one that takes less.
 */
export function totalForDue(wantMinor: number, dueAt: (totalMinor: number) => number, ceilingMinor: number): number {
  const want = Math.max(0, Math.round(wantMinor));
  let lo = 0;
  let hi = Math.max(1, Math.round(ceilingMinor));
  while (dueAt(hi) < want && hi < 1e11) hi *= 2;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (dueAt(mid) >= want) hi = mid;
    else lo = mid + 1;
  }
  const at = dueAt(lo);
  if (at === want || lo === 0) return lo;
  return want - dueAt(lo - 1) <= at - want ? lo - 1 : lo;
}
