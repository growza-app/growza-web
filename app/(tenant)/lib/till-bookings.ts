import type { Appointment } from './api-types';
import type { StoredBill } from './offline-bill-check';
import type { TillBookingLeg } from './tills';

/**
 * Jira GRW-806 — today's bookings as the till keeps them (`till-copy.ts`, `readBookings`), read as the dashboard's own bookings, so the
 * same screens take their payment with no internet. Plain functions: nothing here opens a store.
 */

/** One leg as a booking of the day's list. What the till does not keep is empty: no phone, no payment, no note. */
export function asAppointment(leg: TillBookingLeg): Appointment {
  return {
    id: leg.id,
    startAt: leg.startAt,
    endAt: leg.endAt,
    status: leg.status,
    createdVia: 'dashboard',
    customerName: leg.customerName,
    customerPhone: null,
    ...(leg.customerId ? { customerId: leg.customerId } : {}),
    serviceId: leg.serviceId,
    serviceName: leg.serviceName,
    priceMinor: leg.priceMinor,
    paidAmountMinor: null,
    paymentMode: null,
    providerId: leg.providerId,
    providerName: leg.providerName,
    reminderSent: false,
    customerIsNew: false,
    bookingGroupId: leg.bookingGroupId,
    offerId: leg.offerId,
    offerTitle: leg.offerTitle,
    comboPriceMinor: leg.comboPriceMinor,
    locationId: leg.locationId,
    // Review F2 — paid for ahead: ₹0 on this bill, with no internet too.
    prepaidMinor: leg.prepaidMinor ?? null,
    prepaidAt: leg.prepaidAt ?? null,
  } as Appointment;
}

/** The visit whose payment is taken: the leg asked for, and its group's other legs still booked. Null: not on the list, or not open. */
export function visitOf(bookings: readonly TillBookingLeg[], id: string): { appointment: Appointment; legs: Appointment[] } | null {
  const one = bookings.find((b) => b.id === id && b.status === 'confirmed');
  if (!one) return null;
  const legs = one.bookingGroupId ? bookings.filter((b) => b.bookingGroupId === one.bookingGroupId && b.id !== one.id && b.status === 'confirmed') : [];
  return { appointment: asAppointment(one), legs: legs.map(asAppointment) };
}

/** A visit of the list: its first leg and the others, in time order. */
export interface DayVisit {
  id: string;
  key: string;
  startAt: string;
  endAt: string;
  status: TillBookingLeg['status'];
  guest: string | null;
  stylist: string | null;
  services: Array<{ name: string; priceMinor: number }>;
  totalMinor: number;
}

/**
 * Review CR4 — what a visit's legs come to: a package at its own price, once (₹1,500, not its services' ₹1,800), as the online bill charges it;
 * a leg outside a package at its own price.
 */
export function visitTotal(legs: readonly TillBookingLeg[]): number {
  const packages = new Map<string, number>();
  let rest = 0;
  // Review F2, W2, P1 — what was paid ahead for a leg is not owed again, in a package too: only what is left of it.
  for (const l of legs) {
    if (l.offerId && l.comboPriceMinor !== null && l.comboPriceMinor !== undefined) packages.set(l.offerId, Number(l.comboPriceMinor));
    else rest += l.prepaidAt ? Math.max(0, Number(l.priceMinor ?? 0) - Number(l.prepaidMinor ?? 0)) : Number(l.priceMinor ?? 0);
  }
  const packaged = legs.filter((l) => l.prepaidAt && l.offerId && l.comboPriceMinor != null).reduce((n, l) => n + Number(l.prepaidMinor ?? 0), 0);
  return rest + Math.max(0, [...packages.values()].reduce((n, p) => n + p, 0) - packaged);
}

/**
 * Review CR2 — a booking is paid with no internet on its own day only, by the branch's clock, as the server saves it (BR-2): every leg of the
 * visit on today's date. Before its day the online rule says no (GRW-169); after it, the server would not take it.
 */
export function bookedToday(legs: ReadonlyArray<{ startAt: string }>, timezone: string, now = new Date()): boolean {
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(d);
  const today = day(now);
  return legs.length > 0 && legs.every((l) => day(new Date(l.startAt)) === today);
}

/** Review R2 — the zone "today" is judged in: the branch's, from its kept list, as the server saves the payment; else the one the page has. */
export const bookingZone = (copy: { zone?: string } | null | undefined, fallback: string): string => copy?.zone || fallback;

