import { describe, expect, it } from 'vitest';
import type { StoredBill } from './offline-bill-check';
import { asAppointment, paidHere, sameVisitAs, visitOf, visitsOf } from './till-bookings';
import type { TillBookingLeg } from './tills';

/** Jira GRW-806 — today's bookings as the till keeps them, read as bookings. */
const leg = (over: Partial<TillBookingLeg>): TillBookingLeg => ({
  id: 'a1', bookingGroupId: null, startAt: '2027-01-01T10:30:00.000Z', endAt: '2027-01-01T11:15:00.000Z', status: 'confirmed',
  customerId: 'c1', customerName: 'Neha Kapoor', serviceId: 's1', serviceName: 'Haircut', priceMinor: '50000',
  offerId: null, offerTitle: null, comboPriceMinor: null, providerId: 'p1', providerName: 'Riya', locationId: 'L1', ...over,
});
const neha = [
  leg({ id: 'n1', bookingGroupId: 'g1' }),
  leg({ id: 'n2', bookingGroupId: 'g1', startAt: '2027-01-01T11:15:00.000Z', endAt: '2027-01-01T12:15:00.000Z', serviceId: 's2', serviceName: 'Hair spa', priceMinor: '70000' }),
];

describe('till-bookings', () => {
  it('a leg is a booking with no phone, no payment and no note', () => {
    const a = asAppointment(neha[0]!);
    expect(a).toMatchObject({ id: 'n1', customerName: 'Neha Kapoor', customerPhone: null, paidAmountMinor: null, providerId: 'p1', locationId: 'L1' });
    expect(JSON.stringify(a)).not.toMatch(/\+91|notes/);
  });

  it('the visit paid is the leg asked for and its group’s other open legs; a closed one is not paid', () => {
    expect(visitOf(neha, 'n1')).toMatchObject({ appointment: { id: 'n1' }, legs: [{ id: 'n2' }] });
    expect(visitOf([...neha.slice(0, 1), { ...neha[1]!, status: 'cancelled' }], 'n1')!.legs).toEqual([]);
    expect(visitOf(neha.map((l) => ({ ...l, status: 'completed' as const })), 'n1')).toBeNull();
    expect(visitOf(neha, 'nope')).toBeNull();
  });

  it('the list is one row a visit, its services and price added up, in time order', () => {
    const rows = visitsOf([leg({ id: 'x', startAt: '2027-01-01T08:00:00.000Z', customerName: 'Rohan' }), ...neha]);
    expect(rows.map((r) => [r.id, r.guest, r.totalMinor])).toEqual([['x', 'Rohan', 50_000], ['n1', 'Neha Kapoor', 120_000]]);
    expect(rows[1]!.services.map((s) => s.name)).toEqual(['Haircut', 'Hair spa']);
  });

  it('FR-5 — a booking this phone took the money of is known by every leg the payment names', () => {
    const bill = { body: { bookingId: 'n1', groupMembers: [{ appointmentId: 'n2', paidAmountMinor: 70_000 }] } } as unknown as StoredBill;
    const walkIn = { body: { services: [] } } as unknown as StoredBill;
    expect([...paidHere([bill, walkIn])].sort()).toEqual(['n1', 'n2']);
  });

  it('AC-6 — "Neha" on a new bill is asked about Neha Kapoor’s open booking; another name, a paid one, or no name is not', () => {
    expect(sameVisitAs(neha, { name: 'Neha' })?.id).toBe('n1');
    expect(sameVisitAs(neha, { name: '  neha   kapoor ' })?.id).toBe('n1');
    expect(sameVisitAs(neha, { id: 'c1', name: 'N.K.' })?.id).toBe('n1');
    expect(sameVisitAs(neha, { name: 'Neha Sharma' })).toBeNull();
    expect(sameVisitAs(neha, { name: 'Meera' })).toBeNull();
    expect(sameVisitAs(neha, { name: '' })).toBeNull();
    expect(sameVisitAs(neha, { name: 'Neha' }, new Set(['n1']))).toBeNull();
    expect(sameVisitAs(neha.map((l) => ({ ...l, status: 'cancelled' as const })), { name: 'Neha' })).toBeNull();
  });
});
