import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Appointment } from './api-types';
import { bookedLines } from '../appointments/new/booked-lines';
import { OfflineMoneyLines } from '../components/OfflineMoneyLines';
import { asAppointment, readDayList, visitTotal } from './till-bookings';
import type { TillBookingLeg } from './tills';

/** Jira GRW-806 — review round 5 (F2, F5) and QA Q1, Q2, Q4, Q5, Q6 on the booking's screens. */
const here = dirname(fileURLToPath(import.meta.url));
const code = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const leg = (more: Partial<TillBookingLeg> = {}): TillBookingLeg => ({
  id: 'a1', bookingGroupId: null, startAt: '2027-01-02T05:30:00Z', endAt: '2027-01-02T06:30:00Z', status: 'confirmed', customerId: 'c1', customerName: 'Rekha Das',
  serviceId: 'colour', serviceName: 'Hair colour', priceMinor: '120000', offerId: null, offerTitle: null, comboPriceMinor: null, providerId: 'p1', providerName: 'Riya', locationId: 'b1', ...more,
});
const paidAhead = { prepaidMinor: '120000', prepaidAt: '2027-01-01T07:40:00Z' };
const render = (locale: 'en' | 'hi', legs: Appointment[]) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata', children: createElement(OfflineMoneyLines, { legs, timezone: 'Asia/Kolkata', className: 'sheet-sub' }) }),
  );

describe('F2 — a service paid for ahead is not charged again', () => {
  it('its bill line is ₹0 and says when and what was paid; the visit owes nothing for it, online and from the till’s list', () => {
    const [line] = bookedLines([asAppointment(leg(paidAhead))], 'Package');
    expect(line).toMatchObject({ priceMinor: 0, prepaid: { minor: 120_000, at: '2027-01-01T07:40:00Z' } });
    expect(visitTotal([leg(paidAhead), leg({ id: 'a2', serviceName: 'Beard trim', priceMinor: '20000' })])).toBe(20_000);
    // Its price is not typed: the row has no price button.
    expect(code('../appointments/new/BillCard.tsx')).toMatch(/onPrice && !\(r\.first\.prepaid && r\.first\.priceMinor === 0\)/);
  });

  it('the booking sheet and the diary say it, text and icon, in en and hi', () => {
    const one = asAppointment(leg(paidAhead));
    expect(render('en', [one])).toContain('Paid on 1 Jan: ₹1,200');
    expect(render('en', [one])).toContain('<svg');
    expect(render('hi', [one])).toContain('को पैसा मिल चुका');
    expect(code('../appointments/BookingsList.tsx').match(/<PaidAheadLine /g)).toHaveLength(2);
  });
});

describe('F5 — a booking reopened by a payment taken offline says what it was', () => {
  it('"Was marked no-show by Riya at 1:10 pm", text and icon, in en and hi; by the guest; a cancel', () => {
    const shown = { ...asAppointment(leg({ status: 'completed', startAt: '2027-01-01T06:30:00Z' })), reopenedFrom: { status: 'no_show', by: 'Riya', reason: null, at: '2027-01-01T07:40:00Z' } };
    // The clock's am/pm is the runtime's own (Node writes PM, a browser pm), as everywhere `formatTime` is used.
    expect(render('en', [shown])).toMatch(/Reopened by a payment taken offline\. Was marked no-show by Riya at 1:10 pm\./i);
    expect(render('en', [shown])).toContain('<svg');
    expect(render('hi', [shown])).toContain('Riya ने');
    expect(render('hi', [shown])).toContain('नो-शो');
    const guest = { ...shown, reopenedFrom: { status: 'cancelled', by: null, byGuest: true, reason: 'customer', at: '2027-01-01T07:40:00Z' } };
    expect(render('en', [guest])).toMatch(/Was cancelled by the guest at 1:10 pm\./i);
    expect(render('en', [asAppointment(leg())])).toBe('');
  });
});

