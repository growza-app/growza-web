import type { Appointment, Service } from '../../lib/api-types';
import type { QueueEntry } from '../../lib/home-types';
import { lineMinor, type BillLine } from './BillCard';

/**
 * QA 2026-12-29 — a booking's legs as the lines of its bill, each at what it was BOOKED at. A leg of a package keeps its package:
 * its name, and the price it was booked at. They were read as separate services: ₹2,100 for a package of ₹1,800, its name gone.
 * The same package twice is two of them; a package deleted since is called `packageWord`.
 */
export function bookedLines(legs: readonly Appointment[], packageWord: string): BillLine[] {
  const seen = new Map<string, number>();
  return legs.map((a) => {
    // Jira GRW-806 (review F2, P1) — paid for ahead on an earlier visit: what is left of its price on this bill (₹0 when paid in full), and it says so.
    const line: BillLine = a.prepaidAt
      ? { serviceId: a.serviceId ?? '', name: a.serviceName ?? '', priceMinor: Math.max(0, Number(a.priceMinor ?? 0) - Number(a.prepaidMinor ?? 0)), prepaid: { minor: Number(a.prepaidMinor ?? 0), at: a.prepaidAt } }
      : { serviceId: a.serviceId ?? '', name: a.serviceName ?? '', priceMinor: Number(a.priceMinor ?? 0) };
    if (a.comboPriceMinor == null || a.prepaidAt) return line;
    const id = a.offerId ?? 'booked';
    const copy = (seen.get(`${id}|${line.serviceId}`) ?? 0) + 1;
    seen.set(`${id}|${line.serviceId}`, copy);
    return { ...line, pkg: { id, key: `${id}#booked${copy}`, title: a.offerTitle ?? packageWord, priceMinor: Number(a.comboPriceMinor) } };
  });
}

/**
 * Review, 2026-12-29 — the lines of a booking's bill put on Hold by a till that did not keep the booking's packages on them: each
 * package that is whole on the bill is a package again, at the price it was booked at. `sent`: the bill may be saved already, so it
 * keeps the amounts it was sent at, and so does one with a price typed on it. Anything else on the bill stays as it was held.
 */
export function heldBookedLines(held: readonly BillLine[], legs: readonly Appointment[], packageWord: string, sent: boolean): BillLine[] {
  const out = [...held];
  if (out.some((l) => l.pkg)) return out;
  const booked = bookedLines(legs, packageWord);
  for (const key of new Set(booked.flatMap((b) => (b.pkg ? [b.pkg.key] : [])))) {
    const own = booked.filter((b) => b.pkg?.key === key);
    const at: number[] = [];
    for (const b of own) at.push(out.findIndex((l, i) => !l.product && !l.pkg && l.serviceId === b.serviceId && !at.includes(i)));
    if (at.includes(-1)) continue;
    const asHeld = sent || at.some((i) => out[i]!.paidMinor !== undefined);
    const priceMinor = asHeld ? at.reduce((n, i) => n + lineMinor(out[i]!), 0) : own[0]!.pkg!.priceMinor;
    for (const i of at) {
      const { serviceId, name } = out[i]!;
      out[i] = { serviceId, name, priceMinor: asHeld ? lineMinor(out[i]!) : out[i]!.priceMinor, pkg: { ...own[0]!.pkg!, priceMinor } };
    }
  }
  return out;
}

/**
 * QA 2026-12-29 — a waiting token's services as the lines of its bill, its package as one: its name, at the price it was issued
 * at. The package's own services come once each; one more of them is beside it. Not whole on today's menu: plain services.
 */
export function tokenLines(token: QueueEntry, services: readonly Service[], packageWord: string): BillLine[] {
  const byId = new Map(services.map((s) => [s.id, s]));
  const lines = token.serviceIds.flatMap((id): BillLine[] => {
    const s = byId.get(id);
    return s ? [{ serviceId: s.id, name: s.name, priceMinor: Number(s.priceMinor ?? 0) }] : [];
  });
  const own = new Set(token.offerServiceIds ?? []);
  if (!token.offerId || token.comboPriceMinor == null || own.size === 0) return lines;
  if (![...own].every((id) => lines.some((l) => l.serviceId === id))) return lines;
  const pkg = { id: token.offerId, key: `${token.offerId}#token`, title: token.offerTitle ?? packageWord, priceMinor: Number(token.comboPriceMinor) };
  return lines.map((l) => (own.delete(l.serviceId) ? { ...l, pkg } : l));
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
