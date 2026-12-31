import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from './api-types';
import { buildDailyTokens, tokenNumbersOf } from '../pos/pos-helpers';
import { orderNumber } from './order-number';
import { billTicket, kotTicket } from './print/ticket';
import type { BillRow } from './offline-bill-check';
import { aBill, anOldBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-716 — the till keeps billing when the internet drops. The store keeps an order on the device under its till's
 * token ("A12", owner 2026-11-16, option B), sends it when the connection is back with its own id as the idempotency key,
 * and clears itself once it is sent (BR-05). An order taken offline is never given a plain number on any screen.
 */
const WHO = { tenantId: 'biz', userId: 'asha', branches: ['mg'], heldTo: null };
const recordCounterSale = vi.fn();
const removeUnsavedBill = vi.fn();
const offlineNotSaved = vi.fn();
/** The bill as the server got it. */
const asGiven = (b: { totalMinor?: number; bill: Record<string, unknown> }) => ({
  totalMinor: b.totalMinor, by: null,
  lines: (b.bill.products as Array<{ productId: string; variantId?: string; qty: number; paidMinor: number }>).map(({ productId, variantId, qty, paidMinor }) => ({ productId, variantId: variantId ?? null, qty, paidMinor })),
});
vi.mock('./api', async () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string,
    ) {
      super(message);
    }
  }
  return { ApiError, api: { recordCounterSale: (...a: unknown[]) => recordCounterSale(...a), removeUnsavedBill: (...a: unknown[]) => removeUnsavedBill(...a), offlineNotSaved: (...a: unknown[]) => offlineNotSaved(...a), registerTill: vi.fn(), meNow: async () => ({ tenant: { id: 'biz' }, member: { userId: 'asha' }, branches: [{ id: 'mg' }], impersonation: null }) } };
});

const WHY = 'Rung up by mistake';
let device: ReturnType<typeof offlineDevice>;
let storage: ReturnType<typeof offlineDevice>['storage'];

beforeEach(() => {
  vi.resetModules();
  device = offlineDevice();
  storage = device.storage;
  recordCounterSale.mockReset();
  removeUnsavedBill.mockReset();
  removeUnsavedBill.mockResolvedValue({ removedAt: 'x', removedBy: 'Owner' });
  offlineNotSaved.mockReset();
  offlineNotSaved.mockImplementation(async (b) => ({ kept: true, removed: false, was: asGiven(b) }));
});
afterEach(() => vi.unstubAllGlobals());

const load = () => import('./offline-till');
/** Kept on this device as the till does it (Jira GRW-796: `offline-bills.ts`), and what the device holds. */
const keep = async (id: string, branch = 'mg', takenAt = '2026-11-16T10:00:00.000Z') => expect(await (await import('./offline-bills')).keep(aBill(id, { branch, takenAt }))).toMatchObject({ ok: true });
const holds = () => device.idb.rows<BillRow>('bills').map(({ id, state }) => `${id} ${state}`);

/* QA, 30 Dec 2026 — "Main Road" stayed on the phone after signing out, and after the bill it was kept for was sent. */
it('the name of a branch goes with the last of its bills', async () => {
  const till = await load();
  const bills = await import('./offline-bills');
  await keep('a', 'mg', '2026-11-16T10:00:00.000Z');
  await keep('b', 'mg', '2026-11-16T10:01:00.000Z');
  for (const [branch, name] of [['mg', 'Main Road'], ['old', 'Old Market']] as const) bills.keepBranchName(branch, name);
  const names = async () => {
    bills.dropBranchNames(await bills.list());
    return ['mg', 'old'].map(till.tillBranchName);
  };
  recordCounterSale.mockResolvedValueOnce({ appointmentId: 's' }).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await till.sendOfflineOrders(WHO);
  expect([holds(), await names()]).toEqual([['b waiting'], ['Main Road', null]]);
  bills.dropBranchNames({ bills: [], problem: 'storage' });
  expect(till.tillBranchName('mg'), 'the bills could not be read').toBe('Main Road');
  recordCounterSale.mockResolvedValue({ appointmentId: 's' });
  await till.sendOfflineOrders(WHO, true);
  expect([holds(), await names()]).toEqual([[], [null, null]]);
});

