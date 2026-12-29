import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Appointment } from '../../lib/api-types';
import type { Service } from '../../lib/api-types';
import type { QueueEntry } from '../../lib/home-types';
import { bookedLines, heldBookedLines, payBooked, tokenLines } from './booked-lines';
import { spread, worthMinor } from './row-price';
import type { BillLine } from './BillCard';

/**
 * QA 2026-12-29 — a package of ₹1,800 (₹900 + ₹1,200 of services) chosen in New booking was charged ₹2,100 on the payment
 * screen, and its name was gone. The booking carries the package and the price it was booked at; the screen now reads them.
 */
const flow = readFileSync(resolve(__dirname, 'PayFlow.tsx'), 'utf8');
const leg = (id: string, serviceId: string, priceMinor: string, more: object = {}) =>
  ({ id, serviceId, serviceName: serviceId, priceMinor, offerId: null, offerTitle: null, comboPriceMinor: null, ...more }) as unknown as Appointment;
const glow = { offerId: 'o1', offerTitle: 'Glow package', comboPriceMinor: '180000' };
const hair = leg('a1', 'hair', '90000', glow);
const facial = leg('a2', 'facial', '120000', glow);

/** What each line is charged, as PayFlow shares it out (`baseAmounts`). */
const amountsOf = (lines: BillLine[]) => {
  const out = lines.map((l) => l.priceMinor);
  for (const key of new Set(lines.flatMap((l) => (l.pkg ? [l.pkg.key] : [])))) {
    const at = lines.flatMap((l, i) => (l.pkg?.key === key ? [i] : []));
    spread(at.map((i) => lines[i]!), lines[at[0]!]!.pkg!.priceMinor).forEach((n, k) => (out[at[k]!] = n));
  }
  return out;
};
const total = (lines: BillLine[]) => amountsOf(lines).reduce((n, m) => n + m, 0);

describe('a booking’s lines on the payment screen', () => {
  it('a booked package is one package, by its name, at the price it was booked at', () => {
    const lines = bookedLines([hair, facial], 'Package');
    expect(total(lines)).toBe(180_000);
    expect(new Set(lines.map((l) => l.pkg!.key)).size).toBe(1);
    expect(lines[0]).toEqual({ serviceId: 'hair', name: 'hair', priceMinor: 90_000, pkg: { id: 'o1', key: lines[1]!.pkg!.key, title: 'Glow package', priceMinor: 180_000 } });
    expect(worthMinor(lines, () => null)).toBeGreaterThan(0);
  });
  it('a service beside it is its own row at its own price', () => {
    const lines = bookedLines([hair, facial, leg('a3', 'hair', '90000')], 'Package');
    expect(lines[2]!.pkg).toBeUndefined();
    expect(total(lines)).toBe(270_000);
  });
  it('the same package twice is two rows of ₹1,800', () => {
    const lines = bookedLines([hair, facial, leg('a3', 'hair', '90000', glow), leg('a4', 'facial', '120000', glow)], 'Package');
    expect(new Set(lines.map((l) => l.pkg!.key)).size).toBe(2);
    expect(total(lines)).toBe(360_000);
  });
  it('a package deleted since keeps its price, and is called a package', () => {
    const gone = { offerId: null, offerTitle: null, comboPriceMinor: '180000' };
    const lines = bookedLines([leg('a1', 'hair', '90000', gone), leg('a2', 'facial', '120000', gone)], 'Package');
    expect(lines.map((l) => l.pkg?.title)).toEqual(['Package', 'Package']);
    expect(total(lines)).toBe(180_000);
  });
  it('a booking with no package is as it was', () => {
    expect(bookedLines([leg('a1', 'hair', '90000')], 'Package')).toEqual([{ serviceId: 'hair', name: 'hair', priceMinor: 90_000 }]);
  });
});

describe('what the payment does with each line', () => {
  const single = { serviceId: 'hair', name: 'hair', priceMinor: 90_000 };
  const added = (n: number) => ['hair', 'facial'].map((serviceId) => ({ serviceId, name: serviceId, priceMinor: 1, pkg: { id: 'o1', key: `o1#${n}`, title: 'Glow package', priceMinor: 200_000 } }));

  it('pays the booking’s own legs', () => {
    expect(payBooked(bookedLines([hair, facial], 'Package'), [hair, facial])).toEqual({ legIds: ['a1', 'a2'], cancelled: [] });
  });
  it('the same package added here is new, never the booked one’s legs', () => {
    expect(payBooked([...added(1), ...bookedLines([hair, facial], 'Package')], [hair, facial])).toEqual({ legIds: [null, null, 'a1', 'a2'], cancelled: [] });
  });
  it('the package taken off and one of its services rung up alone: its legs are cancelled, the service is new', () => {
    expect(payBooked([single], [hair, facial])).toEqual({ legIds: [null], cancelled: ['a1', 'a2'] });
  });
  it('a booked service taken off is cancelled; a second one of a kept service is new; a product is neither', () => {
    const plain = [leg('a1', 'hair', '90000'), leg('a2', 'facial', '120000')];
    expect(payBooked([single, single, { serviceId: '', name: 'Oil', priceMinor: 1, product: { id: 'p' } }], plain)).toEqual({ legIds: ['a1', null, null], cancelled: ['a2'] });
  });
});

