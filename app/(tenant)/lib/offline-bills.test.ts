import { execSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow, KeptBill } from './offline-bill-check';
import { aBill, anOldBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-796 — an offline bill is stored on the device and never lost: the store itself, with a fake IndexedDB that can be made
 * to fail at every point. `tab()` is one more tab of the same till.
 */
const OLD = 'growza.till.offline.v1';
let device: ReturnType<typeof offlineDevice>;
const tab = async () => {
  vi.resetModules();
  return import('./offline-bills');
};
const bills = () => device.idb.rows<BillRow>('bills');
const tokens = () => bills().map((b) => b.token);
const counts = () => device.idb.rows<{ day: string; n: number }>('counters').map((c) => `${c.day} ${c.n}`);
const damaged = () => device.idb.rows<{ raw: string; branch: string | null }>('damaged').map(({ raw, branch }) => ({ raw, branch }));
const heal = () => Object.assign(device.idb.faults, { open: null, put: null, commit: false, stall: false, readBack: null, crashAfter: null });

beforeEach(() => {
  device = offlineDevice();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FR-1 · FR-2 · FR-10 — keeping a bill', () => {
  it('one record under the bill’s own key, holding the whole bill, with the token in what is sent', async () => {
    const store = await tab();
    expect(await store.keep(aBill('a'))).toEqual({ ok: true, tokenNo: 1, token: 'A01' });
    const [row] = bills();
    expect(row).toMatchObject({ id: 'a', tenantId: 'biz', branch: 'mg', day: '2026-12-29', token: 'A01', totalMinor: 24_000, state: 'waiting' });
    const { bodyFor, id: _id, ...asked } = aBill('a');
    expect(JSON.parse(row!.json)).toEqual({ v: 1, app: 'dev', ...asked, tokenNo: 1, body: bodyFor(1) } satisfies KeptBill);
  });

  it('nothing is written to localStorage but the count an older tab goes on from', async () => {
    await (await tab()).keep(aBill('a'));
    expect(device.storage.keys()).toEqual(['growza.till.count.mg.2026-12-29']);
  });

  it('the same bill again (a double tap) is one bill with one token', async () => {
    const store = await tab();
    const both = await Promise.all([store.keep(aBill('a')), store.keep(aBill('a', { takenAt: '2026-12-29T10:00:01.000Z' }))]);
    expect(both).toEqual([{ ok: true, tokenNo: 1, token: 'A01' }, { ok: true, tokenNo: 1, token: 'A01' }]);
    expect(tokens()).toEqual(['A01']);
    expect(counts()).toEqual(['2026-12-29 1']);
  });

  it('another bill under the key of a kept one (on Hold in two tabs) never takes its place', async () => {
    await (await tab()).keep(aBill('a'));
    const before = bills().map(({ write: _write, ...b }) => b);
    const other = aBill('a', { bodyFor: (n) => ({ ...aBill('a').bodyFor(n), customerName: 'Asha' }) });
    expect(await (await tab()).keep(other)).toEqual({ ok: false, why: 'changed', token: 'A01' });
    expect(bills().map(({ write: _write, ...b }) => b)).toEqual(before);
  });

  it('a bill whose money does not add up is not kept, and the console says only which rule', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await (await tab()).keep(aBill('a', { totalMinor: 23_000 }))).toEqual({ ok: false, why: 'invalid' });
    expect(said.mock.calls).toEqual([['offline-bill invalid: total']]);
    expect(device.idb.commits).toBe(0);
  });
});

