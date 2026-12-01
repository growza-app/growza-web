import { api } from './api';

/**
 * Owner, 2026-12-01 — "one sale, one number everywhere". The WhatsApp bill carries the bill's own number: the customer
 * document's (Jira GRW-582), the one Print bill shows. Asking issues it once; asking again hands back the same one.
 *
 * Null when there is none to give — a business whose bill details are not filled in, a bill with nobody on it, the
 * network — and the bill is then sent without a number, as it always was. It never stops the bill being sent.
 *
 * Asked BEFORE the till prints its own bill: both issue the same document, and the second must find the first's
 * number rather than race it to the counter.
 */
export async function billNumberOf(visitKey: string): Promise<string | null> {
  try {
    const doc = await api.issueDocument(visitKey);
    return doc.number || null;
  } catch {
    return null;
  }
}