describe('PayFlow', () => {
  it('fills a booking in with its packages, and sends an added package as that package', () => {
    expect(flow).toContain('setLines(bookedLines(legs, nv.combo));');
    expect(flow).toContain('payBooked(lines, [visit.appointment, ...visit.legs])');
    expect(flow).toMatch(/extraServices\.push\(\{ serviceId: l\.serviceId, paidAmountMinor: amounts\[i\]!, \.\.\.\(l\.pkg \? \{ offerId: l\.pkg\.id \} : \{\}\)/);
  });
  it('a desk may add a package to a booked visit', () => {
    expect(flow).not.toContain('if (wide && !visit) {');
  });
});

/** QA 2026-12-29 — a waiting token issued with the package was charged ₹2,100 too: its package was dropped. */
describe('a waiting token’s lines on the payment screen', () => {
  const menu = [{ id: 'hair', name: 'Hair Spa', priceMinor: '90000' }, { id: 'facial', name: 'Fruit Facial', priceMinor: '120000' }] as unknown as Service[];
  const token = (serviceIds: string[], more: object = {}) =>
    ({ id: 'q1', serviceIds, offerId: 'o1', offerTitle: 'Glow package', comboPriceMinor: '180000', offerServiceIds: ['hair', 'facial'], ...more }) as unknown as QueueEntry;

  it('its package is one package, by its name, at the price it was issued at; a service beside it is its own row', () => {
    const lines = tokenLines(token(['hair', 'facial', 'hair']), menu, 'Package');
    expect(lines.map((l) => l.pkg?.title)).toEqual(['Glow package', 'Glow package', undefined]);
    expect(lines[0]!.pkg).toEqual({ id: 'o1', key: lines[1]!.pkg!.key, title: 'Glow package', priceMinor: 180_000 });
    expect(total(lines)).toBe(270_000);
  });
  it('a token with no package, or with a service of it no longer on the menu, is its services at their own prices', () => {
    const none = { offerId: null, offerTitle: null, comboPriceMinor: null, offerServiceIds: null };
    expect(total(tokenLines(token(['hair', 'facial'], none), menu, 'Package'))).toBe(210_000);
    expect(tokenLines(token(['hair', 'facial']), [menu[0]!], 'Package')).toEqual([{ serviceId: 'hair', name: 'Hair Spa', priceMinor: 90_000 }]);
  });
  it('an API that does not say the price yet leaves the services as they were', () => {
    expect(total(tokenLines(token(['hair', 'facial'], { comboPriceMinor: undefined, offerServiceIds: undefined }), menu, 'Package'))).toBe(210_000);
  });
  it('is what both payment screens read', () => {
    expect(flow).toContain('setLines(tokenLines(token, services, nv.combo));');
    const form = readFileSync(resolve(__dirname, '../../components/NewVisitSheet.tsx'), 'utf8');
    expect(form).toContain('comboPriceMinor: paysToken.comboPriceMinor');
    expect(form).toContain('serviceIds: paysToken.offerServiceIds');
  });
});

/** Review — a booking's bill put on Hold before its package was kept on its lines: its legs were cancelled and sold again at ₹2,100. */
describe('a booking’s bill held by an older till', () => {
  const plain = (serviceId: string, priceMinor: number, more: object = {}) => ({ serviceId, name: serviceId, priceMinor, ...more });
  const old = [plain('hair', 90_000), plain('facial', 120_000)];
  const oil = { serviceId: '', name: 'Oil', priceMinor: 5_000, product: { id: 'p' } };

  it('is the package again, at the price it was booked at, and pays its own legs; what was added stays', () => {
    const lines = heldBookedLines([...old, plain('hair', 90_000), oil], [hair, facial], 'Package', false);
    expect(lines.map((l) => l.pkg?.title)).toEqual(['Glow package', 'Glow package', undefined, undefined]);
    expect(total(lines)).toBe(180_000 + 90_000 + 5_000);
    expect(payBooked(lines, [hair, facial])).toEqual({ legIds: ['a1', 'a2', null, null], cancelled: [] });
  });
  it('one that may be saved already is sent again at the amounts it was sent at, on the same legs', () => {
    const lines = heldBookedLines(old, [hair, facial], 'Package', true);
    expect(amountsOf(lines)).toEqual([90_000, 120_000]);
    expect(payBooked(lines, [hair, facial])).toEqual({ legIds: ['a1', 'a2'], cancelled: [] });
  });
  it('a price typed on one of its lines stays what is charged', () => {
    expect(amountsOf(heldBookedLines([plain('hair', 90_000, { paidMinor: 70_000 }), old[1]!], [hair, facial], 'Package', false))).toEqual([70_000, 120_000]);
  });
  it('a package that is not whole on the bill, or a bill with one, or a booking with none, is as it was held', () => {
    expect(heldBookedLines([old[0]!], [hair, facial], 'Package', false)).toEqual([old[0]]);
    const kept = [...bookedLines([hair, facial], 'Package'), ...old];
    expect(heldBookedLines(kept, [hair, facial], 'Package', false)).toEqual(kept);
    expect(heldBookedLines(old, [leg('a1', 'hair', '90000'), leg('a2', 'facial', '120000')], 'Package', false)).toEqual(old);
  });
  it('PayFlow does it for a bill that does not say its packages were kept, and every bill held now says so', () => {
    expect(flow).toMatch(/setLines\(found\.visit && !found\.packaged \? heldBookedLines\(found\.lines, \[found\.visit\.appointment, \.\.\.found\.visit\.legs\], nv\.combo, Boolean\(heldAs\(found\)\)\) : found\.lines\);/);
    expect(flow).toContain('packaged: true,');
  });
});
