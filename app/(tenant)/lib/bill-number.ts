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
  try {
    const existing = await api.documentPreview(visitKey);
    if (existing.issued?.number) return existing.issued.number;
    // Only a shop issues one here — stock counted, no bookings (owner, 2026-12-01: "no regression on the restaurant").
    // A bill with a document makes every return ask the desk to acknowledge it, and takes the next number in the
    // series: a kitchen and a salon keep both as they were, and show a number only for a bill they printed.
    if (!opts.issue) return null;
    const doc = await api.issueDocument(visitKey);
    return doc.number || null;
  } catch {
    return null;
  }
}

/**
 * Review 2026-12-03 — the Paid screen waits for the number (the sheet stays on "Saving", so nothing can be paid twice),
 * but never long: on a slow line the desk saw no confirmation for several seconds after the money was recorded. After
 * `ms` the bill goes without a number, as it did before 2026-12-02 (`tokenOnBill` then keeps the token). An issue still
 * in flight finishes on the server, so the number is there for the printed bill and for a return.
 */
export async function billNumberWithin(visitKey: string, opts: { issue: boolean }, ms = 4000): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([billNumberOf(visitKey, opts), late]);
  } finally {
    clearTimeout(timer);
  }
}
