import { describe, expect, it } from 'vitest';
import type { StoredBill } from './offline-bill-check';
import { waitingTwin } from './same-sale';

/** Jira GRW-798 (FR-9) — the same customer and the same amount within two hours of a bill that still waits here: it is asked about, not sold twice. */
const NOW = Date.parse('2026-12-29T10:30:00.000Z');
const kept = (id: string, body: object, more: Partial<StoredBill> = {}): StoredBill =>
  ({ id, tenantId: 'biz', branch: 'mg', day: null, tokenNo: 5, token: 'A05', takenAt: '2026-12-29T09:00:00.000Z', totalMinor: 60_000, state: 'waiting', newer: false, body: { idempotencyKey: id, location: 'mg', ...body }, ...more }) as StoredBill;
const sale = (who: { id?: string; name?: string | null; phone?: string | null }, more: object = {}) => ({ id: 'new', branch: 'mg', totalMinor: 60_000, now: NOW, who, ...more });
const twin = (bill: StoredBill, now: ReturnType<typeof sale>) => waitingTwin([bill], now)?.token ?? null;

describe('waitingTwin', () => {
  const meena = kept('a', { customerName: 'Meena Rao', customerPhone: '+91 98453 11101' });
  it('the same customer: by who they are on file, by the number however it is typed, or by the name alone', () => {
    expect(twin(kept('a', { customerId: 'c1' }), sale({ id: 'c1', name: 'Meena' }))).toBe('A05');
    expect(twin(meena, sale({ name: 'Meena', phone: '9845311101' }))).toBe('A05');
    expect(twin(meena, sale({ id: 'c1', name: 'Meena', phone: '+919845311101' })), 'on file by now').toBe('A05');
    expect(twin(kept('a', { customerName: ' meena  rao' }), sale({ name: 'Meena Rao', phone: null }))).toBe('A05');
  });
  it('one the server refused is asked about too', () => {
    expect(twin({ ...meena, state: 'refused' }, sale({ phone: '9845311101' }))).toBe('A05');
  });
  it.each([
    ['another number under the same name', sale({ name: 'Meena Rao', phone: '9845311102' })],
    ['another amount', sale({ phone: '9845311101' }, { totalMinor: 60_100 })],
    ['more than two hours later', sale({ phone: '9845311101' }, { now: NOW + 31 * 60_000 })],
    ['another branch', sale({ phone: '9845311101' }, { branch: 'airport' })],
    ['this very bill, sent again', sale({ phone: '9845311101' }, { id: 'a' })],
    ['nobody on the bill', sale({})],
  ])('not for %s', (_what, now) => {
    expect(twin(meena, now)).toBeNull();
  });
  it('nobody on either: two bills of one amount are two customers', () => {
    expect(twin(kept('a', {}), sale({}))).toBeNull();
  });
});