describe('QA Q1 — a walk-in bill for a guest with a booking open today asks "Is this the same visit?" online too', () => {
  it('online it reads the server’s list of the day, the kept copy when that cannot be read; with no internet the kept copy', () => {
    const flow = code('../appointments/new/PayFlow.tsx');
    expect(flow).toMatch(/if \(walkInTill && location && !pending && client\.kind !== 'none' && notSameVisit\.current !== attemptKey\)/);
    // Review W3 — read when the guest is picked; Pay takes it only if it is back, else the kept copy.
    expect(flow).toMatch(/dayList\.current = \{ key, read: readDayList\(\(\) => api\.tillBookings\(location\)\) \}/);
    expect(flow).toMatch(/: dayList\.current\.read\.now\(\);\n\s*const day = listed \?\? \(await readBookings\(location\)\.catch\(\(\) => null\)\);/);
    expect(flow).not.toMatch(/await api\.tillBookings\(/);
  });
});

describe('QA Q2b — the Simple ⇄ Full switch is drawn only where it can switch', () => {
  it('not on a booking bill (Full cannot hold one), and not at a desk, on the till as on the one-page form', () => {
    const flow = code('../appointments/new/PayFlow.tsx');
    expect(flow).toMatch(/\{visit \|\| visitGone \? null : <FormModeSwitch now="simple"/);
    expect(flow).not.toMatch(/visitQuery|payVisit/);
    const css = code('../styles/73-pay-flow.css');
    expect(css).toMatch(/@media \(min-width: 861px\) \{\n  \.sheet-head \.pf-modes,\n  \.pf-head \.pf-modes \{\n    display: none;/);
  });
});

describe('QA Q4 — a bill is at the time its money was taken', () => {
  it('the receipt of a booking and its Sales row use the time paid, not the booked time', () => {
    expect(code('../appointments/new/PayFlow.tsx')).toMatch(/startAt: r\.paidAt \? new Date\(r\.paidAt\)\.toISOString\(\) : new Date\(\)\.toISOString\(\)/);
    expect(code('../sales/SalesClient.tsx')).toMatch(/startAt: billAt,/);
  });
});

describe('QA Q5 — not on the booking’s day: said in the screen’s language', () => {
  it('en and hi, the day as the screen writes days', () => {
    expect(en.payFlow.notOnItsDay).toBe('This booking is for {day}. Payment is taken on the day of the visit.');
    expect(hi.payFlow.notOnItsDay).toContain('{day}');
    expect(hi.payFlow.notOnItsDay).not.toMatch(/Payment|booking/);
    const flow = code('../appointments/new/PayFlow.tsx');
    expect(flow).toMatch(/t\('notOnItsDay', \{ day: new Intl\.DateTimeFormat\(locale === 'hi' \? 'hi-IN' : 'en-IN'/);
    expect(flow).toMatch(/if \(ownWords && e instanceof ApiError\) e\.message = ownWords;/);
  });
});

describe('QA Q6 — the client’s clear × is a 44px target', () => {
  it('2.75rem on the payment screen; 28px drawn with 8px around it in the wide till', () => {
    const css = code('../styles/73-pay-flow.css');
    expect(css).toMatch(/\.pf-who-clear \{[^}]*width: 2\.75rem;[^}]*height: 2\.75rem;/);
    expect(code('../styles/99-pos.css')).toMatch(/\.pos-bill-client \.pf-who-clear::before \{[^}]*inset: -0\.5rem;/);
  });
});

describe('round 6', () => {
  it('W2 — a package leg paid for ahead takes its prepaid part off the package', () => {
    const pkg = { offerId: 'o1', offerTitle: 'Glow', comboPriceMinor: '180000' };
    expect(visitTotal([leg({ ...pkg, ...paidAhead, priceMinor: '120000' }), leg({ id: 'a2', ...pkg, serviceName: 'Cut', priceMinor: '90000' })])).toBe(60_000);
  });

  it('P1 — paid for in part ahead: the rest is on the bill, its price can be typed, and the total owes only the rest', () => {
    const part = { prepaidMinor: '100', prepaidAt: '2027-01-01T07:40:00Z' };
    const [line] = bookedLines([asAppointment(leg(part))], 'Package');
    expect(line).toMatchObject({ priceMinor: 119_900, prepaid: { minor: 100 } });
    expect(visitTotal([leg(part)])).toBe(119_900);
  });

  it('W3 — Pay never waits on a slow list: until it is back, there is none (the kept copy is used); late, it is given up', async () => {
    vi.useFakeTimers();
    try {
      let answer: (v: { day: string; shown: boolean; bookings: TillBookingLeg[] }) => void = () => undefined;
      const slow = readDayList(() => new Promise((r) => (answer = r)), 1500);
      expect(slow.now()).toBeNull();
      await vi.advanceTimersByTimeAsync(1600);
      answer({ day: '2027-01-01', shown: true, bookings: [leg()] });
      await vi.advanceTimersByTimeAsync(0);
      expect(slow.now()).toBeNull();
      const quick = readDayList(async () => ({ day: '2027-01-01', shown: true, bookings: [leg()] }), 1500);
      await vi.advanceTimersByTimeAsync(0);
      expect(quick.now()?.bookings).toHaveLength(1);
      const hidden = readDayList(async () => ({ day: null, shown: false, bookings: [] }), 1500);
      await vi.advanceTimersByTimeAsync(0);
      expect(hidden.now()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('round 6 — QA re-test', () => {
  it('Q1b — the one-page form asks "Is this the same visit?" before it saves a walk-in, from the list read when the guest was picked', () => {
    const sheet = code('../components/NewVisitSheet.tsx');
    // Round 7 (R7-3) — read per bill and guest, and again while open: the newest read, else the last one of that guest and bill.
    expect(sheet).toMatch(/const read = readDayList\(\(\) => api\.tillBookings\(askBranch\)\);\n\s*dayList\.current = \{ key, read: \{ now: \(\) => read\.now\(\) \?\? before\?\.now\(\) \?\? null \} \};/);
    expect(sheet).toMatch(/const same = await sameVisitOf\(client\);\n\s*if \(same\) \{\n\s*setSameVisit\(\{ \.\.\.same, client \}\);\n\s*return;/);
    expect(sheet).not.toMatch(/await api\.tillBookings\(/);
    // Both of the sheet's layouts draw the question.
    expect(sheet.match(/\{sameVisitDialog\}/g)).toHaveLength(2);
  });

  it('Q6b — the picked client × on the one-page form and the wide till’s + are 44px', () => {
    expect(code('../styles/72-walk-in-sheet.css')).toMatch(/\.wi-picked-row \.wi-remove \{\n  width: 2\.75rem;\n  height: 2\.75rem;/);
    expect(code('../styles/79-desk-till.css')).toMatch(/\.pf-wide-left \.pf-who-add \{\n    width: 2\.75rem;\n    height: 2\.75rem;/);
  });
});
