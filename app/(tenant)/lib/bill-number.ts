import { api } from './api';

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
