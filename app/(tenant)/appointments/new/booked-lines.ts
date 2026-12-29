import type { Appointment } from '../../lib/api-types';
import type { BillLine } from './BillCard';

/**
 * QA 2026-12-29 — a booking's legs as the lines of its bill, each at what it was BOOKED at. A leg of a package keeps its package:
 * its name, and the price it was booked at. They were read as separate services: ₹2,100 for a package of ₹1,800, its name gone.
 * The same package twice is two of them; a package deleted since is called `packageWord`.
 */
export function bookedLines(legs: readonly Appointment[], packageWord: string): BillLine[] {
  const seen = new Map<string, number>();
  return legs.map((a) => {
    const line = { serviceId: a.serviceId ?? '', name: a.serviceName ?? '', priceMinor: Number(a.priceMinor ?? 0) };
    if (a.comboPriceMinor == null) return line;
    const id = a.offerId ?? 'booked';
    const copy = (seen.get(`${id}|${line.serviceId}`) ?? 0) + 1;
    seen.set(`${id}|${line.serviceId}`, copy);
    return { ...line, pkg: { id, key: `${id}#booked${copy}`, title: a.offerTitle ?? packageWord, priceMinor: Number(a.comboPriceMinor) } };
  });
}

/** The booked leg each line pays (null: not of the booking — a service, package or product added here), and the legs nobody claimed. */
export function payBooked(lines: readonly BillLine[], legs: readonly Appointment[]): { legIds: Array<string | null>; cancelled: string[] } {
  const keyOf = (l: BillLine) => `${l.pkg?.key ?? ''}|${l.serviceId}`;
  const left = bookedLines(legs, '').map((l, i) => ({ key: keyOf(l), id: legs[i]!.id }));
  const legIds = lines.map((l) => {
    const at = l.product ? -1 : left.findIndex((b) => b.key === keyOf(l));
    return at < 0 ? null : left.splice(at, 1)[0]!.id;
  });
  return { legIds, cancelled: left.map((b) => b.id) };
}
