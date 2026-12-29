import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nextPackage, packageLines, packagesBeside, splitComboRupees, totalMinor, withoutOffer, withPackageAmount, type PickedItem } from './NewVisitSheet';
import { itemsOnBill } from '../appointments/new/BillCard';

/**
 * QA 2026-12-29 (F6) — Record payment, "Full" on a phone: a second tap on a package did nothing and said nothing; the same tap at
 * 1440 put a second one on the bill. (F3) — New booking said ₹1,800 for a package and a ₹500 Manicure; payment asked ₹2,300.
 */
const sheet = readFileSync(resolve(__dirname, 'NewVisitSheet.tsx'), 'utf8');
const flow = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
const item = (serviceId: string, minor: number, more: Partial<PickedItem> = {}): PickedItem => ({ serviceId, name: serviceId, durationMin: 30, priceMinor: String(minor), ...more });
const spa = item('Hair Spa', 90_000);
const facial = item('Fruit Facial', 120_000);
const manicure = item('Manicure', 50_000);
const copy = (key: string): PickedItem[] => {
  const shares = splitComboRupees([spa, facial], '180000');
  return [spa, facial].map((s, i) => ({ ...s, paidRupees: shares[i], pkg: { id: 'glow', key, title: 'Glow Package', priceMinor: '180000', typed: '1800' } }));
};

describe('what a booking comes to', () => {
  it('a package and a service beside it are both in the total', () => {
    expect(totalMinor([spa, facial], '180000', [manicure])).toBe('230000');
    expect(totalMinor([spa, facial], '180000')).toBe('180000');
    expect(totalMinor([spa, facial], null, [manicure])).toBe('260000');
    expect(sheet).toContain('const bookTotalMinor = totalMinor(picked, comboActive ? comboPriceMinor : null, extras);');
  });
});

describe('the same package tapped again while taking payment', () => {
  const extras = [...copy('glow#1'), { ...manicure, paidRupees: '500' }, ...copy('glow#2')];

  it('is one more row of the bill, with a price of its own', () => {
    expect(packagesBeside(extras).map((p) => [p.key, p.title, p.legs.length])).toEqual([['glow#1', 'Glow Package', 2], ['glow#2', 'Glow Package', 2]]);
    const cheaper = withPackageAmount(extras, 'glow#2', '1500');
    expect(cheaper.filter((x) => x.pkg?.key === 'glow#2').reduce((n, x) => n + Number(x.paidRupees), 0)).toBeCloseTo(1500);
    expect(cheaper.slice(0, 3)).toEqual(extras.slice(0, 3));
    expect(withPackageAmount(extras, 'glow#1', '').slice(0, 2).map((x) => x.paidRupees)).toEqual(['', '']);
  });
  it('stays a package when the first one is taken off', () => {
    const next = nextPackage(extras)!;
    expect(next.pkg.key).toBe('glow#1');
    expect(next.legs.map((x) => [x.serviceId, x.pkg])).toEqual([['Hair Spa', undefined], ['Fruit Facial', undefined]]);
    expect(next.rest).toHaveLength(3);
    expect(nextPackage([manicure])).toBeNull();
  });
  it('from the search, the Packages chip or the row of chips; each is sent with its package', () => {
    expect(sheet).toContain('if (forPayment && !instead && (comboActive || (picked.length > 0 && !offer.comboPriceMinor))) {');
    expect(sheet).toContain('onClick={() => (on && !forPayment ? removeCombo() : applyCombo(o))}');
    expect(sheet).toMatch(/const extraServices = extras\.map\(\(item\) => \(\{[^}]*\.\.\.\(item\.pkg \? \{ offerId: item\.pkg\.id \} : \{\}\)/);
    expect(sheet.match(/\.\.\.billedLegs\(\),/g)).toHaveLength(2);
  });
});

/**
 * Review, 2026-12-29 — an offer with no price of its own ("2 services") as the second package: checkout refuses one named on an extra
 * (`OfferUnavailableError`), after the visit is saved, and the bill can no longer be changed.
 */
describe('an offer with no price, tapped with something on the bill', () => {
  const offer = { id: 'glow', title: 'Glow Package', comboPriceMinor: '180000' };
  it('adds its services as plain ones, at their own prices, naming no offer', () => {
    const lines = packageLines([spa, facial], { ...offer, comboPriceMinor: null }, 'glow#1');
    expect(lines.map((x) => [x.serviceId, x.paidRupees, x.pkg])).toEqual([['Hair Spa', '900', undefined], ['Fruit Facial', '1200', undefined]]);
    expect(packagesBeside(lines)).toEqual([]);
  });
  it('one with a price is a package still', () => {
    expect(packageLines([spa, facial], offer, 'glow#1')).toEqual(copy('glow#1'));
  });
  it('taken off, it takes one copy of its services: the other copy and a Haircut beside it stay', () => {
    const haircut = item('Haircut', 30_000, { paidRupees: '250' });
    const names = (lines: PickedItem[]) => lines.map((x) => x.serviceId);
    const ids = ['Hair Spa', 'Fruit Facial'];
    expect(names(withoutOffer([spa, facial, haircut, spa, facial], ids))).toEqual(['Hair Spa', 'Fruit Facial', 'Haircut']);
    expect(withoutOffer([spa, facial, haircut], ids)).toEqual([haircut]);
    expect(withoutOffer([spa, facial], ids)).toEqual([]);
    expect(sheet).toMatch(/if \(!comboActive\) \{\s*setPicked\(\[\.\.\.withoutOffer\(picked, combos\.find\(\(o\) => o\.id === offerId\)\?\.serviceIds \?\? \[\]\), \.\.\.extras\]\);\s*return;/);
  });
  it('goes where the bill shows it: beside a package, or among the services when there is none', () => {
    expect(sheet).toMatch(/const lines = packageLines\(items, offer, [^;]*;\s*const add = \(prev: PickedItem\[\]\) => \[\.\.\.prev, \.\.\.lines\];\s*if \(comboActive\) setExtras\(add\);\s*else setPicked\(add\);/);
  });
});

/** QA 2026-12-29 (F9) — "2 on the bill" over one row, a package of two services. */
describe('how many are on the bill', () => {
  it('a package is one, however many services it holds; two of a service are two', () => {
    const line = (serviceId: string, key?: string) => ({ serviceId, name: serviceId, priceMinor: 1, ...(key ? { pkg: { id: 'glow', key, title: 'Glow', priceMinor: 1 } } : {}) });
    expect(itemsOnBill([line('a', 'k1'), line('b', 'k1')])).toBe(1);
    expect(itemsOnBill([line('a', 'k1'), line('b', 'k1'), line('a', 'k2'), line('b', 'k2'), line('a'), line('a')])).toBe(4);
    expect(flow).not.toContain("t('onBill', { count: lines.length })");
    expect(flow.match(/t\('onBill', \{ count: itemsOnBill\(lines\) \}\)/g)).toHaveLength(2);
    expect(sheet).toContain('nv.inThisBill((comboActive ? 1 : picked.length) + itemsOnBill(extras))');
  });
});