describe('BR-03 — the till’s own tokens', () => {
  it('"A01", "A12", "B07": the letter and the count, two digits at least', async () => {
    const { offlineTokenOf } = await import('./offline-bill-check');
    expect([offlineTokenOf('A', 1), offlineTokenOf('A', 12), offlineTokenOf('B', 7), offlineTokenOf('C', 123), offlineTokenOf('AB', 3)]).toEqual(['A01', 'A12', 'B07', 'C123', 'AB03']);
  });

  it('a letter that is not one letter is not trusted', async () => {
    const { tillLetter } = await load();
    storage.setItem('growza.till.letter.mg', 'ABC');
    expect(tillLetter('mg')).toBeNull();
    // After Z, two letters: a branch never runs out of tills.
    storage.setItem('growza.till.letter.mg', 'AB');
    expect(tillLetter('mg')).toBe('AB');
    storage.setItem('growza.till.letter.mg', 'C');
    expect(tillLetter('mg')).toBe('C');
  });
});

describe('only what never reached the server is taken offline', () => {
  it('a failed connection or a proxy with the API away: yes. Any answer about the order itself: never', async () => {
    const { neverArrived } = await load();
    const { ApiError } = await import('./api');
    expect(neverArrived(new TypeError('Failed to fetch'))).toBe(true);
    for (const s of [502, 503, 504]) expect(neverArrived(new ApiError(s, 'down'))).toBe(true);
    for (const s of [400, 401, 403, 404, 409, 500]) expect(neverArrived(new ApiError(s, 'no'))).toBe(false);
    expect(neverArrived(new Error('other'))).toBe(false);
    // Jira GRW-797 (FR-5) — no answer within the till's limit: kept, under the same key.
    const { AnswerTooLateError } = await import('./answer-limit');
    expect(neverArrived(new AnswerTooLateError())).toBe(true);
  });

  it('noAnswer: the bill may be saved — the network, a wait that ran out, any 5xx; never a refusal', async () => {
    const { noAnswer } = await load();
    const { ApiError } = await import('./api');
    for (const e of [new TypeError('Failed to fetch'), new DOMException('timed out', 'TimeoutError'), new SyntaxError('half an answer')]) expect(noAnswer(e)).toBe(true);
    for (const s of [408, 500, 502, 503, 504]) expect(noAnswer(new ApiError(s, 'down')), String(s)).toBe(true);
    for (const s of [400, 401, 403, 404, 409, 429]) expect(noAnswer(new ApiError(s, 'no')), String(s)).toBe(false);
  });

  it('lostAfter: the words "may already be saved" stay through what says nothing of the first send, and go when the server has answered the key', async () => {
    const { lostAfter } = await load();
    const { ApiError } = await import('./api');
    const sent = { key: 'k1', words: 'noAnswer' as const };
    const down = new TypeError('Failed to fetch');
    expect(lostAfter(null, sent, down, false)).toEqual(sent);
    expect(lostAfter(null, sent, new ApiError(500, 'down'), true), 'an answer came, so it was sent').toEqual(sent);
    expect(lostAfter(null, sent, down, true), 'known offline: it never left').toBeNull();
    expect(lostAfter(sent, sent, down, true)).toEqual(sent);
    for (const s of [400, 401, 403, 429]) {
      expect(lostAfter(sent, sent, new ApiError(s, 'no'), false), String(s)).toEqual(sent);
      expect(lostAfter(null, sent, new ApiError(s, 'no'), false), String(s)).toBeNull();
    }
    expect(lostAfter(sent, sent, new ApiError(409, 'no', 'idempotency_key_in_use'), false)).toBeNull();
    expect(lostAfter(sent, sent, new ApiError(409, 'no', 'already_settled'), false), 'a booking’s: paid').toBeNull();
  });
});

