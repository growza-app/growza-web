import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ageOf } from '../pos/pos-helpers';
import { ApiError } from './api';
import type { Appointment } from './api-types';
import type { StoredBill } from './offline-bill-check';
import { appOrderKeptHere, applySteps, copyOf, keptOrderRows, pickupRows, stepAnswer, type PickupStep } from './pickup-store';

/** Jira GRW-809 — what the queue shows with no internet, and what an answer to a kept step means. */
const row = (id: string, o: Partial<Appointment> = {}): Appointment =>
  ({ id, startAt: '2027-01-02T13:30:00.000Z', status: 'completed', channel: 'counter', locationId: 'b1', serviceName: '', paymentPending: true, paymentMode: null, handedOverAt: null, heldByLetter: 'A', customerPhone: '+919811100001', products: [], ...o }) as unknown as Appointment;
const step = (kind: PickupStep['kind'], saleId: string, body: Record<string, unknown> = {}, o: Partial<PickupStep> = {}): PickupStep => ({
  actionId: `${kind}-${saleId}`, saleId, branch: 'b1', tenantId: 't1', kind, takenAt: '2027-01-02T13:55:00.000Z', body, state: 'waiting', ...o,
});
const bill = (id: string, body: Record<string, unknown>, o: Partial<StoredBill> = {}): StoredBill =>
  ({ id, branch: 'b1', token: 'A12', takenAt: '2027-01-02T13:30:00.000Z', totalMinor: 42_000, state: 'waiting', body: { idempotencyKey: id, location: 'b1', ...body }, ...o }) as unknown as StoredBill;

describe('the steps kept on this device', () => {
  it('a payment shows the order paid, by the way it was taken', () => {
    const [paid] = applySteps([row('s1')], [step('settle', 's1', { paymentMode: 'upi' })]);
    expect([paid!.paymentPending, paid!.paymentMode]).toEqual([false, 'upi']);
  });

  it('a handover, and back to the queue', () => {
    const [over] = applySteps([row('s1')], [step('handover', 's1', { handedOver: true })]);
    expect([over!.handedOverAt, over!.handoverKept]).toEqual(['2027-01-02T13:55:00.000Z', true]);
    const [back] = applySteps([over!], [step('handover', 's1', { handedOver: false }, { takenAt: '2027-01-02T14:00:00.000Z' })]);
    expect([back!.handedOverAt, back!.handoverActionAt]).toEqual([null, '2027-01-02T14:00:00.000Z']);
  });

  it('a cancel takes it off, added dishes join it, and a refused step changes nothing', () => {
    expect(applySteps([row('s1')], [step('cancel_bill', 's1')])[0]!.status).toBe('cancelled');
    const added = [{ productId: 'p', name: 'Chai', qty: 1, paidMinor: '2000', priceMinor: '2000' }];
    expect(applySteps([row('s1')], [step('add_items', 's1', {}, { added })])[0]!.products).toHaveLength(1);
    expect(applySteps([row('s1')], [step('settle', 's1', {}, { state: 'refused' })])[0]!.paymentPending).toBe(true);
  });

  it('an order taken with no internet is in the queue under its till token, and once the server has it, only once', () => {
    const kept = bill('k1', { paymentPending: true, products: [{ productId: 'p', qty: 2, paidMinor: 42_000 }], offline: { bill: { lines: [{ name: 'Dosa' }] } } });
    const [shown] = keptOrderRows([kept, bill('paid', { products: [] })], 'b1');
    expect([shown!.id, shown!.offlineToken, shown!.paymentPending, shown!.products![0]!.name]).toEqual(['k1', 'A12', true, 'Dosa']);
    expect(pickupRows([row('k1')], [], [kept], [], 'b1')).toHaveLength(1);
    // Reloaded with no internet: the copy and what was taken here.
    expect(pickupRows(null, [row('s1')], [kept], [step('settle', 'k1', { paymentMode: 'cash' })], 'b1').map((r) => [r.id, r.paymentPending])).toEqual([['s1', true], ['k1', false]]);
  });

  it("the copy is this till's open orders, with no phone number", () => {
    const copy = copyOf([row('mine'), row('other', { heldByLetter: 'B' }), row('done', { paymentPending: false, handedOverAt: 'x' }), row('table', { tableName: 'T1' })], 'b1', 'A');
    expect(copy.map((r) => [r.id, r.customerPhone])).toEqual([['mine', null]]);
  });

  it('the same app number already on this till is known', () => {
    const kept = [bill('k1', { channel: 'swiggy', externalRef: '8841' })];
    expect(appOrderKeptHere(kept, [], 'b1', 'swiggy', ' 8841 ')).toBe(true);
    expect(appOrderKeptHere(kept, [], 'b1', 'zomato', '8841')).toBe(false);
  });
});