describe('FR-4 — tokens', () => {
  it('AC-1 — two tabs at the same moment: A01 and A02, both stored, and both listed in each', async () => {
    const [a, b] = [await tab(), await tab()];
    const kept = await Promise.all([a.keep(aBill('a')), b.keep(aBill('b'))]);
    expect(kept.map((k) => k.ok && k.token).sort()).toEqual(['A01', 'A02']);
    for (const t of [a, b]) expect((await t.list()).bills.map((x) => x.token).sort()).toEqual(['A01', 'A02']);
  });

  it('each branch and day counts by itself', async () => {
    const store = await tab();
    const at = async (more: object) => {
      const k = await store.keep(aBill(crypto.randomUUID(), more));
      return k.ok && k.token;
    };
    expect([await at({}), await at({}), await at({ branch: 'airport' }), await at({ day: '2026-12-30' }), await at({})]).toEqual(['A01', 'A02', 'A01', 'A01', 'A03']);
  });

  it('goes on from the count of the till before the update, and from an older tab still open', async () => {
    device.storage.setItem('growza.till.count.mg.2026-12-29', '7');
    const store = await tab();
    expect(await store.keep(aBill('a'))).toMatchObject({ token: 'A08' });
    expect(device.storage.getItem('growza.till.count.mg.2026-12-29')).toBe('8');
    device.storage.setItem('growza.till.count.mg.2026-12-29', '9');
    expect(await store.keep(aBill('b'))).toMatchObject({ token: 'A10' });
  });

  it('9999 is the last', async () => {
    const store = await tab();
    device.storage.setItem('growza.till.count.mg.2026-12-29', '9998');
    expect(await store.keep(aBill('a'))).toMatchObject({ ok: true, tokenNo: 9999 });
    expect(await store.keep(aBill('b'))).toEqual({ ok: false, why: 'tokens_used' });
    expect(tokens()).toEqual(['A9999']);
  });
});

describe('AC-2 · FR-3 — the store refuses: not kept, no token used, and the next try is a first one', () => {
  const faults: Array<[string, () => void]> = [
    ['storage is blocked', () => (device.idb.faults.open = 'blocked')],
    ['the phone is full at the bill', () => (device.idb.faults.put = 'bills')],
    ['the phone is full at the count', () => (device.idb.faults.put = 'counters')],
    ['the phone is full at the commit', () => (device.idb.faults.commit = true)],
    ['what is read back is another text', () => (device.idb.faults.readBack = (s, v) => (s === 'bills' && v ? { ...(v as object), json: '{}' } : v))],
    ['nothing is read back', () => (device.idb.faults.readBack = () => undefined)],
  ];
  it.each(faults)('%s', async (_name, fail) => {
    const store = await tab();
    fail();
    expect(await store.keep(aBill('a'))).toEqual({ ok: false, why: 'write_failed' });
    // Tapped again: the old till said "kept" now, of a bill that was only in memory.
    expect(await store.keep(aBill('a'))).toEqual({ ok: false, why: 'write_failed' });
    expect(bills()).toEqual([]);
    expect(device.storage.keys().filter((k) => k.includes('.count.'))).toEqual([]);
    heal();
    expect(await store.keep(aBill('a'))).toEqual({ ok: true, tokenNo: 1, token: 'A01' });
    expect(tokens()).toEqual(['A01']);
    await store.catchUp(); // the failed try's mark goes; the bill stays
    expect(tokens()).toEqual(['A01']);
    expect(device.storage.keys()).toEqual(['growza.till.count.mg.2026-12-29']);
  });

  it('a store that never answers is given up after 3 seconds', async () => {
    const store = await tab();
    device.idb.faults.open = 'hangs';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const asked = store.keep(aBill('a'));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await asked).toEqual({ ok: false, why: 'write_failed' });
  });

  it('a failed try never takes a token from another tab', async () => {
    const [a, b] = [await tab(), await tab()];
    await b.keep(aBill('b'));
    device.idb.faults.commit = true;
    await a.keep(aBill('a'));
    heal();
    await b.keep(aBill('c'));
    expect(tokens()).toEqual(['A01', 'A02']);
  });

  it('already sent by another tab when it is read back: it was kept', async () => {
    const store = await tab();
    device.idb.faults.readBack = (s, v) => (s === 'gone' ? { id: 'a', at: 1 } : s === 'bills' ? undefined : v);
    expect(await store.keep(aBill('a'))).toMatchObject({ ok: true, token: 'A01' });
  });

  it('a page killed during the write: the bill is there whole, with its token, or not at all', async () => {
    const store = await tab();
    void store.keep(aBill('a'));
    await new Promise((r) => setImmediate(r));
    device.idb.crash();
    expect(bills()).toEqual([]);
    expect(await (await tab()).keep(aBill('b'))).toMatchObject({ token: 'A01' });
  });
});

