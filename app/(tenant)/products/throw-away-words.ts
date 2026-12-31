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

/**
 * Jira GRW-787 fix pass — what the one-batch confirm names while "How many" is typed: the typed count (all of it while blank or not yet
 * a valid number) and its loss at cost, `costMinor` being the whole batch's. Typing 2 of 10 says 2 and a fifth of the cost, never 10.
 */
export function confirmShows(qtyText: string, batchQty: number, costMinor?: number | null): { n: number; costMinor: number | null } {
  const typed = parseThrowQty(qtyText, batchQty);
  const n = typed === 'bad' ? batchQty : typed;
  if (typeof costMinor !== 'number' || batchQty <= 0) return { n, costMinor: null };
  return { n, costMinor: Math.round((costMinor * n) / batchQty) };
}

/** How many of what the screen showed were gone (sold, or thrown away on another phone) by the time the throw-away ran. Never below zero. */
export function soldMeanwhile(shown: number, thrown: number): number {
  return Math.max(0, shown - thrown);
}

/** Whether a role may see "Throw away" at all (BR-01: the owner or a manager; the API asks again). Null role = the owner's own login. */
export function mayThrowAway(role: string | null | undefined, pages?: object | null): boolean {
  return builtInBoss(role, pages);
}

/**
 * QA round 3 (#1) — an owner/manager-only expiry or buying control is the BUILT-IN owner's or manager's: a member holding a custom role
 * (`pages` is sent only for one) is refused by the API even when the role works like Manager, so it is not offered. Called without
 * `pages`, the fixed role alone decides (the older rule some callers still mean).
 */
export function builtInBoss(role: string | null | undefined, pages?: object | null): boolean {
  if (pages) return false;
  return role === null || role === undefined || role === 'owner' || role === 'manager';
}

/**
 * Jira GRW-782 fix pass — whether a role may CHANGE a product's dates: the switch, Split by date and its own warning window. The API's
 * `mayChangeMenu`: the owner, a manager, or a member whose role holds Stock at Change. Anyone else is shown the dates and nothing to flip
 * (a desk at the till opening a product sheet was offered the switch and got the API's English refusal).
 */
export function mayChangeShelf(role: string | null | undefined, pages?: { services?: string } | null): boolean {
  return mayThrowAway(role) || pages?.services === 'manage';
}

/**
 * Jira GRW-774 fix pass 2 (QA hunt #1) — switching a product's dates OFF forgets them (and what was expired or held with them): the
 * owner's or a manager's alone, as the API says. A Stock-at-Change role may switch dates ON, and is shown the state when they are on.
 */
export function mayTurnExpiryOff(role: string | null | undefined, pages?: object | null): boolean {
  return builtInBoss(role, pages);
}

/** The delivery page that opens Send back on one line, its reason Expired (GRW-781). */
export function sendBackHref(deliveryId: string, lineId: string): string {
  return `/stock/deliveries/${encodeURIComponent(deliveryId)}?sendBack=${encodeURIComponent(lineId)}`;
}

/**
 * Fix pass (GRW-787) — the product sheet's history line for a stock move: a throw-away of an expired batch is a `damaged` row with
 * reason 'expired', and reads "Expired — thrown away", never "Damaged"; a held batch thrown away as recalled reads "Recalled — thrown
 * away". Any other row reads its kind.
 */
export function ledgerKindKey<K extends string>(m: { kind: K; reason?: string | null }): K | 'thrownExpired' | 'thrownRecalled' | 'soldCounted' {
  if (m.kind === 'damaged' && m.reason === 'expired') return 'thrownExpired';
  if (m.kind === 'damaged' && m.reason === 'recalled') return 'thrownRecalled';
  // Jira GRW-804 (BR-2) — an offline bill that came after a count which already saw the piece gone: it took nothing again.
  if (m.kind === 'sold' && m.reason === 'offline_counted') return 'soldCounted';
  return m.kind;
}
