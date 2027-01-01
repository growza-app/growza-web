import { prepaidOf } from './paid-ahead';
import type { Appointment, VisitPaymentLine, VisitProductLine } from './api';
import { splitByList } from './checkout-lines';
import { billOff } from './order-discount';
import { isNumberAlone, nameOrNumber } from './name-or-number';

/** The `status` message group's keys — the label is looked up where the chip is shown. */
export type StatusKey = 'done' | 'didNotCome' | 'cancelled' | 'moved' | 'reminded' | 'walkIn' | 'confirmed';

/** Shared with the dashboard's "today" list so a booking's status reads identically everywhere it appears. */
export function statusChip(appt: Pick<Appointment, 'status'> & Partial<Pick<Appointment, 'reminderSent' | 'createdVia' | 'movedTo' | 'bookedAhead'>>) {
  if (appt.status === 'completed') return { cls: 'chip-completed', key: 'done' as StatusKey };
  if (appt.status === 'no_show') return { cls: 'chip-no_show', key: 'didNotCome' as StatusKey };
  // Owner-app audit, 2026-10-10 — a move retires the old slot as cancelled; it was moved, not called off.
  if (appt.status === 'cancelled' && appt.movedTo) return { cls: 'chip-moved', key: 'moved' as StatusKey };
  if (appt.status === 'cancelled') return { cls: 'chip-cancelled', key: 'cancelled' as StatusKey };
  // A confirmed booking whose reminder already went out shows that instead —
  // a derived display state, never a DB status (07-product-surfaces.md §1.2).
  if (appt.reminderSent) return { cls: 'chip-reminder', key: 'reminded' as StatusKey };
  /*
   * QA 2026-11-14 — "Walk-in" only for a visit recorded as it happened. A booking the desk made for later
   * (New booking → Pick a time; `bookedAhead`, the rule `markArrived` applies) is also `createdVia: dashboard`,
   * and every one of them read "Walk-in" on the Bookings list. An older API sends no `bookedAhead`: as before.
   */
  if (appt.createdVia === 'dashboard' && appt.bookedAhead !== true) return { cls: 'chip-new', key: 'walkIn' as StatusKey };
  return { cls: 'chip-confirmed', key: 'confirmed' as StatusKey };
}

export function initials(name: string | null): string {
  // Owner, 2026-12-29 — a customer shown by their number: "#", as the till's own bar shows them, not two of its digits.
  if (isNumberAlone(name)) return '#';
  /*
   * Letters and digits only, in any script. "Simran (test)" read "S(" — the
   * bracket was the first character of the second word. `\p{L}` keeps a
   * Devanagari or Tamil name's first letter, which `[A-Za-z]` would drop.
   */
  const words = (name ?? '')
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0]!.toUpperCase())
    .join('');
}

/**
 * A compact service line for a booking: up to three services listed in full,
 * then "+ N more" — so a 6-service combo reads "Haircut + Facial + De-Tan + 3
 * more" instead of a runaway line. The checkout lists every service in full.
 */
export function summarizeServices(names: string[], lang: string = 'en'): string {
  if (names.length <= 3) return names.join(' + ');
  // Jira GRW-478 (U-3) — in the page's language: "more" stayed English on a Hindi screen.
  return `${names.slice(0, 3).join(' + ')} + ${names.length - 3} ${lang === 'hi' ? 'और' : 'more'}`;
}

/** "30 min", "1h", "1h 30m" — a booking's total time in plain words. */
export function formatDuration(totalMin: number, lang: string = 'en'): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  // Jira GRW-478 (U-3) — "1h 30m" stayed English on a Hindi screen.
  if (lang === 'hi') {
    if (h === 0) return `${m} मिनट`;
    if (m === 0) return `${h} घंटे`;
    return `${h} घं ${m} मि`;
  }
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** Tomorrow's date in the tenant's own timezone, not the device's — matches how every other date in this dashboard is computed. Shared by the mobile FAB menu and the desktop quick-actions panel, which offer the same "book for later" shortcut. */
export function tomorrowInTimezone(timezone: string): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(tomorrow);
}

