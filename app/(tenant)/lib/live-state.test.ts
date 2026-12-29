import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Appointment } from './api-types';
import { groupBookings } from './appointment-display';
import { countsAsNotMarked, currentAndNext, liveState, longerThanBooked, minutesBetween } from './live-state';

/**
 * Jira GRW-222 — the clock-derived labels on the front-desk and stylist Homes.
 * AC-03 is the stylist's current/next; the rest pin what each label may claim.
 */

let n = 0;
function appt(start: string, end: string, status: Appointment['status'] = 'confirmed', extra: Partial<Appointment> = {}): Appointment {
  n += 1;
  return {
    id: `a${n}`,
    startAt: start,
    endAt: end,
    status,
    createdVia: 'dashboard',
    customerName: `Client ${n}`,
    customerPhone: null,
    serviceId: 's1',
    serviceName: 'Haircut',
    priceMinor: '50000',
    paidAmountMinor: null,
    paymentMode: null,
    providerId: 'p1',
    providerName: 'Amit',
    reminderSent: false,
    customerIsNew: false,
    bookingGroupId: null,
    offerTitle: null,
    comboPriceMinor: null,
    ...extra,
  };
}

const at = (hhmm: string) => new Date(`2026-09-13T${hhmm}:00+05:30`);
const iso = (hhmm: string) => at(hhmm).toISOString();

describe('liveState', () => {
  it('is "in service" while the booked time is now, and says nothing about arrival', () => {
    const [g] = groupBookings([appt(iso('09:00'), iso('09:45'))]);
    expect(liveState(g!, at('09:20'))).toBe('in_service');
  });

  it('is "later" before the booked time', () => {
    const [g] = groupBookings([appt(iso('10:00'), iso('10:30'))]);
    expect(liveState(g!, at('09:59'))).toBe('later');
  });

  it('stays in the chair past its booked end, for an upsell nobody has billed yet (AC-12)', () => {
    const [g] = groupBookings([appt(iso('10:00'), iso('10:15'))]);
    expect(liveState(g!, at('10:40'))).toBe('in_service');
    expect(longerThanBooked(g!, at('10:40'))).toBe(true);
    expect(countsAsNotMarked(g!, at('10:40')), 'not flagged inside the 30-minute grace').toBe(false);
    expect(countsAsNotMarked(g!, at('10:45'))).toBe(true);
  });

  it('leaves Here now an hour past its booked end (boundary)', () => {
    const [g] = groupBookings([appt(iso('10:00'), iso('10:15'))]);
    expect(liveState(g!, at('11:14'))).toBe('in_service');
    expect(liveState(g!, at('11:15'))).toBe('needs_answer');
  });

  it('a sitting with one leg paid is done, not unmarked (checkout settles one leg)', () => {
    const legs = groupBookings([
      appt(iso('09:00'), iso('09:30'), 'completed', { bookingGroupId: 'g1' }),
      appt(iso('09:30'), iso('10:00'), 'confirmed', { bookingGroupId: 'g1' }),
    ]);
    expect(liveState(legs[0]!, at('11:00'))).toBe('done');
  });

  it('cancelled and no-show say so whatever the time', () => {
    const [c] = groupBookings([appt(iso('09:00'), iso('09:45'), 'cancelled')]);
    const [x] = groupBookings([appt(iso('09:00'), iso('09:45'), 'no_show')]);
    expect(liveState(c!, at('09:20'))).toBe('cancelled');
    expect(liveState(x!, at('09:20'))).toBe('no_show');
  });
});

describe('AC-03 — a stylist sees their current and next client', () => {
  it('9:00–9:45 is current and 10:00 is next, at 9:20', () => {
    const groups = groupBookings([appt(iso('09:00'), iso('09:45')), appt(iso('10:00'), iso('10:30'))]);
    const { current, next } = currentAndNext(groups, at('09:20'));
    expect(current?.startAt).toBe(iso('09:00'));
    expect(next?.startAt).toBe(iso('10:00'));
    expect(minutesBetween(current!.startAt, at('09:20'))).toBe(20);
    expect(minutesBetween(at('09:20'), next!.startAt)).toBe(40);
  });

  it('nobody current once the last visit is well past, and nobody next', () => {
    const groups = groupBookings([appt(iso('09:00'), iso('09:45'))]);
    expect(currentAndNext(groups, at('10:50'))).toEqual({ current: null, next: null });
  });

  it('a cancelled visit is never next', () => {
    const groups = groupBookings([appt(iso('10:00'), iso('10:30'), 'cancelled'), appt(iso('11:00'), iso('11:30'))]);
    expect(currentAndNext(groups, at('09:00')).next?.startAt).toBe(iso('11:00'));
  });
});