describe('a write that lands after the till said "could not save"', () => {
  /** The commit hangs until the till gives up on it (5 s), and gives up on taking it back too; then it lands. */
  const late = async (store: Awaited<ReturnType<typeof tab>>, bill = aBill('a')) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    device.idb.faults.stall = true;
    let said: unknown;
    void store.keep(bill).then((r) => (said = r));
    for (let i = 0; i < 200 && said === undefined; i += 1) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(200);
    }
    vi.useRealTimers();
    expect(said).toEqual({ ok: false, why: 'write_failed' });
    device.idb.faults.stall = false;
    await vi.waitFor(() => expect(tokens()).toEqual(['A01']));
  };

  it('is not listed, is taken off with its token before anything is sent, and the next bill is A01', async () => {
    const store = await tab();
    await late(store);
    expect((await store.list()).bills).toEqual([]);
    expect(await store.stillWaiting('a')).toBeNull();
    await store.catchUp();
    expect(bills()).toEqual([]);
    expect(await store.keep(aBill('b'))).toMatchObject({ token: 'A01' });
    expect((await store.list()).again).toBe(false);
  });

  it('also after the page was loaded again', async () => {
    await late(await tab());
    const again = await tab();
    expect((await again.list()).bills).toEqual([]);
    await again.catchUp();
    expect(bills()).toEqual([]);
  });

  it('tapped again, it is kept: nothing takes it off after that', async () => {
    const store = await tab();
    await late(store);
    expect(await store.keep(aBill('a', { takenAt: '2026-12-29T10:01:00.000Z' }))).toEqual({ ok: true, tokenNo: 1, token: 'A01' });
    for (const t of [store, await tab()]) {
      await t.catchUp();
      expect((await t.list()).bills.map((b) => b.token)).toEqual(['A01']);
    }
  });

  it('tapped again and changed, with the store failing once more: neither try is sent', async () => {
    const store = await tab();
    await late(store);
    device.idb.faults.commit = true;
    const changed = aBill('a', { takenAt: '2026-12-29T10:01:00.000Z', bodyFor: (n) => ({ ...aBill('a').bodyFor(n), customerName: 'Asha' }) });
    expect(await store.keep(changed)).toEqual({ ok: false, why: 'write_failed' });
    heal();
    expect((await store.list()).bills).toEqual([]);
    expect(await store.keep(changed)).toMatchObject({ ok: true, token: 'A01' });
    expect((await store.list()).bills.map((b) => b.body.customerName)).toEqual(['Asha']);
  });

  it('another tab already holds the mark of the failed try: tapped again and kept, the bill is not taken off by that tab', async () => {
    const [a, b] = [await tab(), await tab()];
    await late(a);
    device.idb.faults.commit = true;
    expect(await b.keep(aBill('b'))).toEqual({ ok: false, why: 'write_failed' });
    heal();
    expect(await a.keep(aBill('a', { takenAt: '2026-12-29T10:01:00.000Z' }))).toEqual({ ok: true, tokenNo: 1, token: 'A01' });
    for (const t of [b, a, b]) await t.catchUp();
    expect(tokens()).toEqual(['A01']);
    expect((await b.list()).bills.map((x) => [x.id, x.takenAt])).toEqual([['a', '2026-12-29T10:00:00.000Z']]);
  });

  it.each([
    ['the same', aBill('a'), { ok: true, tokenNo: 1, token: 'A01' }],
    ['changed', aBill('a', { bodyFor: (n) => ({ ...aBill('a').bodyFor(n), customerName: 'Asha' }) }), { ok: false, why: 'changed', token: 'A01' }],
  ])('a held bill, %s, tapped in a second tab that does not know of the first one’s failure: what it says is kept stays kept', async (_name, held, said) => {
    const [a, b] = [await tab(), await tab()];
    device.storage.refuses = true; // the mark is in the first tab's memory only
    await late(a);
    expect(await b.keep(held)).toEqual(said);
    await a.catchUp();
    expect(tokens()).toEqual(['A01']);
    expect((await a.list()).bills).toHaveLength(1);
  });

  it('another tab kept the same bill: this tab’s failed try does not take that one off', async () => {
    const [a, b] = [await tab(), await tab()];
    device.idb.faults.commit = true;
    await a.keep(aBill('a'));
    heal();
    expect(await b.keep(aBill('a', { takenAt: '2026-12-29T10:02:00.000Z' }))).toMatchObject({ ok: true });
    await a.catchUp();
    expect((await a.list()).bills).toHaveLength(1);
  });
});

