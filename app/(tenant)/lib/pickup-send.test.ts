import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';
import { keepStep, syncPickups, type PickupStep } from './pickup-store';

/** Jira GRW-809 — the sending itself, run: this device's store is a stand-in IndexedDB, the server's answers are the API's. */
const held = new Map<string, { steps: PickupStep[] }>();
const later = (run: () => void) => void setTimeout(run, 0);
const request = <T>(result: () => T) => {
  const ask: { result?: T; onsuccess?: () => void } = {};
  queueMicrotask(() => {
    ask.result = result();
    ask.onsuccess?.();
  });
  return ask;
};
const db = {
  createObjectStore: () => undefined,
  transaction: () => {
    const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({
        get: (key: string) => request(() => structuredClone(held.get(key))),
        getAll: () => request(() => structuredClone([...held.values()])),
        put: (row: { key: string; steps: PickupStep[] }) => void held.set(row.key, structuredClone(row)),
      }),
    };
    later(() => later(() => tx.oncomplete?.()));
    return tx;
  },
};

const TILL = '11111111-1111-4111-8111-111111111111';
const who = { tenantId: 't1', heldTo: null };
const keep = (saleId: string, kind: PickupStep['kind'], o: Partial<PickupStep> = {}) =>
  keepStep({ actionId: `${kind}-${saleId}-${o.takenAt ?? ''}`, saleId, branch: 'b1', tenantId: 't1', kind, takenAt: '2027-01-02T13:55:00.000Z', body: { handedOver: true }, ...o });
const waiting = () => held.get('t1|b1')!.steps.map((s) => [s.saleId, s.kind, s.state]);
/** As `api.ts` throws it. */
const refusal = (status: number, error: string) => new ApiError(status, error, error, undefined, undefined, { error });

beforeEach(() => {
  held.clear();
  vi.stubGlobal('indexedDB', { open: () => Object.assign(request(() => db), {}) });
  vi.stubGlobal('window', { localStorage: { getItem: () => TILL, setItem: () => undefined }, dispatchEvent: () => true });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sending the kept steps', () => {
  it('R3 — an order that waits holds its own later steps only: another order’s step goes through', async () => {
    const send = vi.spyOn(api, 'pickupStep').mockImplementation(async (body) => {
      if (body.settleSaleId === 's1') throw refusal(409, 'earlier_action_missing');
      return {};
    });
    await keep('s1', 'settle', { body: { settleSaleId: 's1' } });
    await keep('s1', 'add_items', { body: { addToSaleId: 's1' } });
    await keep('s2', 'settle', { body: { settleSaleId: 's2' } });
    await syncPickups(who);
    expect(send.mock.calls.map(([b]) => b.settleSaleId ?? b.addToSaleId)).toEqual(['s1', 's2']);
    expect(waiting()).toEqual([['s1', 'settle', 'waiting'], ['s1', 'add_items', 'waiting']]);
  });

  /** The server's rule: `offline` is for a till of the branch, and this browser is none. */
  const noTill = () =>
    vi.spyOn(api, 'handOver').mockImplementation(async (saleId, input) => {
      if (input.offline) throw refusal(404, 'Order not found');
      return { saleId, handedOverAt: input.takenAt };
    });

  it('a handover tapped online is sent as online: a browser that is no till hands the order over', async () => {
    const send = noTill();
    await keep('s1', 'handover');
    await syncPickups(who);
    expect(send.mock.calls.map(([, b]) => b.offline)).toEqual([undefined]);
    expect(waiting()).toEqual([]);
  });

  it('a handover tapped with no internet on such a browser is sent again as online', async () => {
    const send = noTill();
    await keep('s1', 'handover', { offline: true });
    await syncPickups(who);
    expect(send.mock.calls.map(([, b]) => b.offline)).toEqual([{ deviceKey: TILL }, undefined]);
    expect(waiting()).toEqual([]);
  });

  it('an online tap on an order still known by its till’s id is found as a till’s', async () => {
    const send = vi.spyOn(api, 'handOver').mockImplementation(async (saleId, input) => {
      if (!input.offline) throw refusal(404, 'Order not found');
      return { saleId, handedOverAt: input.takenAt };
    });
    await keep('k1', 'handover');
    await syncPickups(who);
    expect(send).toHaveBeenCalledTimes(2);
    expect(waiting()).toEqual([]);
  });

  it('a handover the server refuses both ways is not dropped: it stays, with the server’s words', async () => {
    vi.spyOn(api, 'handOver').mockRejectedValue(refusal(404, 'Order not found'));
    await keep('s1', 'handover');
    await syncPickups(who);
    expect(waiting()).toEqual([['s1', 'handover', 'refused']]);
    expect(held.get('t1|b1')!.steps[0]!.reason).toBe('Order not found');
  });

  it('a page with nothing to send makes no till id: a copied session would share it', async () => {
    const setItem = vi.fn();
    vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem }, dispatchEvent: () => true });
    await syncPickups(who);
    expect(setItem).not.toHaveBeenCalled();
    await keep('s1', 'handover');
    held.get('t1|b1')!.steps[0]!.state = 'refused';
    await syncPickups(who);
    expect(setItem).not.toHaveBeenCalled();
  });
});