/** "in 25m", "in 2h 15m", "5m ago" — how far a booking's start time is from now. */
export function relativeCountdown(startISO: string, now: Date, lang: string = 'en'): string {
  const diffMin = Math.round((new Date(startISO).getTime() - now.getTime()) / 60000);
  const span = (min: number) => formatDuration(Math.min(min, 24 * 60), lang);
  if (lang === 'hi') {
    if (diffMin <= 0) return diffMin === 0 ? 'अभी' : `${span(-diffMin)} पहले`;
    return `${span(diffMin)} में`;
  }
  if (diffMin <= 0) return diffMin === 0 ? 'now' : `${span(-diffMin)} ago`;
  return `in ${span(diffMin)}`;
}

/**
 * One booking the owner actually made — collapsing the per-service legs of a
 * combo/multi-service booking (same `bookingGroupId`) into a single item.
 * A plain single-service booking is a group of one.
 */
export interface BookingGroup {
  /** Stable key: the shared group id, or the lone appointment's id. */
  key: string;
  /** Legs, earliest first. */
  appointments: Appointment[];
  startAt: string;
  endAt: string;
  /** Total booked time = the sum of every leg's duration (e.g. 30 + 45 + 15 = 90). */
  totalMin: number;
  /**
   * GRW-166 — OPTIONAL, and the distinction matters when rendering.
   *
   * ABSENT means the salon withholds the client's identity from staff.
   * `customerName: null` means a client with no name on file. The card shows
   * nothing for the first and "Unknown" for the second, so collapsing them
   * into one nullable field would put a placeholder where the answer is
   * "you may not see this".
   */
  customerName?: string | null;
  customerPhone?: string | null;
  /** The number to show where there is no name (`Appointment.customerNumber`). */
  customerNumber?: string;
  /** There is a customer, whose number this login is not sent (`Appointment.guestOnFile`). */
  guestOnFile?: boolean;
  /** Every service in the booking, in order — e.g. ["Haircut", "Facial", "De-Tan"]. */
  serviceNames: string[];
  /** Distinct providers across the legs (a combo may split staff). */
  providerNames: string[];
  status: Appointment['status'];
  createdVia: Appointment['createdVia'];
  /** QA 2026-11-14 — booked for later rather than recorded as a walk-in; the legs are booked together. */
  bookedAhead?: boolean;
  reminderSent: boolean;
  priceMinor: number;
  /** True when the booking has more than one service (grouped display). */
  isCombo: boolean;
  /** The offer/combo package's name, if the customer booked one — null for plain (multi-)service bookings. This is what marks a booking as a real "combo". */
  offerTitle: string | null;
  /** Where a moved visit is now: set only when every leg was retired by a move (owner-app audit, 2026-10-10). */
  movedTo: string | null;
  /** QA 2026-11-06 — another booking this client has at the same time, from whichever leg overlaps it. */
  alsoBooked: { startAt: string; staffName: string | null } | null;
  /** Jira GRW-805 (round 4, Q3) — a leg of it went on a stylist's chair at a time they already had someone. */
  overlaps?: boolean;
  /** Jira GRW-806 (review F2) — a leg paid for ahead on an earlier visit: how much, and when. Not charged again. */
  prepaid?: { minor: number; at: string };
  /** Jira GRW-581 — products sold on this visit (`visit_product`). */
  products?: VisitProductLine[];
  /** Jira GRW-581 — split payment lines (`visit_payment`). */
  payments?: VisitPaymentLine[];
  /** How each product return was paid out (`product_return`). */
  refunds?: VisitPaymentLine[];
}