describe('FR-6 — the bills that waited in the old store', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => anOldBill(`old-${i + 1}`, i + 1));
  const seed = (list: unknown[] = twelve) => device.storage.setItem(OLD, JSON.stringify(list));
  const shown = async (t: Awaited<ReturnType<typeof tab>>) => (await t.list()).bills.map(({ id, token, takenAt, totalMinor, body }) => ({ id, token, takenAt, totalMinor, body }));

  it('AC-3 — 12 bills: the same tokens, times, amounts and content, and the old key is gone', async () => {
    seed();
    const store = await tab();
    await store.moveOldBills();
    expect(await shown(store)).toEqual(twelve.map(({ state: _state, branch: _branch, ...b }) => b));
    expect(device.storage.getItem(OLD)).toBeNull();
  });

  it('AC-4 — the page closed at any moment of the move: 12 bills, once each, when it opens again', async () => {
    for (const steps of [1, 5, 20, 40, 60]) {
      device = offlineDevice();
      seed();
      void (await tab()).moveOldBills();
      for (let i = 0; i < steps; i += 1) await new Promise((r) => setImmediate(r));
      device.idb.crash();
      expect(device.storage.getItem(OLD) !== null || bills().length === 12, `closed after ${steps}`).toBe(true);
      const again = await tab();
      await again.moveOldBills();
      expect((await shown(again)).map((b) => b.id), `closed after ${steps}`).toEqual(twelve.map((b) => b.id));
      expect(device.storage.getItem(OLD)).toBeNull();
    }
  });

  it('closed just after the bills were stored, before the old key went: not one twice', async () => {
    seed();
    device.idb.faults.crashAfter = 1;
    void (await tab()).moveOldBills();
    await vi.waitFor(() => expect(bills()).toHaveLength(12));
    expect(device.storage.getItem(OLD)).not.toBeNull();
    const again = await tab();
    await again.moveOldBills();
    expect(bills()).toHaveLength(12);
    expect(device.storage.getItem(OLD)).toBeNull();
  });

  it.each([
    ['full', () => (device.idb.faults.commit = true)],
    ['blocked', () => (device.idb.faults.open = 'blocked')],
    ['read back wrong', () => (device.idb.faults.readBack = () => undefined)],
  ])('the new store is %s: the old key stays, and a later try moves them', async (_name, fail) => {
    seed();
    const store = await tab();
    fail();
    await store.moveOldBills();
    expect(device.storage.getItem(OLD)).toBe(JSON.stringify(twelve));
    heal();
    await store.moveOldBills();
    expect(bills()).toHaveLength(12);
    expect(device.storage.getItem(OLD)).toBeNull();
  });

  it.each([
    ['the phone is full', () => (device.idb.faults.put = '*')],
    ['the store is blocked', () => (device.idb.faults.open = 'blocked')],
  ])('%s: until they are moved they are listed from the old key, damaged ones counted, and a new store then holds each once', async (_name, fail) => {
    seed([...twelve, { branch: 'mg' }]);
    const store = await tab();
    fail();
    await store.moveOldBills();
    expect(await shown(store)).toHaveLength(12);
    expect(await store.list()).toMatchObject({ unmoved: true, again: true, damaged: [{ branch: 'mg' }] });
    heal();
    await store.catchUp();
    expect(await shown(store)).toHaveLength(12);
    expect(await store.list()).toMatchObject({ unmoved: false, again: false, damaged: [{ branch: 'mg' }] });
    expect(bills()).toHaveLength(12);
  });

  it('two new tabs move at once: 12', async () => {
    seed();
    const [a, b] = [await tab(), await tab()];
    await Promise.all([a.moveOldBills(), b.moveOldBills()]);
    expect(bills()).toHaveLength(12);
  });

  it('an older tab writes its list again: a new bill comes in, a sent or removed one does not come back', async () => {
    seed(twelve.slice(0, 3));
    const store = await tab();
    await store.moveOldBills();
    await store.markSent('old-1', {});
    await store.markRefused('old-2', 'No');
    await store.removeRefused('old-2');
    seed(twelve.slice(0, 4));
    await store.moveOldBills();
    expect(bills().map((b) => b.id)).toEqual(['old-3', 'old-4']);
  });

  it('written by an older tab while it is moved: moved again, and the key goes only then', async () => {
    seed(twelve.slice(0, 1));
    const store = await tab();
    const get = device.storage.getItem;
    let reads = 0;
    device.storage.getItem = (k) => {
      if (k === OLD && (reads += 1) === 2) seed(twelve.slice(0, 2));
      return get(k);
    };
    await store.moveOldBills();
    expect(bills().map((b) => b.id)).toEqual(['old-1', 'old-2']);
    expect(get(OLD)).toBeNull();
  });

  it('the notices "A05 is #12" come along', async () => {
    const said = { id: 'x', branch: 'mg', was: 'A05', now: '#12', saleId: 's' };
    device.storage.setItem('growza.till.renumbered.v1', JSON.stringify([said, null]));
    const store = await tab();
    await store.moveOldBills();
    expect((await store.list()).notices).toEqual([said]);
    expect(device.storage.keys()).toEqual([]);
    await store.dismissNotice('x');
    expect((await store.list()).notices).toEqual([]);
  });
});

