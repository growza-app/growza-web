import { describe, expect, it } from 'vitest';
import type { TraceBatch, TraceSale } from '../../lib/api-types';
import { billOf, csvName, customerOf, groupByProduct, mayExport, mayHold, onShelfOf, saleNotes, telHref, traceInput } from './find-batch-words';

const sale = (over: Partial<TraceSale> = {}): TraceSale => ({
  id: 'l1',
  saleId: 's1',
  batchId: 'b1',
  productId: 'p1',
  variantId: null,
  name: 'Whey protein',
  batchNo: 'B-221',
  expiresOn: '2027-01-31',
  qty: 2,
  back: 0,
  soldAt: '2026-12-01T10:00:00Z',
  billNo: 'ST-4471',
  tokenNo: 12,
  channel: 'counter',
  externalRef: null,
  status: 'paid',
  expired: false,
  held: false,
  customer: { name: 'Ravi Kumar', phone: '+91 98765 43210' },
  customerRemoved: false,
  ...over,
});

const batch = (over: Partial<TraceBatch> = {}): TraceBatch => ({
  id: 'b1',
  productId: 'p1',
  variantId: null,
  locationId: 'l1',
  branch: 'Koramangala',
  name: 'Whey protein',
  size: null,
  batchNo: 'B-221',
  expiresOn: '2027-01-31',
  onShelf: 3,
  heldAt: null,
  heldBy: null,
  productGone: false,
  sources: [],
  ...over,
});

describe('Jira GRW-788 — Find a batch, the plain rules', () => {
  it('Validations — nothing is the empty page, one letter is "Type at least 2 letters", two letters search', () => {
    expect(traceInput('   ')).toEqual({ kind: 'empty' });
    expect(traceInput(' B ')).toEqual({ kind: 'short' });
    expect(traceInput(' B-2 ')).toEqual({ kind: 'search', q: 'B-2' });
    expect(traceInput('x'.repeat(60))).toEqual({ kind: 'search', q: 'x'.repeat(40) });
  });

  it('AC-01 — the bill number first, else the online order, else the token', () => {
    expect(billOf(sale())).toEqual({ kind: 'bill', text: 'ST-4471' });
    expect(billOf(sale({ billNo: null, externalRef: 'OD-77' }))).toEqual({ kind: 'bill', text: 'OD-77' });
    expect(billOf(sale({ billNo: null, externalRef: null }))).toEqual({ kind: 'token', n: 12 });
    expect(billOf(sale({ billNo: null, externalRef: null, tokenNo: null }))).toBeNull();
  });

  it('BR-03 — an erased customer is "Customer removed"; nobody is a walk-in; a role without phones gets a name alone', () => {
    expect(customerOf(sale({ customerRemoved: true, customer: null }))).toEqual({ kind: 'removed' });
    expect(customerOf(sale({ customer: null }))).toEqual({ kind: 'walkIn' });
    expect(customerOf(sale({ customer: { name: 'Ravi Kumar' } }))).toEqual({ kind: 'named', name: 'Ravi Kumar', phone: null });
    expect(customerOf(sale())).toEqual({ kind: 'named', name: 'Ravi Kumar', phone: '+91 98765 43210' });
  });

  it('a phone becomes a dialable link; junk does not', () => {
    expect(telHref('+91 98765 43210')).toBe('tel:+919876543210');
    expect(telHref('98765-43210')).toBe('tel:9876543210');
    expect(telHref('n/a')).toBeNull();
    expect(telHref(null)).toBeNull();
  });

  it('a row says it went while held, after its date, or on a cancelled order', () => {
    expect(saleNotes(sale())).toEqual([]);
    expect(saleNotes(sale({ held: true, expired: true, status: 'cancelled' }))).toEqual(['soldHeld', 'soldExpired', 'cancelled']);
  });

  it('Error handling — one number on two products is both, grouped by product and size, in the order sent', () => {
    const groups = groupByProduct([
      batch(),
      batch({ id: 'b2', productId: 'p2', name: 'Oats' }),
      batch({ id: 'b3', locationId: 'l2', branch: 'HSR', onShelf: 1 }),
      batch({ id: 'b4', variantId: 'v1', size: '1 kg' }),
    ]);
    expect(groups.map((g) => [g.name, g.size, g.batches.map((b) => b.id)])).toEqual([
      ['Whey protein', null, ['b1', 'b3']],
      ['Oats', null, ['b2']],
      ['Whey protein', '1 kg', ['b4']],
    ]);
    expect(onShelfOf(groups[0]!.batches)).toBe(4);
  });

  it('BR-01 / FR-03 — Hold for the owner and a manager; the file for the owner alone', () => {
    expect([null, undefined, 'owner', 'manager', 'receptionist', 'staff'].map((r) => mayHold(r))).toEqual([true, true, true, true, false, false]);
    expect([null, 'owner', 'manager', 'receptionist'].map((r) => mayExport(r))).toEqual([true, true, false, false]);
  });

  it('the file name keeps the number readable and safe', () => {
    expect(csvName('B-221')).toBe('batch-B-221.csv');
    expect(csvName('B/2 21')).toBe('batch-B-2-21.csv');
    expect(csvName('॥')).toBe('batch-batch.csv');
  });
});