/**
 * A combo's legs can end up with genuinely different outcomes — e.g. the
 * owner cancels just one service in a 4-service combo while the rest go
 * on to no-show. Priority order, most-needs-attention first:
 *   confirmed > no_show > cancelled > completed
 * "completed" is only returned when every leg actually completed — it must
 * be checked LAST, not used as a catch-all default, or a combo where
 * nothing actually finished (e.g. 3 no-shows + 1 cancellation, no completed
 * legs at all) reads as "Finished" when nothing was.
 */
function groupStatus(legs: Appointment[]): Appointment['status'] {
  const statuses = new Set(legs.map((a) => a.status));
  if (statuses.has('confirmed')) return 'confirmed';
  // Jira GRW-314 — a visit with a completed service IS a completed visit, whatever else was taken off it
  // (the analytics reads it the same way). A combo or a service cancelled at the till leaves a cancelled
  // leg beside the ones that were done, and this called the whole booking cancelled.
  if (statuses.has('completed')) return 'completed';
  if (statuses.has('no_show')) return 'no_show';
  if (statuses.has('cancelled')) return 'cancelled';
  return 'completed';
}

export function groupBookings(appointments: Appointment[]): BookingGroup[] {
  const byGroup = new Map<string, Appointment[]>();
  for (const a of appointments) {
    const key = a.bookingGroupId ?? `single:${a.id}`;
    const list = byGroup.get(key);
    if (list) list.push(a);
    else byGroup.set(key, [a]);
  }

  const groups = [...byGroup.entries()].map(([key, legs]) => {
    const sorted = [...legs].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const totalMin = Math.round(
      sorted.reduce((sum, a) => sum + (new Date(a.endAt).getTime() - new Date(a.startAt).getTime()) / 60000, 0),
    );
    const products = sorted.find((a) => a.products && a.products.length > 0)?.products ?? first.products;
    const payments = sorted.find((a) => a.payments && a.payments.length > 0)?.payments ?? first.payments;
    const refunds = sorted.find((a) => a.refunds && a.refunds.length > 0)?.refunds ?? first.refunds;
    return {
      key,
      appointments: sorted,
      startAt: first.startAt,
      endAt: last.endAt,
      totalMin,
      // Spread conditionally so an absent field STAYS absent through grouping —
      // writing `customerName: first.customerName` would create the key with
      // `undefined`, and `'customerName' in group` would then be true for a
      // client the viewer is not allowed to see.
      ...('customerName' in first ? { customerName: first.customerName } : {}),
      ...('customerPhone' in first ? { customerPhone: first.customerPhone } : {}),
      ...(first.customerNumber ? { customerNumber: first.customerNumber } : {}),
      ...(first.guestOnFile ? { guestOnFile: true } : {}),
      serviceNames: sorted.map((a) => a.serviceName),
      providerNames: [...new Set(sorted.map((a) => a.providerName).filter((n): n is string => !!n))],
      status: groupStatus(sorted),
      createdVia: first.createdVia,
      ...(first.bookedAhead !== undefined ? { bookedAhead: first.bookedAhead } : {}),
      reminderSent: sorted.some((a) => a.reminderSent),
      priceMinor: sorted.reduce((sum, a) => sum + Number(a.priceMinor ?? 0), 0),
      isCombo: sorted.length > 1,
      offerTitle: sorted.find((a) => a.offerTitle)?.offerTitle ?? null,
      // The legs move together, so the first leg's new start is the visit's.
      movedTo: sorted.every((a) => a.status === 'cancelled' && a.movedTo) ? first.movedTo! : null,
      alsoBooked: sorted.find((a) => a.clientAlsoBooked)?.clientAlsoBooked ?? null,
      ...(sorted.some((a) => a.overlapsAnother) ? { overlaps: true } : {}),
      ...(prepaidOf(sorted) ? { prepaid: prepaidOf(sorted)! } : {}),
      ...(products !== undefined ? { products } : {}),
      ...(payments !== undefined ? { payments } : {}),
      ...(refunds !== undefined ? { refunds } : {}),
    };
  });

  return groups.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
}