describe('AC-6 · FR-9 — what cannot be read is kept aside and counted; the rest go on', () => {
  it('an old text that will not parse is held as it was, and a new bill does not write over it', async () => {
    device.storage.setItem(OLD, '[{"id":"a","tok');
    const store = await tab();
    await store.moveOldBills();
    await store.keep(aBill('b'));
    expect(damaged()).toEqual([{ raw: '[{"id":"a","tok', branch: null }]);
    expect(await store.list()).toMatchObject({ damaged: [{ branch: null }], problem: null });
    expect(tokens()).toEqual(['A01']);
  });

  it('tried again after a crash, a damaged text is held once', async () => {
    device.storage.setItem(OLD, 'x');
    device.idb.faults.crashAfter = 1;
    void (await tab()).moveOldBills();
    await vi.waitFor(() => expect(damaged()).toHaveLength(1));
    await (await tab()).moveOldBills();
    expect(damaged()).toHaveLength(1);
  });

  it('one damaged record among 4 good ones: 4 are listed, 1 is set aside with its text', async () => {
    const store = await tab();
    for (const id of ['a', 'b', 'c', 'd', 'e']) await store.keep(aBill(id));
    const bad = { ...bills()[2]!, json: '{"v":1,"bo' };
    device.idb.poke('bills', bad as unknown as Record<string, unknown>);
    for (let i = 0; i < 2; i += 1) {
      const held = await store.list();
      expect(held.bills.map((b) => b.id)).toEqual(['a', 'b', 'd', 'e']);
      expect(held.damaged).toEqual([{ branch: 'mg', tenantId: 'biz', toGive: true }]);
    }
    expect(damaged()).toEqual([{ raw: JSON.stringify(bad), branch: 'mg' }]);
  });

  it('and is counted where it is when it cannot be moved', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    device.idb.poke('bills', { ...bills()[0]!, json: 'x' });
    device.idb.faults.put = 'damaged';
    expect(await store.list()).toMatchObject({ bills: [], damaged: [{ branch: 'mg' }], problem: null });
    expect(bills()).toHaveLength(1);
  });

  it('a store that cannot be read says so: it is not an empty one', async () => {
    const store = await tab();
    device.idb.faults.open = 'blocked';
    expect(await store.list()).toEqual({ bills: [], damaged: [], notices: [], problem: 'storage', unmoved: false, again: true });
  });

  it('BR-2 — a store made by a newer app is opened as it is', async () => {
    await (await tab()).keep(aBill('a'));
    device.idb.disk.version = 2;
    expect((await (await tab()).list()).bills.map((b) => b.id)).toEqual(['a']);
  });
});

describe('BR-1 — what becomes of a bill', () => {
  it('sent: it leaves, with a notice when it goes by another number', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    const notice = { id: 'a', branch: 'mg', was: 'A01', now: '#12', saleId: 's' };
    await store.markSent('a', {}, notice);
    expect(await store.list()).toMatchObject({ bills: [], notices: [notice] });
  });

  it('refused and retried: only its state changes; refused after it was sent: it does not come back', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    const { json } = bills()[0]!;
    await store.markRefused('a', 'Sold out', 'x');
    expect(bills()[0]).toMatchObject({ state: 'refused', reason: 'Sold out', code: 'x', json });
    await store.markWaiting('a');
    expect(bills()[0]).toMatchObject({ state: 'waiting', json });
    expect(bills()[0]).not.toHaveProperty('reason');
    await store.markSent('a', {});
    await store.markRefused('a', 'Late');
    expect(bills()).toEqual([]);
  });

  it('only a refused one can be removed', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    await store.removeRefused('a');
    expect(tokens()).toEqual(['A01']);
    await store.markRefused('a', 'No');
    await store.removeRefused('a');
    expect(tokens()).toEqual([]);
  });
});

