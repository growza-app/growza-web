import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flagWords } from '../reports/needs-checking/flag-words';

/** Jira GRW-806 round 9 (security) — a payment credited to a stylist the booking was never with: Needs checking says who, and with whom. */
const here = dirname(fileURLToPath(import.meta.url));
const code = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(resolve(here, `../../../messages/${lang}.json`), 'utf8')) as Record<string, Record<string, Record<string, string>>>;
const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso.slice(11, 16) };
const credited = [{ appointmentId: 'a1', fromStylistId: 'p-riya', fromStylist: 'Riya', toStylistId: 'p-probe', toStylist: 'Probe Other' }];

describe('Round 9 — credited to someone else, on any flag', () => {
  it('moved to a later day: the credited line is said beside it', () => {
    expect(flagWords({ code: 'booking_moved', detail: { later: true, toStartAt: '2027-01-02T09:30:00Z', legs: [{ service: 'Haircut', paidMinor: 50_000, bookedMinor: 50_000 }], credited } }, say)).toMatchObject({
      credited: [{ creditedTo: 'Probe Other', creditedFrom: 'Riya' }],
    });
  });

  it('moved the same day: the credited line is said beside it', () => {
    expect(flagWords({ code: 'booking_moved', detail: { fromStartAt: '2027-01-01T09:30:00Z', toStartAt: '2027-01-01T10:30:00Z', credited } }, say)).toMatchObject({
      key: 'booking_moved_time', credited: [{ creditedTo: 'Probe Other', creditedFrom: 'Riya' }],
    });
  });

  it('a walk-in made for a booking closed or gone: the credited line is said beside it too', () => {
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', known: true, at: '2027-01-01T09:30:00Z', by: 'Anita', credited } }, say)).toMatchObject({
      key: 'booking_was_closed_known', credited: [{ creditedTo: 'Probe Other', creditedFrom: 'Riya' }],
    });
    expect(flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', at: '2027-01-01T09:30:00Z', by: 'Anita', secondsApart: 30, credited } }, say)).toMatchObject({
      also: ['cancel_apart'], credited: [{ creditedTo: 'Probe Other', creditedFrom: 'Riya' }],
    });
    expect(flagWords({ code: 'booking_removed', detail: { startAt: '2027-01-01T09:30:00Z', credited } }, say)).toMatchObject({ credited: [{ creditedTo: 'Probe Other', creditedFrom: 'Riya' }] });
  });

  it('credited as booked: no such line', () => {
    expect(flagWords({ code: 'booking_moved', detail: { later: true, toStartAt: '2027-01-02T09:30:00Z', legs: [] } }, say).credited).toBeUndefined();
  });

  it('two lines credited to two people: one sentence each, never the names run together', () => {
    const two = [
      { appointmentId: 'a1', fromStylistId: 'p-anita', fromStylist: 'Anita', toStylistId: 'p-priya', toStylist: 'Priya' },
      { appointmentId: 'a2', fromStylistId: 'p-sunil', fromStylist: 'Sunil', toStylistId: 'p-ravi', toStylist: 'Ravi' },
    ];
    const words = flagWords({ code: 'booking_was_cancelled', detail: { status: 'cancelled', known: true, at: '2027-01-01T09:30:00Z', by: 'Anita', credited: two } }, say);
    expect(words.credited).toEqual([{ creditedTo: 'Priya', creditedFrom: 'Anita' }, { creditedTo: 'Ravi', creditedFrom: 'Sunil' }]);
    expect(words.values).not.toHaveProperty('creditedTo');
    for (const lang of ['en', 'hi'] as const) {
      const line = messages(lang).needsChecking!.flag!.booking_credited!;
      const said = words.credited!.map((c) => line.replace('{creditedTo}', c.creditedTo).replace('{creditedFrom}', c.creditedFrom));
      expect(said[0]).toMatch(/Priya[\s\S]*Anita/);
      expect(said[0]).not.toMatch(/Ravi|Sunil/);
      expect(said[1]).toMatch(/Ravi[\s\S]*Sunil/);
    }
    expect(messages('en').needsChecking!.flag!.booking_credited!.replace('{creditedTo}', 'Priya').replace('{creditedFrom}', 'Anita')).toBe('Credited to Priya; the booking was with Anita.');
    const list = code('../reports/needs-checking/NeedsCheckingList.tsx');
    expect(list).toMatch(/words\.credited \?\? \[\]\)\.map\(\(c\) => ` \$\{t\('flag\.booking_credited', c\)\}`\)/);
  });

  it('en and hi say both names, in plain words', () => {
    expect(messages('en').needsChecking!.flag!.booking_credited).toBe('Credited to {creditedTo}; the booking was with {creditedFrom}.');
    expect(messages('hi').needsChecking!.flag!.booking_credited).toMatch(/\{creditedTo\}[\s\S]*\{creditedFrom\}/);
  });
});