describe('initials', () => {
  it('skips symbols, so a bracketed note is not an initial', async () => {
    const { initials } = await import('./appointment-display');
    expect(initials('Simran (test)')).toBe('ST');
    expect(initials('Aditya Prasad')).toBe('AP');
    expect(initials('(walk-in)')).toBe('W');
    expect(initials('  ')).toBe('?');
    expect(initials(null)).toBe('?');
  });
});

/**
 * Jira GRW-314 — what a booking came to, and what it is called, once a service has been cancelled at the till.
 */
describe('a booking with a service cancelled at the till', () => {
  const leg = (id: string, status: string, paid: string | null, price: string, combo = false) =>
    ({
      id,
      bookingGroupId: 'g1',
      status,
      serviceName: id,
      priceMinor: price,
      paidAmountMinor: paid,
      startAt: '2026-09-19T05:00:00.000Z',
      endAt: '2026-09-19T05:30:00.000Z',
      offerTitle: combo ? 'Weekly glow' : null,
      comboPriceMinor: combo ? '88000' : null,
    }) as never;

  it('is a completed visit when any service was done, not a cancelled one', async () => {
    const { groupBookings } = await import('./appointment-display');
    const [g] = groupBookings([leg('a', 'cancelled', null, '30000'), leg('b', 'completed', '150000', '150000')]);
    expect(g!.status).toBe('completed');
  });

  it('is still confirmed while anything is unsettled, and cancelled only when everything is', async () => {
    const { groupBookings } = await import('./appointment-display');
    expect(groupBookings([leg('a', 'confirmed', null, '30000'), leg('b', 'completed', '100', '100')])[0]!.status).toBe('confirmed');
    expect(groupBookings([leg('a', 'cancelled', null, '30000'), leg('b', 'cancelled', null, '100')])[0]!.status).toBe('cancelled');
  });

  it('counts what was paid and leaves the cancelled service out', async () => {
    const { bookingBill } = await import('./appointment-display');
    const bill = bookingBill([leg('a', 'cancelled', null, '30000'), leg('b', 'cancelled', null, '80000'), leg('c', 'completed', '150000', '150000')]);
    expect(bill.totalMinor).toBe(150000);
  });

  it('does not take a combo\'s discount off twice: a paid combo\'s services already add up to its price', async () => {
    const { bookingBill } = await import('./appointment-display');
    const paid = bookingBill([leg('hair', 'completed', '24000', '30000', true), leg('facial', 'completed', '64000', '80000', true), leg('colour', 'completed', '150000', '150000')]);
    expect(paid).toEqual({ totalMinor: 238000, savingsMinor: 0 });
  });

  it('still takes it off while the combo is unpaid: list prices less the combo price', async () => {
    const { bookingBill } = await import('./appointment-display');
    const unpaid = bookingBill([leg('hair', 'confirmed', null, '30000', true), leg('facial', 'confirmed', null, '80000', true)]);
    expect(unpaid).toEqual({ totalMinor: 88000, savingsMinor: 22000 });
  });

  it('a booking that was wholly cancelled still shows what it was', async () => {
    const { bookingBill } = await import('./appointment-display');
    expect(bookingBill([leg('a', 'cancelled', null, '30000'), leg('b', 'cancelled', null, '80000')]).totalMinor).toBe(110000);
  });
});

