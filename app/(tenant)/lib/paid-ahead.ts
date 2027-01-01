/**
 * Jira GRW-806 (review F2, F5) — the words a booking's screens say about money a till took with no internet.
 *
 * F2: a leg of a visit moved to a later day while its money was taken offline is paid for ahead. Its bill takes ₹0 for it, and the bill,
 * the diary and the booking sheet say "Paid on 1 Jan: ₹1,200". F5: a booking cancelled or marked a no-show on another device, then reopened
 * by that payment, says what it was: "Reopened by a payment taken offline. Was marked no-show by Riya at 1:10 pm."
 */

/** "1 Jan" / "1 जन॰": the day it was paid, in the branch's zone when known. */
export function paidAheadDay(at: string, locale: string, timezone?: string): string {
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', ...(timezone ? { timeZone: timezone } : {}) }).format(new Date(at));
}

/** "1:10 pm", with its day when that was not the booking's ("31 Dec, 1:10 pm"). */
export function reopenedAt(at: string, locale: string, timezone: string, bookedAt?: string): string {
  const tag = locale === 'hi' ? 'hi-IN' : 'en-IN';
  const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(iso));
  const sameDay = !bookedAt || day(at) === day(bookedAt);
  return new Intl.DateTimeFormat(tag, { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true, ...(sameDay ? {} : { day: 'numeric', month: 'short' }) }).format(new Date(at));
}

/** The leg of a visit that was paid for ahead, if any: its amount and when. */
export function prepaidOf(legs: ReadonlyArray<{ prepaidMinor?: string | null; prepaidAt?: string | null }>): { minor: number; at: string } | null {
  const paid = legs.filter((l) => l.prepaidAt);
  if (paid.length === 0) return null;
  return { minor: paid.reduce((n, l) => n + (Number(l.prepaidMinor) || 0), 0), at: paid[0]!.prepaidAt! };
}