describe('AC-02 · AC-03 · BR-05 — sent when back, once, and nothing left behind', () => {
  it('sends oldest first, each with its own id; the storage is empty after', async () => {
    const store = await load();
    await keep('b', 'mg', '2026-11-16T10:05:00.000Z');
    await keep('a', 'mg', '2026-11-16T10:00:00.000Z');
    recordCounterSale.mockResolvedValue({ appointmentId: 's' });
    await store.sendOfflineOrders(WHO);
    expect(recordCounterSale.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey)).toEqual(['a', 'b']);
    expect(holds()).toEqual([]);
  });

  it('the connection drops halfway: what was sent is gone, the rest waits, and a later send finishes it', async () => {
    const store = await load();
    await keep('a', 'mg', '2026-11-16T10:00:00.000Z');
    await keep('b', 'mg', '2026-11-16T10:01:00.000Z');
    recordCounterSale.mockResolvedValueOnce({ appointmentId: 's' }).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await store.sendOfflineOrders(WHO);
    expect(holds()).toEqual(['b waiting']);
    recordCounterSale.mockResolvedValue({ appointmentId: 's' });
    await store.sendOfflineOrders(WHO);
    expect(holds()).toEqual([]);
  });

  it('a refusal keeps the order, marked with the server’s reason — never dropped; Retry sends it again', async () => {
    const store = await load();
    const { ApiError } = await import('./api');
    await keep('a');
    recordCounterSale.mockRejectedValueOnce(new ApiError(409, 'This till was not set up for billing offline at this branch.', 'till_unknown'));
    await store.sendOfflineOrders(WHO);
    expect(device.idb.rows('bills')[0]).toMatchObject({ state: 'refused', reason: 'This till was not set up for billing offline at this branch.' });
    recordCounterSale.mockResolvedValue({ appointmentId: 's' });
    await store.retryOfflineOrder('a', WHO);
    expect(holds()).toEqual([]);
  });

  it('signed out while offline (401): it waits for the next sign-in, it is not marked failed', async () => {
    const store = await load();
    const { ApiError } = await import('./api');
    await keep('a');
    recordCounterSale.mockRejectedValueOnce(new ApiError(401, 'Sign in'));
    await store.sendOfflineOrders(WHO);
    expect(holds()).toEqual(['a waiting']);
  });

  it('nobody answered in time: it waits and is sent again, it is not marked failed', async () => {
    const store = await load();
    await keep('a');
    recordCounterSale.mockRejectedValueOnce(new Error('No answer in time'));
    await store.sendOfflineOrders(WHO);
    expect(holds()).toEqual(['a waiting']);
  });

  it('only this business’s are sent: another’s waiting order on a shared phone stays where it is', async () => {
    const store = await load();
    await (await import('./offline-bills')).keep(aBill('a', { branch: 'theirs', tenantId: 'other-business' }));
    recordCounterSale.mockResolvedValue({ appointmentId: 's' });
    await store.sendOfflineOrders(WHO);
    expect(recordCounterSale).not.toHaveBeenCalled();
    expect(holds()).toEqual(['a waiting']);
  });

  it('storage blocked (a private window): no letter, so nothing is taken offline, and nothing breaks', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: blocked, setItem: blocked, removeItem: blocked } });
    const store = await load();
    expect(store.tillLetter('mg')).toBeNull();
    expect(store.deviceKey()).toBeNull();
  });
});

const row = (id: string, startAt: string, extra: Partial<Appointment>): Appointment =>
  ({
    id, startAt, endAt: startAt, status: 'completed', createdVia: 'dashboard', channel: 'counter', customerName: 'Meena', customerPhone: null,
    serviceId: null, serviceName: '', priceMinor: null, paidAmountMinor: null, paymentMode: 'cash', providerId: null, providerName: null,
    bookingGroupId: null, offerTitle: null, comboPriceMinor: null, locationId: 'loc-1', bookedAhead: false, movedTo: null, reminderSent: false,
    customerIsNew: false, products: [{ id: `vp-${id}`, productId: 'p-1', name: 'Masala Dosa', priceMinor: '12000', qty: 1, paidMinor: '12000', returnedQty: 0, returnedMinor: '0' }],
    payments: [], refunds: [], ...extra,
  }) as Appointment;

