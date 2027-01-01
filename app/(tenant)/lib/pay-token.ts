/**
 * Owner, 2026-10-07 — where paying a waiting token goes: the Record payment page, with the token and its branch in
 * the address so the page can find it in that branch's queue. One helper, so the board and Bookings cannot drift.
 */
export function payTokenHref(token: { id: string; locationId?: string | null }, from?: 'bookings'): string {
  const q = new URLSearchParams({ purpose: 'payment', token: token.id });
  if (token.locationId) q.set('location', token.locationId);
  // Where Close goes: Bookings when it was opened there, else Home (where the token board is). Named, not
  // `history.back()`, which can leave the app from a tab opened on a link.
  if (from) q.set('from', from);
  return `/appointments/new?${q.toString()}`;
}

/**
 * Owner, 2026-10-10 — where settling a BOOKING goes: the same Record payment page, with the visit in the
 * address instead of a token.
 *
 * `on` is the visit's own day, and it is here because there is no read for one appointment by id — the day's
 * list is, and the visit's other legs come back with it. Without it a booking for next Tuesday could not be
 * found at all. The day is the SALON's, not the browser's: a 11:40pm visit is still today in Bengaluru when
 * the laptop has rolled over.
 *
 * One helper for all three doors into it — the walk-in's done screen, Mark as done, and the token board's
 * with-a-stylist column — so they cannot drift the way the tills they replaced had.
 */
export function payVisitHref(
  visit: { appointmentId: string; startAt: string },
  timezone: string,
  from?: 'bookings',
): string {
  const q = new URLSearchParams({
    purpose: 'payment',
    visit: visit.appointmentId,
    on: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(visit.startAt)),
  });
  if (from) q.set('from', from);
  return `/appointments/new?${q.toString()}`;
}

/**
 * Owner, 2026-10-10 — "Fix a mistake" on the done screen: the visit that was just settled, OPEN.
 *
 * It was a bare link to `/appointments`, which on a busy day is twenty-five rows and a hunt for the one the
 * desk has this second got wrong. `?open=` opens a booking by id — Search already uses it, and it looks
 * through the whole day before any filter, so the status segment cannot hide the row.
 *
 * `date`/`to` ride along because the list shows today: a visit settled just after midnight, or a booking
 * paid ahead of its day, is not in today's list and the sheet would never find it.
 */
export function fixVisitHref(appointmentId: string, day?: string | null): string {
  const q = new URLSearchParams({ open: appointmentId });
  if (day) {
    q.set('date', day);
    q.set('to', day);
  }
  return `/appointments?${q.toString()}`;
}

/**
 * What the till's bill is FOR, read from the address, never from what the server found there.
 *
 * Paying calls `router.refresh()` and the token (or booking) just settled is no longer open, so the page's resolved
 * `token` / `visit` come back undefined. A key built from them changed on that refresh and remounted the till over its
 * own Paid screen (2026-10-16). The address does not change on a refresh. Moving to another bill does change it, and
 * that remount is wanted: one bill's lines must never ride into another's.
 */
export function billKeyOf(params: { get(name: string): string | null }): string {
  return params.get('token') ?? params.get('visit') ?? 'walk-in';
}

/**
 * Where Next customer goes: the till with no bill named. Keeps what is about the SCREEN, not the bill — Bookings as the
 * place Close returns to, and the one-page form where it was asked for — so the second customer is rung up where the
 * first was.
 */
export function nextCustomerHref(keep: { from?: 'bookings'; full?: boolean } = {}): string {
  const q = new URLSearchParams({ purpose: 'payment' });
  if (keep.full) q.set('full', '1');
  if (keep.from) q.set('from', keep.from);
  return `/appointments/new?${q.toString()}`;
}

/**
 * GRW-805 round 10 — Next customer after the one-page form's bill: the same screen (`tab=products` stays), without the hand-over
 * (`carry=1`) and the form's branch (`location=`), so the next guest is billed at the header's branch. Only for an address with no token.
 */
export function carryLeftHref(search: string): string {
  const q = new URLSearchParams(search);
  q.delete('carry');
  q.delete('location');
  return `/appointments/new?${q.toString()}`;
}


/**
 * QA Q2 (Jira GRW-806, FR-4, BR-1) — the booking an address pays (`visit`, its day `on`, and where Close returns), as a query tail for the
 * Simple ⇄ Full switch: switched, the bill is still that booking's, never a blank walk-in that would take its money beside it. '' for none.
 */
export function visitQuery(params: { get(name: string): string | null } | null): string {
  const visit = params?.get('visit');
  if (!visit) return '';
  const q = new URLSearchParams({ visit });
  const on = params?.get('on');
  if (on) q.set('on', on);
  if (params?.get('from') === 'bookings') q.set('from', 'bookings');
  return `&${q.toString()}`;
}
