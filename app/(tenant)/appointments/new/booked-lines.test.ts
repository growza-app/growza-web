import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Appointment } from '../../lib/api-types';
import { bookedLines, payBooked } from './booked-lines';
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
