/**
 * Jira GRW-787 — the plain rules behind "Throw away", kept apart from the components so a test can read them.
 *
 * A throw-away takes what the batch holds WHEN IT IS CONFIRMED (the server's lock decides), so the screen compares what it showed with
 * what the API says it took: a till "Sell anyway" that landed while the confirm was open is said in words ("1 was sold just now", AC-03),
 * never hidden.
 */

/** "How many" on the one-batch confirm: a whole number from 1 to what the row showed. Blank = all of it. */
export function parseThrowQty(text: string, shown: number): number | 'bad' {
  const v = text.trim();
  if (v === '') return shown;
  if (!/^\d+$/.test(v)) return 'bad';
  const n = Number(v);
  return n >= 1 && n <= shown ? n : 'bad';
}

/** How many of what the screen showed were gone (sold) by the time the throw-away ran. Never below zero. */
export function soldMeanwhile(shown: number, thrown: number): number {
  return Math.max(0, shown - thrown);
}

/** Whether a role may see "Throw away" at all (BR-01: the owner or a manager; the API asks again). Null role = the owner's own login. */
export function mayThrowAway(role: string | null | undefined): boolean {
  return role === null || role === undefined || role === 'owner' || role === 'manager';
}

/** The delivery page that opens Send back on one line, its reason Expired (GRW-781). */
export function sendBackHref(deliveryId: string, lineId: string): string {
  return `/stock/deliveries/${encodeURIComponent(deliveryId)}?sendBack=${encodeURIComponent(lineId)}`;
}