/**
 * Jira GRW-166 — what to show where a client's name would go.
 *
 * Three cases, and they are genuinely different:
 *
 *   withheld  the salon does not let staff see who the client is → show
 *             nothing, because a placeholder reads as a fault in the product
 *   no name   the number, where this person may see it (owner, 2026-12-29); with neither, `noName` — the screen's
 *             own translated "No name", which is true
 *   named     the name
 *
 * Absence of the KEY is what separates the first from the second, so this
 * takes the whole booking rather than `booking.customerName`.
 */
export function clientNameLabel(booking: { customerName?: string | null; customerNumber?: string }, noName: string): string | null {
  if (!('customerName' in booking)) return null;
  return nameOrNumber(booking.customerName, booking.customerNumber, noName);
}


/**
 * Jira GRW-314 — what a booking came to, and what its combo took off.
 *
 * Services cancelled at the till are not part of the bill. And a combo's discount is only still to be
 * taken off for services nobody has been paid for: once a service is paid, its amount already IS its share
 * of the combo price, so taking the discount off again counted it twice (a finished combo read ₹1,860 when
 * ₹2,380 was paid, and one read −₹140). A booking that is wholly cancelled still shows what it was.
 */
export function bookingBill(legs: Appointment[]): { totalMinor: number; savingsMinor: number } {
  const live = legs.filter((a) => a.status !== 'cancelled');
  const counted = live.length > 0 ? live : legs;
  const listOf = (a: Appointment) => Number(a.priceMinor ?? 0);
  const isCombo = (a: Appointment) => Boolean(a.offerTitle && a.comboPriceMinor);
  /*
   * Paid services count at what was paid; an unpaid one outside a combo at its own price. An unpaid service
   * INSIDE a combo takes its share of the combo's price: the price is apportioned over the combo's services
   * by list price (the rule the till and the reports use), and the unpaid ones carry their part of it. So a
   * combo with one service paid and one still to pay comes to what was paid plus the rest of the price, not
   * the unpaid service at its full list price. Each combo is worked out on its own.
   */
  const combos = new Map<string, { price: number; all: number; unpaid: number }>();
  let totalMinor = 0;
  for (const a of counted) {
    if (isCombo(a)) {
      const key = `${a.offerTitle}:${a.comboPriceMinor}`;
      const g = combos.get(key) ?? { price: Number(a.comboPriceMinor), all: 0, unpaid: 0 };
      g.all += listOf(a);
      if (a.paidAmountMinor == null) g.unpaid += listOf(a);
      combos.set(key, g);
    }
    if (a.paidAmountMinor != null) totalMinor += Number(a.paidAmountMinor);
    else if (!isCombo(a)) totalMinor += listOf(a);
  }
  let savingsMinor = 0;
  for (const g of combos.values()) {
    const share = g.all > 0 ? Math.round((g.price * g.unpaid) / g.all) : 0;
    totalMinor += share;
    savingsMinor += Math.max(0, g.unpaid - share);
  }
  return { totalMinor, savingsMinor };
}

/** The packages on a visit's bill, each once, in the order they were done. */
export function packagesOf(legs: readonly Appointment[]): string[] {
  const live = legs.filter((a) => a.status !== 'cancelled');
  return [...new Set((live.length > 0 ? live : legs).flatMap((a) => (a.offerTitle ? [a.offerTitle] : [])))];
}

/**
 * QA, 2026-12-29 — a paid visit's bill as the till rang it up: each line before the bill's discount, the discount and the points, so the
 * receipt screen adds up and says the discount as the receipt does. It said ₹810 + ₹360 = ₹1,170 and nothing of the 10% off ₹1,300.
 *
 * A service does not keep what it was rung up at (a product does, `drawnMinor`), and a typed price is not a discount. So a discount is
 * said only where the bill proves one: the till shares it over every line by price, so at least two different things on the bill are off
 * by the same share, to the paisa. Null for every other bill, which reads as it did: a line on its own, prices typed one by one, a bill
 * with nothing off or added, an amount this viewer is not shown. A total typed up is proved, and said, the same way (`addedMinor`).
 *
 * A bill of products alone says all of it itself (it read ₹720 + ₹270 = ₹990 for ₹1,100 less 10%): nothing has to be proved, and the
 * offers it took are named. One whose products do not say what they were drawn at reads as it did.
 */
