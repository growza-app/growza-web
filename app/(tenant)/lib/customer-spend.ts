import type { CustomerSort, SortDirection } from './api';

/*
 * Owner, 29 Dec 2026 — what a customer has spent is the sales. It is shown to whoever is sent the sales (`useSeesCost`, the API's
 * `viewerSeesCost`: the owner, a manager, a role the owner has opened Reports to, a receptionist with the Sales tab) and to nobody
 * else: no Total spent column, no "Spent the most" order, no amount on a phone's card, no total on the customer's card.
 *
 * Decided from the session and not from what the API sent, so the screen hides it from an older API that still sends it.
 */

/** The order this viewer may ask for. "Spent the most" is the spend, read off the order of the rows: without it, last seen first. */
export function orderForViewer(sort: CustomerSort, direction: SortDirection, seesSpend: boolean): { sort: CustomerSort; direction: SortDirection } {
  return sort === 'spent' && !seesSpend ? { sort: 'recent', direction: 'desc' } : { sort, direction };
}

/** A band of people who have drifted is a call list: biggest spender first for whoever sees the spend, last seen first for the rest. */
export function callListSort(seesSpend: boolean): CustomerSort {
  return seesSpend ? 'spent' : 'recent';
}

/** The amount as the list says it. A row that carries none is a dash, never "₹NaN". */
export function spentWords(minor: string | number | null | undefined, formatMoney: (minor: string) => string): string {
  return minor == null || minor === '' || Number.isNaN(Number(minor)) ? '—' : formatMoney(String(minor));
}

/**
 * Re-review, 29 Dec 2026 — Bookings opened on ONE customer (`?customerId=`, the card's "View bookings") says "₹X scheduled" and
 * "₹X collected" under its figures. Over one person's whole history those two sums are what that person has spent. They are
 * drawn for whoever sees the spend; anyone else reads the counts there, and the same while the search box has text: a name
 * typed over a year's list is one customer's list too. The day's or a range's list is not one customer's, and keeps its sums
 * for everyone who had them.
 */
export function historySumsShown(seesSpend: boolean, oneCustomer: boolean): boolean {
  return seesSpend || !oneCustomer;
}

/** The customer card's figures, without the ones made from the lifetime spend for a viewer not sent it. */
export function cardRowShown(label: string, seesSpend: boolean): boolean {
  return seesSpend || (label !== 'spent' && label !== 'avgSpend');
}