describe('a combo that is only partly paid', () => {
  const leg = (id: string, paid: string | null, price: string, title = 'Weekly glow', comboPrice = '88000', status = 'completed') =>
    ({ id, bookingGroupId: 'g', status, serviceName: id, priceMinor: price, paidAmountMinor: paid, startAt: '2026-09-19T05:00:00.000Z', endAt: '2026-09-19T05:30:00.000Z', offerTitle: title, comboPriceMinor: comboPrice }) as never;

  it('comes to what was paid plus the unpaid service\'s share of the combo price, not its full list price', async () => {
    const { bookingBill } = await import('./appointment-display');
    // Haircut paid its ₹240 share; Facial (₹800 listed) is still to pay: 800/1100 of ₹880 is ₹640.
    expect(bookingBill([leg('hair', '24000', '30000'), leg('facial', null, '80000', 'Weekly glow', '88000', 'confirmed')])).toEqual({ totalMinor: 88000, savingsMinor: 16000 });
  });

  it('two different combos in one booking are each worked out on their own', async () => {
    const { bookingBill } = await import('./appointment-display');
    const bill = bookingBill([
      leg('a', null, '30000', 'Weekly glow', '88000', 'confirmed'),
      leg('b', null, '80000', 'Weekly glow', '88000', 'confirmed'),
      leg('c', null, '30000', 'Party prep', '50000', 'confirmed'),
      leg('d', null, '40000', 'Party prep', '50000', 'confirmed'),
    ]);
    expect(bill).toEqual({ totalMinor: 88000 + 50000, savingsMinor: 22000 + 20000 });
  });

  it('a combo priced above its services\' list price is charged at its price, with nothing saved', async () => {
    const { bookingBill } = await import('./appointment-display');
    expect(bookingBill([leg('a', null, '30000', 'Deluxe', '90000', 'confirmed'), leg('b', null, '30000', 'Deluxe', '90000', 'confirmed')])).toEqual({ totalMinor: 90000, savingsMinor: 0 });
  });

  it('a plain service beside a partly paid combo stays at its own price', async () => {
    const { bookingBill } = await import('./appointment-display');
    const plain = { id: 'colour', bookingGroupId: 'g', status: 'confirmed', serviceName: 'colour', priceMinor: '150000', paidAmountMinor: null, startAt: '2026-09-19T05:00:00.000Z', endAt: '2026-09-19T06:30:00.000Z', offerTitle: null, comboPriceMinor: null } as never;
    expect(bookingBill([leg('hair', '24000', '30000'), leg('facial', null, '80000', 'Weekly glow', '88000', 'confirmed'), plain]).totalMinor).toBe(88000 + 150000);
  });
});

/**
 * QA, 2026-12-29 — Sales › View bill said ₹810 + ₹360 = ₹1,170 and nothing of the 10% off ₹1,300, and named no package.
 * A service does not keep what it was rung up at, so the discount is said only where the bill itself proves one: the same share off
 * every line. One line on its own may be a typed price, which is not a discount, so nothing is said there.
 */