describe('FR-5 — every open tab', () => {
  it('hears of a bill kept, and of what the server answered, in another tab', async () => {
    const [a, b] = [await tab(), await tab()];
    const heard = vi.fn();
    a.watch(() => undefined);
    b.watch(heard);
    await a.keep(aBill('a'));
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(null), 1_000);
    await a.markSent('a', { appointmentId: 'sale-1' });
    await vi.waitFor(() => expect(heard).toHaveBeenLastCalledWith({ id: 'a', answer: { appointmentId: 'sale-1' } }), 1_000);
  });

  it('reads again when it is shown, and moves what an older tab wrote', async () => {
    const store = await tab();
    const heard = vi.fn();
    store.watch(heard);
    device.document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    device.storage.setItem(OLD, JSON.stringify([anOldBill('a', 1)]));
    device.window.dispatchEvent(Object.assign(new Event('storage'), { key: OLD, newValue: 'x' }));
    await vi.waitFor(() => expect(tokens()).toEqual(['A01']));
  });
});

describe('BR-4 — old counters', () => {
  it('older than 8 days go, in both places; the letter, the device and a day whose bill waits stay', async () => {
    const store = await tab();
    for (const day of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-29']) await store.keep(aBill(day, { day }));
    for (const id of ['2026-12-19', '2026-12-21', '2026-12-29']) await store.markSent(id, {});
    device.storage.setItem('growza.till.letter.mg', 'A');
    device.storage.setItem('growza.till.device', 'dev');
    await store.tidy(new Date(2026, 11, 29, 12));
    expect(counts()).toEqual(['2026-12-20 1', '2026-12-21 1', '2026-12-29 1']);
    expect(device.storage.keys().sort()).toEqual(['growza.till.count.mg.2026-12-21', 'growza.till.count.mg.2026-12-29', 'growza.till.device', 'growza.till.letter.mg']);
    expect(device.idb.rows('gone')).toHaveLength(3);
    await store.tidy(new Date(Date.now() + 31 * 86_400_000));
    expect(device.idb.rows('gone')).toEqual([]);
  });
});

describe('FR-7 · FR-8 — the device', () => {
  const browser = (storage: object, more: object = {}) => vi.stubGlobal('navigator', { storage, ...more });
  const MB = 1024 * 1024;
  it('asks once to keep the data, and remembers a no — not in the app on the home screen', async () => {
    const persist = vi.fn(async () => false);
    const estimate = async () => ({ quota: 100 * MB, usage: 0 });
    browser({ persisted: async () => false, persist, estimate });
    const store = await tab();
    expect(await store.health()).toEqual({ lowSpace: false, mayClear: false });
    await store.askToLast();
    await store.askToLast();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(await store.health()).toEqual({ lowSpace: false, mayClear: true });
    browser({ estimate }, { standalone: true });
    expect((await store.health()).mayClear).toBe(false);
  });
  it('a yes is no warning', async () => {
    browser({ persisted: async () => false, persist: async () => true });
    const store = await tab();
    await store.askToLast();
    expect((await store.health()).mayClear).toBe(false);
  });
  it('under 5 MB free is low, and none at all; a browser that does not say is not', async () => {
    const store = await tab();
    const low = async (estimate: object) => {
      browser({ estimate: async () => estimate });
      return (await store.health()).lowSpace;
    };
    expect([await low({ quota: 100 * MB, usage: 96 * MB }), await low({ quota: 0, usage: 0 }), await low({ quota: 100 * MB, usage: 95 * MB }), await low({})]).toEqual([true, true, false, false]);
    vi.stubGlobal('navigator', {});
    expect((await store.health()).lowSpace).toBe(false);
  });
});

it('Jira GRW-797 — the store of the version before gets its new part, and every bill in it stays', async () => {
  const before = await tab();
  await before.keep(aBill('a'));
  // As version 1 left it: no `sender`.
  device.idb.disk.version = 1;
  device.idb.disk.tables.delete('sender');
  const now = await tab();
  expect((await now.list()).bills.map((b) => b.token)).toEqual(['A01']);
  expect(device.idb.disk.version).toBe(2);
  expect(await now.holdLease('me')).toBe(true);
  expect(device.idb.rows('sender')).toMatchObject([{ id: 'lease', owner: 'me' }]);
});

it('no other file opens the store of bills, and none writes bills to localStorage', () => {
  const app = path.resolve(__dirname, '../..');
  const files = (text: string) => execSync(`grep -rlE "${text}" . --include=*.ts --include=*.tsx --exclude=*.test.ts --exclude-dir=test-support || true`, { cwd: app, encoding: 'utf8' }).trim().split('\n');
  // Jira GRW-800 — and the till's copy of products, in a database of its own, with no bill in it.
  // Jira GRW-803 — and the till's people (keys, PIN checks, the seal key), in one more of its own: it changes bills only through `rewriteBills`.
  // Jira GRW-807 — and the room the till runs with no internet (the tables' copy and their changes), in one more of its own, with no bill in it.
  // Jira GRW-809 — and this device's pickup steps, in one more of its own, with no bill in it.
  expect(files('indexedDB').sort()).toEqual(['./(tenant)/lib/offline-bills.ts', './(tenant)/lib/pickup-store.ts', './(tenant)/lib/room-store.ts', './(tenant)/lib/till-copy.ts', './(tenant)/lib/till-people.ts']);
  expect(files('indexedDB\\.open\\(DB, VERSION\\)').sort()).toEqual(['./(tenant)/lib/room-store.ts', './(tenant)/lib/till-copy.ts', './(tenant)/lib/till-people.ts']);
  expect(files('growza\\.till\\.offline')).toEqual(['./(tenant)/lib/offline-bills.ts']);
});

describe('Jira GRW-804 (FR-9) — what a sent bill took off the shelf', () => {
  const server = Date.parse('2027-01-01T10:00:00.000Z');
  const savedAt = (ms: number) => ({ savedAt: new Date(ms).toISOString() });

  it('is kept with the sent mark and the server\'s saved-at time, by branch, and read back for a copy read before it', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    await store.keep(aBill('b', { branch: 'kb', bodyFor: (n) => ({ ...aBill('b').bodyFor(n), location: 'kb', products: [{ productId: 'ball', variantId: 'red', qty: 3, paidMinor: 1_500 }] }) }));
    await store.markSent('a', savedAt(server));
    await store.markSent('b', savedAt(server));
    expect(await store.sentSince('mg', server - 1)).toEqual([{ productId: 'bat', qty: 2 }]);
    expect(await store.sentSince('kb', server - 1)).toEqual([{ productId: 'ball', variantId: 'red', qty: 3 }]);
    // A copy whose counts were read after they were saved already counts them.
    expect(await store.sentSince('mg', server + 1)).toEqual([]);
    // Nothing of the customer or the money in what is kept.
    expect(JSON.stringify(device.idb.rows('gone'))).not.toMatch(/Meena|9845|24000|paidMinor/);
  });

  it('review C2 — a phone 10 minutes fast: a copy read after the bill was saved takes nothing off again', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: server + 10 * 60_000 });
    try {
      const store = await tab();
      await store.keep(aBill('a'));
      // The server saved it at 10:00; the phone thinks it is 10:10. The copy is then read at 10:02 by the server.
      await store.markSent('a', savedAt(server));
      expect(await store.sentSince('mg', server + 2 * 60_000)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('review C2 — an answer that came late: the copy read between the save and the answer counts the bill, and it is not taken off twice', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    // Saved at 10:00, the copy read at 10:01, the answer here at 10:05 (now, by this phone).
    await store.markSent('a', savedAt(server));
    expect(await store.sentSince('mg', server + 60_000)).toEqual([]);
    // A copy read before the save does not know of it.
    expect(await store.sentSince('mg', server - 60_000)).toEqual([{ productId: 'bat', qty: 2 }]);
  });

  it('review C2 — with no saved-at time (an older server), or a copy that does not say when its counts were read, nothing is taken off', async () => {
    const store = await tab();
    await store.keep(aBill('a'));
    await store.markSent('a', {});
    expect(await store.sentSince('mg', server - 60_000)).toEqual([]);
    await store.keep(aBill('b'));
    await store.markSent('b', savedAt(server));
    expect(await store.sentSince('mg', null)).toEqual([]);
  });
});