describe('the loopholes (owner, 2026-11-17)', () => {
  it('L2 — the server already had it as #12: the till says "A01 is #12" until OK is tapped', async () => {
    const m = await load();
    await keep('o1');
    recordCounterSale.mockResolvedValueOnce({ appointmentId: 'sale-1', tokenNo: 12, offlineToken: null });
    await m.sendOfflineOrders(WHO);
    expect(device.idb.rows('notices')).toEqual([{ id: 'o1', branch: 'mg', tenantId: 'biz', was: 'A01', now: '#12', saleId: 'sale-1' }]);
    await m.dismissRenumbered('o1');
    expect(device.idb.rows('notices')).toEqual([]);
  });

  it('L2 — sent and recorded as A01: no notice', async () => {
    const m = await load();
    await keep('o2');
    recordCounterSale.mockResolvedValueOnce({ appointmentId: 'sale-2', tokenNo: null, offlineToken: 'A01' });
    await m.sendOfflineOrders(WHO);
    expect(device.idb.rows('notices')).toEqual([]);
  });

  it('L3 — a refused order can be removed; one still waiting to send never can', async () => {
    const m = await load();
    await keep('o3', 'mg', '2026-11-16T09:00:00.000Z');
    await keep('o4', 'other');
    const { ApiError } = await import('./api');
    recordCounterSale.mockRejectedValueOnce(new ApiError(400, 'That price changed', 'invalid_request'));
    await m.sendOfflineOrders(WHO);
    await m.removeOfflineOrder('o4', WHY, true);
    expect(removeUnsavedBill).not.toHaveBeenCalled();
    await m.removeOfflineOrder('o3', WHY, true);
    expect(holds()).toEqual(['o4 waiting']);
  });

  describe('Jira GRW-798, D4 — the server writes down who removed it and why, before it leaves this device', () => {
    const refused = async () => {
      const m = await load();
      const { ApiError } = await import('./api');
      await keep('o3');
      recordCounterSale.mockRejectedValueOnce(new ApiError(400, 'That price changed', 'invalid_request'));
      await m.sendOfflineOrders(WHO);
      return { m, ApiError };
    };
    it('it is given the reason, this device, and the bill whole', async () => {
      const { m } = await refused();
      expect(await m.removeOfflineOrder('o3', WHY, true)).toEqual({ gone: true });
      expect(removeUnsavedBill).toHaveBeenCalledWith('o3', { reason: WHY, deviceKey: expect.any(String), copy: expect.objectContaining({ location: 'mg', token: 'A01', totalMinor: expect.any(Number), reason: 'invalid_request', bill: expect.objectContaining({ idempotencyKey: 'o3' }) }) });
      expect(holds()).toEqual([]);
    });
    it.each<[string, number, string]>([['the server refuses', 403, 'forbidden'], ['the server failed', 500, 'internal_error'], ['signed out', 401, 'unauthorized']])('%s: it stays, and what the server said is said', async (_name, status, code) => {
      const { m, ApiError } = await refused();
      removeUnsavedBill.mockRejectedValue(new ApiError(status, 'The words of the server', code));
      expect(await m.removeOfflineOrder('o3', WHY, true)).toEqual({ gone: false, why: status < 500 ? 'The words of the server' : null });
      expect(holds()).toEqual(['o3 refused']);
    });
    it('no internet: it stays', async () => {
      const { m } = await refused();
      removeUnsavedBill.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await m.removeOfflineOrder('o3', WHY, true)).toEqual({ gone: false, why: null });
      expect(holds()).toEqual(['o3 refused']);
    });
    it('a manager: the server is given the bill first, and removes the one it has, so none goes that the owner does not see', async () => {
      const { m } = await refused();
      expect(await m.removeOfflineOrder('o3', WHY, false)).toEqual({ gone: true });
      expect(offlineNotSaved).toHaveBeenCalledWith(expect.objectContaining({ key: 'o3', location: 'mg', bill: expect.objectContaining({ idempotencyKey: 'o3' }) }));
      expect(removeUnsavedBill).toHaveBeenCalledWith('o3', { reason: WHY, deviceKey: expect.any(String) });
      expect(offlineNotSaved.mock.invocationCallOrder[0]!).toBeLessThan(removeUnsavedBill.mock.invocationCallOrder[0]!);
    });
    it('a manager who sent it now: it is the owner’s, and the till asks from then on whether they removed it', async () => {
      const { m, ApiError } = await refused();
      removeUnsavedBill.mockRejectedValue(new ApiError(403, 'You took or sent this bill.', 'own_bill'));
      expect(await m.removeOfflineOrder('o3', WHY, false)).toEqual({ gone: false, why: null, words: 'ownerRemoves' });
      expect(device.idb.rows<BillRow>('bills')[0]).toMatchObject({ state: 'refused', code: 'cannot_be_saved', reason: 'That price changed' });
    });
    it('a manager, and the server does not take it: its words, and nothing is removed', async () => {
      const { m, ApiError } = await refused();
      offlineNotSaved.mockRejectedValue(new ApiError(403, 'This till was not set up at this branch.', 'till_unknown'));
      expect(await m.removeOfflineOrder('o3', WHY, false)).toEqual({ gone: false, why: 'This till was not set up at this branch.' });
      offlineNotSaved.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await m.removeOfflineOrder('o3', WHY, false)).toEqual({ gone: false, why: null });
      expect(removeUnsavedBill).not.toHaveBeenCalled();
      expect(holds()).toEqual(['o3 refused']);
    });
    it('a manager, and the server has another bill under that number: this one stays', async () => {
      const { m } = await refused();
      offlineNotSaved.mockImplementation(async (b) => ({ kept: true, removed: true, was: { ...asGiven(b), totalMinor: 100 } }));
      expect(await m.removeOfflineOrder('o3', WHY, false)).toEqual({ gone: false, why: null, words: 'otherRemoved' });
      expect(removeUnsavedBill).not.toHaveBeenCalled();
      expect(holds()).toEqual(['o3 refused']);
    });
    it('it is saved already: the sale stands, and only the copy here goes', async () => {
      const { m, ApiError } = await refused();
      removeUnsavedBill.mockRejectedValue(new ApiError(409, 'This bill is saved.', 'already_saved'));
      expect(await m.removeOfflineOrder('o3', WHY, true)).toEqual({ gone: true, savedAs: null });
      expect(holds()).toEqual([]);
    });
  });

  // Review 2026-12-29 — its key already holds a sale (saved, its answer lost, then changed and kept offline): "bill it again" sold it twice.
  it('refused as changed: the order keeps that code, and the bar offers no Retry, says it is saved already, and asks so before Remove', async () => {
    const m = await load();
    const { ApiError } = await import('./api');
    await keep('o5');
    recordCounterSale.mockRejectedValueOnce(new ApiError(409, 'Then clear this bill and reload the page.', 'idempotency_key_in_use'));
    await m.sendOfflineOrders(WHO);
    expect(device.idb.rows('bills')[0]).toMatchObject({ state: 'refused', code: 'idempotency_key_in_use' });
    const bar = readFileSync(path.join(__dirname, '../components/OfflineTillBar.tsx'), 'utf8');
    expect(bar).toContain("const savedBefore = (i: StoredBill) => i.code === 'idempotency_key_in_use';");
    expect(bar).toContain('{why(i)}');
    expect(bar).toContain("(i.savedAs ? t('alreadySaved', { no: i.savedAs }) : savedBefore(i) ? t('changedSaved', { menu: salesMenu }) : i.code === 'bill_removed' ? t('otherRemoved') : i.reason || t('failedUnknown'))");
    expect(bar).toMatch(/\{savedBefore\(i\) \? null : \(\s*<button [^\n]*retryOfflineOrder/);
    expect(bar).toMatch(/savedBefore\(removing\) \? t\('removeSavedBody', \{ menu: salesMenu \}\) : t\('removeBody'/);
    for (const lang of ['en', 'hi']) {
      const { offline } = (JSON.parse(readFileSync(path.join(__dirname, `../../../messages/${lang}.json`), 'utf8')) as { payFlow: { offline: Record<string, string> } }).payFlow;
      for (const k of ['changedSaved', 'removeSavedBody']) {
        expect(offline[k], lang).toContain('{menu}');
        expect(offline[k], lang).not.toMatch(/reload|clear this|not recorded|bill it again|पेज फिर से|दर्ज नहीं/);
      }
    }
  });

  it('L1 — the till asks before the tab closes while anything waits, and says to keep the browser', () => {
    const src = readFileSync(path.join(__dirname, 'offline-till.ts'), 'utf8');
    expect(src).toMatch(/if \(!waiting\) return;\s*const ask = \(e: BeforeUnloadEvent\)/);
    const bar = readFileSync(path.join(__dirname, '../components/OfflineTillBar.tsx'), 'utf8');
    expect(bar).toContain("{waiting > 0 ? <span className=\"otb-keep\">{t('keepBrowser')}</span> : null}");
  });
});

describe('Jira GRW-796 — what is sent from the store', () => {
  it('AC-6 — 4 good bills and 1 damaged: the 4 are sent, the other is counted', async () => {
    const m = await load();
    storage.setItem('growza.till.offline.v1', JSON.stringify([1, 2, { id: 'bad', branch: 'mg' }, 3, 4].map((n) => (typeof n === 'number' ? anOldBill(`g${n}`, n) : n))));
    const store = await import('./offline-bills');
    await store.moveOldBills();
    recordCounterSale.mockResolvedValue({ appointmentId: 's', tokenNo: null });
    await m.sendOfflineOrders(WHO);
    expect(recordCounterSale.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4].map((n) => anOldBill(`g${n}`, n).body));
    expect(await store.list()).toMatchObject({ bills: [], damaged: [{ branch: 'mg' }] });
  });

  it('a bill kept by a newer app waits: this one does not know how to send it', async () => {
    const m = await load();
    await keep('a');
    device.idb.poke('bills', { ...device.idb.rows<BillRow>('bills')[0]!, json: '{"v":2,"body":{}}' });
    await m.sendOfflineOrders(WHO);
    expect(recordCounterSale).not.toHaveBeenCalled();
    expect(holds()).toEqual(['a waiting']);
  });

  const asked = () => recordCounterSale.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
  const three = async () => {
    for (const [i, id] of ['a', 'b', 'c'].entries()) await keep(id, 'mg', `2026-11-16T10:0${i}:00.000Z`);
  };
  const listed = async () => (await (await import('./offline-bills')).list()).bills.map((b) => `${b.id} ${b.state}`);
  const OLD = 'growza.till.offline.v1';

  it.each([
    ['nothing new is taken: the phone is full', () => (device.idb.faults.put = '*'), []],
    ['nothing at all is written', () => (device.idb.faults.commit = true), ['a waiting', 'b waiting', 'c waiting']],
  ])('three bills, and %s: all three are sent, once each, and are not listed', async (_name, fail, left) => {
    const m = await load();
    await three();
    recordCounterSale.mockImplementation(async (b: { idempotencyKey: string }) => ({ appointmentId: `s-${b.idempotencyKey}`, tokenNo: 7, offlineToken: null }));
    fail();
    await m.sendOfflineOrders(WHO);
    await m.sendOfflineOrders(WHO);
    expect(asked()).toEqual(['a', 'b', 'c']);
    expect(holds()).toEqual(left);
    expect(await listed()).toEqual([]);
    const store = await import('./offline-bills');
    expect((await store.list()).notices.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    Object.assign(device.idb.faults, { put: null, commit: false });
    await m.sendOfflineOrders(WHO);
    expect(asked()).toHaveLength(3);
    expect(holds()).toEqual([]);
    expect(device.idb.rows('gone')).toHaveLength(3);
    expect((await store.list()).again).toBe(false);
  });

  it('the first is refused and the phone cannot write it down: the others are sent, it is shown as refused, and is not sent again', async () => {
    const m = await load();
    const { ApiError } = await import('./api');
    await three();
    recordCounterSale.mockRejectedValueOnce(new ApiError(400, 'That price changed', 'invalid_request')).mockResolvedValue({ appointmentId: 's' });
    device.idb.faults.put = '*';
    await m.sendOfflineOrders(WHO);
    await m.sendOfflineOrders(WHO);
    expect(asked()).toEqual(['a', 'b', 'c']);
    expect(await listed()).toEqual(['a refused']);
    // Remove needs the store: it says so, and the order stays.
    expect(await m.removeOfflineOrder('a', WHY, true)).toEqual({ gone: false, why: null, phone: true });
    expect(await listed()).toEqual(['a refused']);
    // Retry goes by this tab.
    await m.retryOfflineOrder('a', WHO);
    expect(asked()).toEqual(['a', 'b', 'c', 'a']);
    expect(await listed()).toEqual([]);
  });

  it('Remove, once the phone has space: gone', async () => {
    const m = await load();
    const { ApiError } = await import('./api');
    await keep('a');
    recordCounterSale.mockRejectedValueOnce(new ApiError(400, 'That price changed', 'invalid_request'));
    await m.sendOfflineOrders(WHO);
    device.idb.faults.commit = true;
    expect(await m.removeOfflineOrder('a', WHY, true)).toEqual({ gone: false, why: null, phone: true });
    device.idb.faults.commit = false;
    expect(await m.removeOfflineOrder('a', WHY, true)).toEqual({ gone: true });
    expect(await listed()).toEqual([]);
  });

  describe.each([
    ['the phone is full', () => (device.idb.faults.put = '*')],
    ['the store is blocked', () => (device.idb.faults.open = 'blocked')],
  ])('the old list cannot be moved: %s', (_name, fail) => {
    const old = [anOldBill('o1', 1), { id: 'bad', branch: 'mg' }, anOldBill('o2', 2), anOldBill('o3', 3)];
    beforeEach(() => {
      storage.setItem(OLD, JSON.stringify(old));
      fail();
    });

    it('its bills are sent from there, once; the one refused stays with its reason, the one that cannot be read is kept', async () => {
      const m = await load();
      const { ApiError } = await import('./api');
      recordCounterSale.mockResolvedValueOnce({ appointmentId: 's' }).mockRejectedValueOnce(new ApiError(400, 'That price changed', 'invalid_request')).mockResolvedValue({ appointmentId: 's' });
      await m.sendOfflineOrders(WHO);
      await m.sendOfflineOrders(WHO);
      expect(asked()).toEqual(['o1', 'o2', 'o3']);
      expect(await listed()).toEqual(['o2 refused']);
      expect(JSON.parse(storage.getItem(OLD)!)).toEqual([{ id: 'bad', branch: 'mg' }, { ...anOldBill('o2', 2), state: 'failed', reason: 'That price changed', code: 'invalid_request' }]);
    });

    it('sent, written again by an older tab, and then the move works: not one comes back or is sent twice', async () => {
      const m = await load();
      recordCounterSale.mockResolvedValue({ appointmentId: 's' });
      await m.sendOfflineOrders(WHO);
      storage.setItem(OLD, JSON.stringify(old));
      await m.sendOfflineOrders(WHO);
      Object.assign(device.idb.faults, { put: null, open: null });
      await m.sendOfflineOrders(WHO);
      storage.setItem(OLD, JSON.stringify(old));
      await m.sendOfflineOrders(WHO);
      expect(asked()).toEqual(['o1', 'o2', 'o3']);
      expect(await listed()).toEqual([]);
      expect(holds()).toEqual([]);
      expect(storage.getItem(OLD)).toBeNull();
      expect(device.idb.rows('damaged')).toHaveLength(1);
    });
  });

  it.each([
    ['sent by another tab', { drop: true }],
    ['refused in another tab', { state: 'refused' }],
  ])('%s while an earlier one was being sent: it is read again, and not sent', async (_name, now) => {
    const m = await load();
    await three();
    recordCounterSale.mockImplementationOnce(async () => {
      const b = device.idb.rows<BillRow>('bills').find((r) => r.id === 'b')!;
      if ('drop' in now) device.idb.disk.tables.get('bills')!.rows.delete(JSON.stringify(['b']));
      else device.idb.poke('bills', { ...b, ...now });
      return { appointmentId: 's' };
    });
    recordCounterSale.mockResolvedValue({ appointmentId: 's' });
    await m.sendOfflineOrders(WHO);
    expect(asked()).toEqual(['a', 'c']);
  });
});

describe('an order taken offline is never given a plain number', () => {
  it('the Queue calls it A01, and the server’s next #02 is not taken by it', () => {
    const now = Date.parse('2026-11-16T10:30:00Z');
    const tokens = buildDailyTokens(
      [row('s1', '2026-11-16T10:00:00Z', { tokenNo: 1 }), row('s2', '2026-11-16T10:05:00Z', { tokenNo: null, offlineToken: 'A01' }), row('s3', '2026-11-16T10:10:00Z', { tokenNo: null })],
      'loc-1',
      {},
      now,
    );
    expect(tokens.map((t) => t.tokenLabel)).toEqual(['#01', 'A01', '#02']);
  });

  it('Home’s numbering skips it too', () => {
    const map = tokenNumbersOf(
      [
        { id: 'a', soldAt: '2026-11-16T10:00:00Z', tokenNo: 1 },
        { id: 'b', soldAt: '2026-11-16T10:05:00Z', tokenNo: null, offlineToken: 'B03' },
        { id: 'c', soldAt: '2026-11-16T10:10:00Z', tokenNo: null },
      ],
      () => true,
    );
    expect(map.has('b')).toBe(false);
    expect(map.get('c')).toBe(2);
  });

  it('the Orders list and the order page name it by its till’s token', () => {
    expect(orderNumber({ code: '2c26f314', tokenNo: null, offlineToken: 'A12' })).toBe('A12');
    expect(orderNumber({ code: '2c26f314', tokenNo: 8 })).toBe('#08');
  });
});

describe('the slip and the receipt printed offline', () => {
  const kotCopy = { title: 'KOT', added: 'ADDED', cancelled: 'CANCELLED', packed: 'PACK', reprint: 'REPRINT', kotNo: (n: number) => `KOT ${n}`, token: (n: number | string) => `Token ${n}`, items: (n: number) => `${n} items` };
  it('the kitchen slip says A12 and has no kitchen number yet', () => {
    const text = kotTicket({ number: 0, kind: 'new', tokenNo: null, offlineToken: 'A12', destination: 'TAKEAWAY', when: '16 Nov, 3:05 pm', items: [{ name: 'Masala Dosa', qty: 2 }] }, kotCopy)
      .lines.map((l) => ('text' in l ? l.text : 'left' in l ? `${l.left}|${l.right}` : ''))
      .join('\n');
    expect(text).toContain('Token A12');
    expect(text).not.toContain('KOT 0');
  });

  it('the receipt says A12, no bill number, and that the number comes when back online', () => {
    const lines = billTicket(
      {
        businessName: 'Brew Haven', docTitle: 'Receipt', customerName: 'Meena', when: '16/11/26 15:05', orderLabel: null, cashier: 'Pooja', number: null,
        tokenNo: null, offlineToken: 'A12', numberLater: 'Bill number is given when you are back online',
        items: [{ name: 'Masala Dosa', qty: 2, price: '120.00', amount: '240.00' }], totalQty: 2, subTotal: '240.00', adjustments: [], roundOff: null, grandTotal: '₹240.00', paidBy: 'Paid by Cash',
      },
      { reprint: 'R', phone: (v) => v, gstin: (v) => v, fssai: (v) => v, name: (v) => `Name: ${v}`, date: (v) => v, cashier: (v) => v, billNo: (v) => `Bill No: ${v}`, token: (n) => `Token ${n}`, colItem: 'Item', colQty: 'Qty', colPrice: 'Price', colAmount: 'Amt', totalQty: (n) => `${n}`, subTotal: 'Sub', roundOff: 'RO', grandTotal: 'Total', thanks: 'Thanks' },
    ).lines.map((l) => ('text' in l ? l.text : 'right' in l ? `${l.left}|${l.right}` : ''));
    expect(lines).toContain('Token A12');
    expect(lines).toContain('Bill number is given when you are back online');
    expect(lines.join('\n')).not.toContain('Bill No:');
  });
});

describe('UX — plain words, both languages', () => {
  const en = JSON.parse(readFileSync(path.resolve(__dirname, '../../../messages/en.json'), 'utf8'));
  const hi = JSON.parse(readFileSync(path.resolve(__dirname, '../../../messages/hi.json'), 'utf8'));
  it('every offline line is in English and Hindi, and none says KOT, sync or idempotent', () => {
    const keys = Object.keys(en.payFlow.offline);
    expect(Object.keys(hi.payFlow.offline).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      expect(String(hi.payFlow.offline[k]).trim(), k).not.toBe('');
      expect(String(en.payFlow.offline[k])).not.toMatch(/\bKOT\b|sync|idempoten/i);
    }
    expect(en.payFlow.offline.offlineWaiting).toContain('waiting to send');
  });
  it('Jira GRW-796 — the three texts of the story, word for word', () => {
    expect([en, hi].map((m) => [m.payFlow.offline.writeFailed, m.payFlow.offline.lowSpace, m.payFlow.offline.mayClear])).toEqual([
      ['This phone could not save the bill. Do not close this page. Connect to the internet, or free some space and tap again.', 'This phone is almost full. Free some space so bills can be kept.', 'Your browser may clear waiting bills. Add Growza to the home screen.'],
      ['इस फ़ोन में बिल सेव नहीं हुआ। यह पेज बंद मत करें। इंटरनेट चालू करें, या थोड़ी जगह खाली करके फिर दबाएँ।', 'फ़ोन में जगह कम है। बिल रखने के लिए थोड़ी जगह खाली करें।', 'ब्राउज़र रुके हुए बिल हटा सकता है। Growza को होम स्क्रीन पर जोड़ें।'],
    ]);
  });
  it('Jira GRW-796 — the bar: the total that waits, how many need help, and each state in words beside its icon', () => {
    const bar = readFileSync(path.join(__dirname, '../components/OfflineTillBar.tsx'), 'utf8');
    expect(bar).toContain("t('offlineWaiting', { n: waiting, total: formatMoney(");
    expect(bar).toContain('const needHelp = failed.length + damaged;');
    // Old bills that could not be moved, and a Remove that failed, are said.
    expect(bar).toContain("till.problem ? t('storageProblem') : till.unmoved ? t('unmoved') : null,");
    expect(bar).toContain("done.phone ? t('removeFailed') : (done.why ?? t(done.words ?? 'removeNoAnswer'))");
    // Only while a bill waits; and a till online with nothing to say draws nothing, as before.
    expect(bar).toContain("waiting > 0 && till.mayClear ? t('mayClear') : null,");
    expect(bar).toContain('if (!open && online && prices === null && waiting === 0 && needHelp === 0 && renamed.length === 0 && warnings.length === 0 && elsewhere === 0) return null;');
  });
});
