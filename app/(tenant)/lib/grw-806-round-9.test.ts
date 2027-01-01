import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flagWords } from '../reports/needs-checking/flag-words';

/** Jira GRW-806 round 9 (security) — a payment credited to a stylist the booking was never with: Needs checking says who, and with whom. */
const here = dirname(fileURLToPath(import.meta.url));
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(resolve(here, `../../../messages/${lang}.json`), 'utf8')) as Record<string, Record<string, Record<string, string>>>;
const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso.slice(11, 16) };
const credited = [{ appointmentId: 'a1', fromStylistId: 'p-riya', fromStylist: 'Riya', toStylistId: 'p-probe', toStylist: 'Probe Other' }];

describe('Round 9 — credited to someone else, on any flag', () => {
  it('moved to a later day: the credited line is said beside it', () => {
    expect(flagWords({ code: 'booking_moved', detail: { later: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Haircut', paidMinor: 50_000, bookedMinor: 50_000 }], credited } }, say)).toMatchObject({
      values: { creditedTo: 'Probe Other', creditedFrom: 'Riya' }, also: ['booking_credited'],
    });
  });

  it('moved the same day: the credited line is said beside it', () => {
    expect(flagWords({ code: 'booking_moved', detail: { fromStartAt: '2027-01-01T09:30:00Z', toStartAt: '2027-01-01T10:30:00Z', credited } }, say)).toMatchObject({
      key: 'booking_moved_time', values: { creditedTo: 'Probe Other', creditedFrom: 'Riya' }, also: ['booking_credited'],
    });
  });

  it('a walk-in made for a booking closed or gone: the credited line is said beside it too', () => {
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', known: true, at: '2027-01-01T09:30:00Z', by: 'Anita', credited } }, say)).toMatchObject({
      key: 'booking_was_closed_known', values: { creditedTo: 'Probe Other', creditedFrom: 'Riya' }, also: ['booking_credited'],
    });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T09:30:00Z', by: 'Anita', secondsApart: 30, credited } }, say)).toMatchObject({
      also: ['cancel_apart', 'booking_credited'],
    });
    expect(flagWords({ code: 'booking_removed', detail: { startAt: '2027-01-01T09:30:00Z', credited } }, say)).toMatchObject({ also: ['booking_credited'] });
  });

  it('credited as booked: no such line', () => {
    expect(flagWords({ code: 'booking_moved', detail: { later: true, toStartAt: '2027-01-02T09:30:00Z', legs: [] } }, say).also ?? []).not.toContain('booking_credited');
  });

  it('en and hi say both names, in plain words', () => {
    expect(messages('en').needsChecking!.flag!.booking_credited).toBe('Credited to {creditedTo}; the booking was with {creditedFrom}.');
    expect(messages('hi').needsChecking!.flag!.booking_credited).toMatch(/\{creditedTo\}[\s\S]*\{creditedFrom\}/);
  });
});