export function billAsRungUp(
  legs: readonly Appointment[],
  products: readonly VisitProductLine[],
): { legMinor: Map<string, number>; productMinor: number[]; discountMinor: number; pointsMinor: number; addedMinor: number; offers: NonNullable<Appointment['offers']> } | null {
  const live = legs.filter((a) => a.status !== 'cancelled' && Boolean(a.serviceId || a.serviceName));
  if (live.some((a) => a.priceMinor == null || a.paidAmountMinor == null) || products.some((p) => p.kind === 'tax')) return null;
  const alone = live.length === 0;
  if (alone && (products.length === 0 || products.some((p) => p.drawnMinor == null || p.paidMinor == null))) return null;

  // A package's services are at their shares of its price, by their own prices. The same package twice is one price per copy.
  const legMinor = new Map(live.map((a) => [a.id, Number(a.priceMinor)]));
  const packageOf = (a: Appointment) => (a.offerTitle && a.comboPriceMinor ? `${a.offerTitle}:${a.comboPriceMinor}` : null);
  for (const key of new Set(live.map(packageOf))) {
    if (key === null) continue;
    const own = live.filter((a) => packageOf(a) === key);
    const copies = Math.max(...own.map((a) => own.filter((b) => b.serviceId === a.serviceId).length));
    const shares = splitByList(Number(own[0]!.comboPriceMinor) * copies, own.map((a) => Number(a.priceMinor)));
    own.forEach((a, i) => legMinor.set(a.id, shares[i]!));
  }
  const productMinor = products.map((p) => (p.drawnMinor == null ? Number(p.priceMinor) * p.qty : Number(p.drawnMinor)));

  const lines = [
    ...live.map((a) => ({ what: packageOf(a) ?? `service:${a.serviceId ?? a.serviceName}`, rungMinor: legMinor.get(a.id)!, paidMinor: Number(a.paidAmountMinor) })),
    ...products.map((p, i) => ({ what: `product:${p.productId ?? p.name}:${p.variantId ?? ''}`, rungMinor: productMinor[i]!, paidMinor: Number(p.paidMinor) })),
  ];
  const rung = lines.reduce((n, l) => n + l.rungMinor, 0);
  const paid = lines.reduce((n, l) => n + l.paidMinor, 0);
  const pointsMinor = Number((alone ? legs : live).find((a) => a.pointsOffMinor)?.pointsOffMinor ?? 0);
  if (alone) {
    const { offers, restMinor, addedMinor } = billOff(products.map((p) => ({ ...p, drawnMinor: p.drawnMinor ?? undefined, swappedFromId: null })), pointsMinor, legs.flatMap((a) => a.offers ?? []));
    return offers.length > 0 || restMinor + addedMinor + pointsMinor > 0 ? { legMinor, productMinor, discountMinor: restMinor, pointsMinor, addedMinor, offers } : null;
  }
  const discountMinor = Math.max(0, rung - paid - pointsMinor);
  const addedMinor = Math.max(0, paid + pointsMinor - rung);
  if (rung <= 0 || discountMinor + addedMinor + pointsMinor === 0) return null;
  // The odd paise of sharing it out, which the last line takes.
  const oddPaise = lines.length + 2;
  if (lines.some((l) => Math.abs(l.paidMinor - (l.rungMinor * paid) / rung) > oddPaise)) return null;
  if (discountMinor + addedMinor > 0 && new Set(lines.filter((l) => l.rungMinor > 0).map((l) => l.what)).size < 2) return null;
  return { legMinor, productMinor, discountMinor, pointsMinor, addedMinor, offers: [] };
}