describe('a paid visit’s bill as it was rung up', () => {
  const leg = (serviceId: string, price: number, paid: number | null, more: object = {}) =>
    ({ id: `${serviceId}-${price}-${paid}`, serviceId, status: 'completed', serviceName: serviceId, priceMinor: String(price), paidAmountMinor: paid === null ? null : String(paid), offerTitle: null, comboPriceMinor: null, ...more }) as never;
  const glow = { offerTitle: 'Glow', comboPriceMinor: '90000' };
  const oil = (paid: number, drawn: number | null, more: object = {}) => ({ productId: 'oil', name: 'Oil', priceMinor: '10000', qty: 1, paidMinor: String(paid), drawnMinor: drawn === null ? null : String(drawn), ...more });
  const said = async (legs: never[], products: ReturnType<typeof oil>[] = []) => {
    const { billAsRungUp } = await import('./appointment-display');
    const b = billAsRungUp(legs, products);
    return b && { legs: [...b.legMinor.values()], products: b.productMinor, off: b.discountMinor, points: b.pointsMinor, ...(b.addedMinor > 0 || legs.some((l) => !(l as { serviceName: string }).serviceName) ? { added: b.addedMinor, offers: b.offers } : {}) };
  };

  it('10% off two services: each at its price, and the ₹130', async () => {
    expect(await said([leg('colour', 90000, 81000), leg('cut', 40000, 36000)])).toEqual({ legs: [90000, 40000], products: [], off: 13000, points: 0 });
  });
  it('10% off a package and a service: the package at its own price, its two services at their shares of it', async () => {
    const legs = [leg('hair', 30000, 22091, glow), leg('facial', 80000, 58909, glow), leg('cut', 40000, 36000)];
    expect(await said(legs)).toEqual({ legs: [24545, 65455, 40000], products: [], off: 13000, points: 0 });
  });
  it('a service and a product; a cancelled service is not on the bill', async () => {
    expect(await said([leg('cut', 30000, 27000), leg('spa', 50000, null, { status: 'cancelled' })], [oil(9000, 10000)])).toEqual({ legs: [30000], products: [10000], off: 4000, points: 0 });
  });
  it('points are named as points, beside a discount or alone', async () => {
    const points = { pointsOffMinor: '3000' };
    expect(await said([leg('colour', 90000, 78923, points), leg('cut', 40000, 35077, points)])).toEqual({ legs: [90000, 40000], products: [], off: 13000, points: 3000 });
    expect(await said([leg('cut', 40000, 37000, points)])).toEqual({ legs: [40000], products: [], off: 0, points: 3000 });
  });
  it('never calls a typed price a discount', async () => {
    expect(await said([leg('cut', 40000, 36000)])).toBeNull(); // one line: typed ₹360, or 10% off
    expect(await said([leg('cut', 40000, 36000), leg('cut', 40000, 36000)])).toBeNull(); // the same service twice is one row of the till
    expect(await said([leg('hair', 30000, 21818, glow), leg('facial', 80000, 58182, glow)])).toBeNull(); // a package typed ₹800
    expect(await said([leg('colour', 90000, 81000), leg('cut', 40000, 40000)])).toBeNull();
    expect(await said([leg('cut', 30000, 27000)], [oil(10000, 10000)])).toBeNull();
    expect(await said([leg('colour', 90000, 90000), leg('cut', 40000, 40000)])).toBeNull();
  });
  it('a total typed up, by the same share on every line: each at its price, and what was added', async () => {
    expect(await said([leg('colour', 90000, 99000), leg('cut', 40000, 44000)])).toMatchObject({ legs: [90000, 40000], off: 0, added: 13000 });
    expect(await said([leg('cut', 40000, 44000)])).toBeNull(); // one line: typed ₹440, or ₹40 added
  });
  // QA, 2026-12-29 — ₹720 + ₹270 = ₹990 and no word of the 10% off ₹1,100. A product says what it was drawn at, so nothing is guessed.
  it('products alone: 10% off, one of them too; a coupon and points by name; a total typed up; a typed price is not a discount', async () => {
    const sale = (more: object = {}) => ({ id: 's1', serviceId: null, serviceName: '', status: 'completed', priceMinor: null, paidAmountMinor: null, ...more }) as never;
    expect(await said([sale()], [oil(72000, 80000), oil(27000, 30000)])).toMatchObject({ products: [80000, 30000], off: 11000, points: 0, added: 0, offers: [] });
    expect(await said([sale()], [oil(27000, 30000)])).toMatchObject({ products: [30000], off: 3000 });
    const glow10 = { kind: 'coupon', name: 'GLOW10', code: 'GLOW10', offMinor: 3000 };
    expect(await said([sale({ pointsOffMinor: '3000', offers: [glow10] })], [oil(24000, 30000)])).toMatchObject({ products: [30000], off: 0, points: 3000, offers: [glow10] });
    expect(await said([sale()], [oil(40000, 30000)])).toMatchObject({ products: [30000], off: 0, added: 10000 });
    expect(await said([sale()], [oil(27000, 27000)])).toBeNull();
    expect(await said([sale()], [oil(27000, null)])).toBeNull();
  });
  it('says nothing with no money to see, or a line still to pay', async () => {
    expect(await said([leg('colour', 90000, 81000, { priceMinor: null, paidAmountMinor: null }), leg('cut', 40000, 36000)])).toBeNull();
    expect(await said([])).toBeNull();
  });
  it('the summary names every package once, and draws the lines, the discount and the points above the total', async () => {
    const { packagesOf } = await import('./appointment-display');
    const tidy = { offerTitle: 'Quick Tidy', comboPriceMinor: '25000' };
    expect(packagesOf([leg('hair', 1, 1, glow), leg('facial', 1, 1, glow), leg('cut', 1, 1, tidy), leg('spa', 1, null, { status: 'cancelled', offerTitle: 'Gone' }), leg('wax', 1, 1)])).toEqual(['Glow', 'Quick Tidy']);
    const src = readFileSync(new URL('../components/BookingSummary.tsx', import.meta.url), 'utf8');
    expect(src).toContain('packagesOf(booking.appointments).map(');
    expect(src).toContain('formatMoney(rung ? String(rung.legMinor.get(a.id) ?? 0) : paidOf(a))');
    const at = (s: string) => src.indexOf(s);
    expect(at("t('discount')")).toBeGreaterThan(at("t('subtotal')"));
    expect(at("t('points')")).toBeGreaterThan(at("t('discount')"));
    expect(at("t('points')")).toBeLessThan(at("t('total')"));
    for (const lang of ['en', 'hi']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${lang}.json`, import.meta.url), 'utf8')).chrome.summary;
      expect([words.discount, words.points], lang).toEqual(lang === 'en' ? ['Discount', 'Reward points used'] : ['छूट', 'इस्तेमाल किए गए रिवॉर्ड पॉइंट']);
    }
  });
});
