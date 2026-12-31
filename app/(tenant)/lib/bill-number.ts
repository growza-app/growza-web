import { api } from './api';

/**
 * Owner, 2026-12-02 — a shop's bill goes by its bill number, never a token. A token is the number a kitchen or a
 * salon's queue calls a customer by; nobody at a shop counter waits to be called, and a return or an exchange is asked
 * for by the bill. So a shop (stock counted, no bookings) leaves the token off its WhatsApp bill, its picture and its
 * printed bill. A restaurant and a salon keep it exactly as it was: there the token is what the counter shouts.
 */
export function billGoesByNumber(areas: { stock: boolean; bookings: boolean }): boolean {
  return areas.stock && !areas.bookings;
}

/**
 * The token a bill carries: none on a shop's bill that has its own number; otherwise the token as it always was. With
 * no number to give (bill details not filled in, the network) a shop's bill keeps its token — a bill always has one.
 */
export function tokenOnBill<T>(byNumber: boolean, billNo: string | null | undefined, tokenNo: T): T | null {
  return byNumber && billNo ? null : tokenNo;
}

/**
 * Owner, 2026-12-01 — "one sale, one number everywhere". The WhatsApp bill carries the bill's own number: the customer
 * document's (Jira GRW-582), the one Print bill shows.
 *
 * READ FIRST, issue only when there is none. Issuing is not a neutral read: the issue route treats a call without an
 * offer as "print it again without one", so a table bill printed with a coupon before payment was set aside and
 * printed again under a new number — a cancelled number in the series for every such bill (restaurant suite, spec 32,
 * 2026-12-01). The bill already printed is the paid bill; its number is the one to send.
 *
 * Null when there is none to give — a business whose bill details are not filled in, a bill with nobody on it, the
 * network — and the bill is then sent without a number, as it always was. It never stops the bill being sent.
 *
 * Asked BEFORE the till prints its own bill: both may issue the same document, and the second must find the first's
 * number rather than race it to the counter.
 */
export async function billNumberOf(visitKey: string, opts: { issue: boolean }): Promise<string | null> {
  return (await billFactsOf(visitKey, opts)).number;
}

/** Jira GRW-801 (AC-2) — the GST a bill's prices hold: ₹1,180 at 18% is ₹1,000 before GST and ₹180 of it. */
export interface TaxInside {
  taxableMinor: number;
  taxMinor: number;
}
/** From what the bill's document would say: only where GST is collected, in the prices, and there is some. */
export function taxInsideOf(preview: Awaited<ReturnType<typeof api.documentPreview>>): TaxInside | null {
  if (!preview.showsTax || !preview.pricesIncludeTax || !preview.totals) return null;
  const { taxableMinor, cgstMinor, sgstMinor, igstMinor } = preview.totals;
  const taxMinor = cgstMinor + sgstMinor + igstMinor;
  return taxMinor > 0 ? { taxableMinor, taxMinor } : null;
}
/**
 * The till's own figures for a bill kept with no internet: each line's GST as it worked it out, inside the prices. Review of GRW-801 (#1) —
 * only for a GST-registered business, as online: an unregistered or composition shop's bill says no tax, whatever rates its products carry.
 */
export function taxInsideOfLines(lines: ReadonlyArray<{ taxableMinor: number; taxMinor: number }> | undefined, registered: boolean): TaxInside | null {
  if (!registered) return null;
  const taxMinor = (lines ?? []).reduce((n, l) => n + l.taxMinor, 0);
  return taxMinor > 0 ? { taxableMinor: lines!.reduce((n, l) => n + l.taxableMinor, 0), taxMinor } : null;
}

/**
 * What the bill's own document says. Review of GRW-801 (#2) — `known`: the server answered about its GST; false when it did not (an error, or
 * too late), so a caller can keep the GST rows it has rather than print none.
 */
export interface BillFacts {
  number: string | null;
  taxInside: TaxInside | null;
  known: boolean;
}
/** `billNumberOf`, and the GST the bill's prices hold, from the one question. Neither is ever a reason not to send the bill. */
export async function billFactsOf(visitKey: string, opts: { issue: boolean }): Promise<BillFacts> {
  let taxInside: TaxInside | null = null;
  let known = false;
  try {
    const existing = await api.documentPreview(visitKey);
    taxInside = taxInsideOf(existing);
    known = true;
    if (existing.issued?.number) return { number: existing.issued.number, taxInside, known };
    // Only a shop issues one here — stock counted, no bookings (owner, 2026-12-01: "no regression on the restaurant").
    // A bill with a document makes every return ask the desk to acknowledge it, and takes the next number in the
    // series: a kitchen and a salon keep both as they were, and show a number only for a bill they printed.
    if (!opts.issue) return { number: null, taxInside, known };
    const doc = await api.issueDocument(visitKey);
    return { number: doc.number || null, taxInside, known };
  } catch {
    return { number: null, taxInside, known };
  }
}

/**
 * Review 2026-12-03 — the Paid screen waits for the number (the sheet stays on "Saving", so nothing can be paid twice),
 * but never long: on a slow line the desk saw no confirmation for several seconds after the money was recorded. After
 * `ms` the bill goes without a number, as it did before 2026-12-02 (`tokenOnBill` then keeps the token). An issue still
 * in flight finishes on the server, so the number is there for the printed bill and for a return.
 */
export async function billNumberWithin(visitKey: string, opts: { issue: boolean }, ms = 4000): Promise<string | null> {
  return (await billFactsWithin(visitKey, opts, ms)).number;
}
/** `billFactsOf`, waited for no longer than `ms`: after it, the bill goes with neither. */
export async function billFactsWithin(visitKey: string, opts: { issue: boolean }, ms = 4000): Promise<BillFacts> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<BillFacts>((resolve) => {
    timer = setTimeout(() => resolve({ number: null, taxInside: null, known: false }), ms);
  });
  try {
    return await Promise.race([billFactsOf(visitKey, opts), late]);
  } finally {
    clearTimeout(timer);
  }
}