/** The list as visits, in time order: a booking of three services is one row. A visit is open while any of its legs is. */
export function visitsOf(bookings: readonly TillBookingLeg[]): DayVisit[] {
  const groups = new Map<string, TillBookingLeg[]>();
  for (const b of [...bookings].sort((x, y) => x.startAt.localeCompare(y.startAt) || x.id.localeCompare(y.id))) {
    const key = b.bookingGroupId ?? b.id;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  return [...groups.entries()].map(([key, legs]) => {
    const open = legs.filter((l) => l.status === 'confirmed');
    const head = open[0] ?? legs[0]!;
    const shown = open.length > 0 ? open : legs;
    const services = shown.map((l) => ({ name: l.serviceName, priceMinor: Number(l.priceMinor ?? 0) }));
    return {
      id: head.id, key, startAt: legs[0]!.startAt, endAt: legs[legs.length - 1]!.endAt, status: head.status, guest: head.customerName, stylist: head.providerName,
      services, totalMinor: visitTotal(shown),
    };
  });
}

/** FR-5 — the bookings this device took the money of, and has not sent yet: by each booked leg's id. */
export function paidHere(bills: readonly StoredBill[]): Set<string> {
  const ids = new Set<string>();
  for (const b of bills) {
    const body = b.body as { bookingId?: unknown; groupMembers?: unknown };
    if (typeof body.bookingId !== 'string') continue;
    ids.add(body.bookingId);
    if (Array.isArray(body.groupMembers)) for (const m of body.groupMembers as Array<{ appointmentId?: unknown }>) if (typeof m.appointmentId === 'string') ids.add(m.appointmentId);
  }
  return ids;
}

const plain = (s: string | null | undefined) => (s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * AC-6 — a new walk-in's bill for a name that has a booking still open today on the list: that booking, to ask whether it is the same visit.
 * The same name, or its first word the booking's first word ("Neha" for "Neha Kapoor"). Not for a bill with no name, or a guest picked by id
 * whose booking this is not.
 */
export function sameVisitAs(bookings: readonly TillBookingLeg[], guest: { id?: string | null; name?: string | null }, paid: ReadonlySet<string> = new Set()): DayVisit | null {
  const name = plain(guest.name);
  if (!name && !guest.id) return null;
  // A visit this phone took the money of already is not asked about: any of its legs says so.
  const paidVisits = new Set(bookings.filter((b) => paid.has(b.id)).map((b) => b.bookingGroupId ?? b.id));
  const open = visitsOf(bookings.filter((b) => b.status === 'confirmed' && !paidVisits.has(b.bookingGroupId ?? b.id)));
  const byId = guest.id ? open.find((v) => bookings.some((b) => b.id === v.id && b.customerId === guest.id)) : undefined;
  if (byId) return byId;
  if (!name) return null;
  const first = name.split(' ')[0]!;
  return open.find((v) => {
    const theirs = plain(v.guest);
    return theirs !== '' && (theirs === name || (!name.includes(' ') && theirs.split(' ')[0] === first));
  }) ?? null;
}

/**
 * Review W3 (Jira GRW-806, QA Q1) — today's list from the server, read when a walk-in's bill gets its guest, for "Is this the same visit?".
 * Pay never waits for it: `now()` is the list if it is back, else null (the caller uses the kept copy, or asks nothing). Given up after `ms`.
 */
export interface DayListRead {
  now(): { day: string; bookings: TillBookingLeg[] } | null;
}
export function readDayList(read: () => Promise<{ day: string | null; shown: boolean; bookings: TillBookingLeg[] }>, ms = 1500): DayListRead {
  let value: { day: string; bookings: TillBookingLeg[] } | null = null;
  let over = false;
  const timer = setTimeout(() => (over = true), ms);
  read()
    .then((d) => {
      if (!over && d.shown && d.day) value = { day: d.day, bookings: d.bookings };
    })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
  return { now: () => value };
}

/**
 * QA-B2a (Jira GRW-806) — a time of day as this story's lines say it: "5:15 pm" in English; in Hindi "5:15", as "5:15 बजे" already says the
 * hour, and "5:15 pm बजे" says it twice.
 */
export function clockWords(at: string | number | Date, locale: string, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat(`${locale}-IN`, { hour: 'numeric', minute: '2-digit', hour12: true, ...(timeZone ? { timeZone } : {}) }).formatToParts(new Date(at));
  if (locale !== 'hi') return parts.map((p) => p.value).join('');
  return parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
}