describe('what an answer means for a kept step', () => {
  /** As `api.ts` builds one: `code` is the body's `error`; the server's own `code` is only in the body. */
  const answer = (status: number, error?: string, code?: string) => stepAnswer(new ApiError(status, 'x', error, undefined, undefined, { error, ...(code ? { code } : {}) }));
  it('waits for its order, is done when the id is saved already, and is refused only on the server’s word', () => {
    expect(answer(409, 'earlier_action_missing')).toBe('wait');
    expect(answer(409, 'idempotency_key_in_use', 'action_changed')).toBe('done');
    expect(answer(409, 'idempotency_key_in_use', 'action_of_another')).toBe('done');
    expect(answer(409, 'order_not_saved', 'order_not_saved')).toBe('refused');
    expect(answer(401)).toBe('wait');
    expect(answer(503)).toBe('wait');
    expect(answer(404)).toBe('wait');
    expect(answer(400, 'cannot_be_saved')).toBe('refused');
    expect(stepAnswer(new TypeError('offline'))).toBe('wait');
  });
});

describe('review fixes', () => {
  it('R1 — dishes added with no internet are counted once: the till applies the kept steps in one place', () => {
    const added = [{ productId: 'p', name: 'Chai', qty: 1, paidMinor: '2000', priceMinor: '2000' }];
    const [shown] = pickupRows([row('s1')], [], [], [step('add_items', 's1', {}, { added })], 'b1');
    expect(shown!.products).toHaveLength(1);
    // The till writes no step into the rows it read: `pickupRows` would apply it a second time.
    expect(readFileSync(new URL('../pos/PosClient.tsx', import.meta.url), 'utf8')).not.toContain('applySteps');
  });

  it('R3 — a step that waits holds back its own order only; no answer at all stops the round', () => {
    const store = readFileSync(new URL('./pickup-store.ts', import.meta.url), 'utf8');
    expect(store).toContain("if (step.state !== 'waiting' || behind.has(step.saleId)) continue;");
    expect(store).toContain('behind.add(step.saleId);');
    expect(store).toContain('const nothingGoes = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 401 || e.status === 429;');
  });

  it('Q1 — the same app number in another case is the same order', () => {
    expect(appOrderKeptHere([bill('k1', { channel: 'swiggy', externalRef: 'AB12' })], [], 'b1', 'swiggy', 'ab12')).toBe(true);
  });

  it('Q13 — an age is said in minutes, then hours, then days', () => {
    expect([ageOf(59), ageOf(60), ageOf(1448)]).toEqual([{ unit: 'min', n: 59 }, { unit: 'hour', n: 1 }, { unit: 'day', n: 1 }]);
  });
});

describe('review fixes on the screens', () => {
  const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('Q7 — the order page says when dishes were added, it was paid and handed over, and a cancel’s slip and answer', () => {
    const page = src('../orders/[id]/OrderClient.tsx');
    for (const key of ['detail.itemsAdded', 'detail.handedOver', 'detail.slipAt', 'detail.wasCooked', 'detail.notCooked']) expect(page).toContain(key);
  });
  it('J2 — a kitchen card paid later shows its guest, never the staff name', () => {
    expect(src('../kitchen/KitchenClient.tsx')).toContain("const sentBy = forGuest ? (c.guestName ?? null) : sentByOf(c.takenBy);");
  });
  it('Q12 — the add-guest chip is a thumb tall', () => {
    expect(src('../styles/99-pos.css')).toMatch(/\.pos-qcard-add-client \{[^}]*min-height: 2\.75rem;/);
  });
});
