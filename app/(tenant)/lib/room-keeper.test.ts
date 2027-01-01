import { describe, expect, it } from 'vitest';
import {
  afterSync, applyToCopy, billTotal, keepable, makeAction, mapOf, mayGiveBack, mayRunRoom, mergeRoom, offerTakeover, offlinePrintHead, oldRowIsTheirs, roomKey, roomNow, staysAfterSignOut, syncRoom, tablesToSend,
  TAKE_OVER_AFTER_MS, type ActionBody, type Queued, type RoomAction, type RoomCopy, type SendAnswer,
} from './room-keeper';

/**
 * Jira GRW-807 — Spice Route, MG Road: Meena's counter till runs the room while the internet is down. T1 has an open bill (Dal Makhani
 * ₹280) from before; T2 and T3 are free. 5% service charge.
 */
const ids = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`;
};
const copy = (): RoomCopy => ({
  at: '2027-01-01T14:00:00.000Z',
  branch: 'mg',
  roomKeepers: [],
  areas: [{ id: 'hall', name: 'AC Hall', tables: [
    { id: 't1', name: 'T1', seats: 4, openBill: { saleId: 'bill-1', tokenNo: 12, seatedAt: '2027-01-01T13:30:00.000Z', totalMinor: 28_000, guests: 2, billPrinted: false, foodCooking: true } },
    { id: 't2', name: 'T2', seats: 4, openBill: null },
    { id: 't3', name: 'T3', seats: 2, openBill: null },
  ] }],
  bills: [{ id: 'bill-1', tableId: 't1', tableName: 'T1 · AC Hall', guests: 2, soldAt: '2027-01-01T13:30:00.000Z', serviceChargeBp: null, totalMinor: 28_000, lines: [
    { id: 'l-dal', productId: 'dal', variantId: null, name: 'Dal Makhani', kind: 'item', qty: 1, priceMinor: 28_000, paidMinor: 28_000, cancelled: false, sent: true, takenFromId: null },
  ] }],
});
const at = (min: number) => new Date(Date.parse('2027-01-01T14:00:00.000Z') + min * 60_000);

function till() {
  const newId = ids();
  let queue: Queued[] = [];
  const base = copy();
  return {
    get queue() {
      return queue;
    },
    set queue(q: Queued[]) {
      queue = q;
    },
    room: () => roomNow(base, queue),
    act(tableId: string, action: RoomAction, min: number): ActionBody {
      const body = makeAction(queue, roomNow(base, queue), { tableId, action, takenAt: at(min), deviceKey: 'till-a', takenBy: 'meena', newId });
      queue = [...queue, { body, state: 'waiting' }];
      return body;
    },
  };
}

describe('Jira GRW-807 — the room keeper', () => {
  it('BR-5 — the counter, a manager or the owner may run the room; a waiter never', () => {
    expect(mayRunRoom({ waiter: false, maySell: true })).toBe(true);
    expect(mayRunRoom({ waiter: true, maySell: true })).toBe(false);
    expect(mayRunRoom({ waiter: false, maySell: false })).toBe(false);
  });

  it('FR-4 — the till is asked to take over after 20 s with no internet, not before, and not again once it said no', () => {
    const s = { offlineSince: 0, mayRun: true, keeping: false, declined: false };
    expect(offerTakeover({ ...s, now: TAKE_OVER_AFTER_MS - 1 })).toBe(false);
    expect(offerTakeover({ ...s, now: TAKE_OVER_AFTER_MS })).toBe(true);
    expect(offerTakeover({ ...s, now: TAKE_OVER_AFTER_MS, declined: true })).toBe(false);
    expect(offerTakeover({ ...s, now: TAKE_OVER_AFTER_MS, keeping: true })).toBe(false);
    expect(offerTakeover({ ...s, now: TAKE_OVER_AFTER_MS, mayRun: false })).toBe(false);
    expect(offerTakeover({ ...s, offlineSince: null, now: TAKE_OVER_AFTER_MS })).toBe(false);
  });

  it('FR-2, FR-6, FR-7 — a new table gets a bill id made on the till; each action names the one before it on its table', () => {
    const t = till();
    const seat = t.act('t2', { kind: 'seat', guests: 3 }, 1);
    const r1 = t.act('t2', { kind: 'round', lines: [{ lineId: 'x1', productId: 'paneer', qty: 2, paidMinor: 64_000, name: 'Paneer Tikka' }] }, 2);
    const other = t.act('t3', { kind: 'round', lines: [{ lineId: 'x2', productId: 'naan', qty: 1, paidMinor: 6_000 }] }, 3);
    const r2 = t.act('t2', { kind: 'round', lines: [{ lineId: 'x3', productId: 'chaas', qty: 1, paidMinor: 8_000 }] }, 4);
    expect(seat.after).toBeNull();
    expect(r1.after).toBe(seat.actionId);
    expect(other.after).toBeNull();
    expect(r2.after).toBe(r1.actionId);
    // The seat made a bill id for the table; the first round opened that bill, and the second round goes onto it.
    expect(r1.tableBillId).toBe(r2.tableBillId);
    expect(r1.tableBillId).not.toBe(other.tableBillId);
    expect(t.act('t1', { kind: 'round', lines: [{ lineId: 'x4', productId: 'naan', qty: 1, paidMinor: 6_000 }] }, 5).tableBillId).toBe('bill-1');
  });

  it('AC-7 — the room as the till knows it is the copy with its own actions on top, so a reload with no internet shows every open table', () => {
    const t = till();
    t.act('t2', { kind: 'round', lines: [{ lineId: 'x1', productId: 'paneer', qty: 2, paidMinor: 64_000, name: 'Paneer Tikka' }] }, 2);
    t.act('t1', { kind: 'service_charge', on: true, bp: 500 }, 3);
    const stored = JSON.parse(JSON.stringify({ copy: copy(), queue: t.queue })) as { copy: RoomCopy; queue: Queued[] };
    const map = mapOf(roomNow(stored.copy, stored.queue)).flatMap((a) => a.tables);
    expect(map.find((x) => x.id === 't1')?.openBill?.totalMinor).toBe(28_000 + 1_400);
    expect(map.find((x) => x.id === 't2')?.openBill?.totalMinor).toBe(64_000);
    expect(map.find((x) => x.id === 't3')?.openBill).toBeNull();
    expect([...tablesToSend(stored.queue)].sort()).toEqual(['t1', 't2']);
  });

  it('a dish off, part of a dish off, and payment: the bill as the till shows it, and a paid table is free on the map', () => {
    const t = till();
    t.act('t2', { kind: 'round', lines: [{ lineId: 'n', productId: 'naan', qty: 4, paidMinor: 24_000 }, { lineId: 'c', productId: 'chaas', qty: 1, paidMinor: 8_000 }] }, 1);
    t.act('t2', { kind: 'take_off', lineId: 'n', qty: 1, reason: 'Extra', cooked: false }, 2);
    t.act('t2', { kind: 'take_off', lineId: 'c', reason: 'Spilt', cooked: true }, 3);
    const bill = t.room().bills.find((b) => b.tableId === 't2')!;
    expect(billTotal(bill)).toBe(18_000);
    t.act('t2', { kind: 'pay', expectedTotalMinor: 18_000, lines: [{ id: 'n', qty: 3 }], paymentMode: 'cash' }, 4);
    expect(mapOf(t.room()).flatMap((a) => a.tables).find((x) => x.id === 't2')?.openBill).toBeNull();
  });

  it('FR-7, AC-6 — sync goes table by table in order; a refused action stops its table only, and the rest goes to Needs checking', async () => {
    const t = till();
    const a1 = t.act('t2', { kind: 'round', lines: [{ lineId: 'x1', productId: 'paneer', qty: 1, paidMinor: 32_000 }] }, 1);
    const a2 = t.act('t2', { kind: 'take_off', lineId: 'x1', reason: 'No', cooked: false }, 2);
    const a3 = t.act('t2', { kind: 'round', lines: [{ lineId: 'x2', productId: 'naan', qty: 1, paidMinor: 6_000 }] }, 3);
    const b1 = t.act('t3', { kind: 'round', lines: [{ lineId: 'x3', productId: 'naan', qty: 1, paidMinor: 6_000 }] }, 2);
    const order: string[] = [];
    const given: Array<{ tableId: string; rest: string[] }> = [];
    const r = await syncRoom(t.queue, {
      send: async (body): Promise<SendAnswer> => {
        order.push(body.actionId);
        return body.actionId === a2.actionId ? { ok: false, refused: true, error: 'forbidden', detail: 'Only the owner or a manager' } : { ok: true };
      },
      giveOver: async (tableId, _why, rest) => {
        given.push({ tableId, rest: rest.map((x) => x.actionId) });
        return true;
      },
    });
    expect(order.indexOf(a1.actionId)).toBeLessThan(order.indexOf(a2.actionId));
    expect(order).not.toContain(a3.actionId);
    expect(r.sent.sort()).toEqual([a1.actionId, b1.actionId].sort());
    expect(given).toEqual([{ tableId: 't2', rest: [a2.actionId, a3.actionId] }]);
    t.queue = afterSync(t.queue, r);
    expect(t.queue.map((q) => q.state)).toEqual(['stopped', 'stopped']);
    expect(mayGiveBack(t.queue)).toBe(true);
    // A new action on the stopped table starts its chain again: it does not wait for the stopped ones.
    expect(t.act('t2', { kind: 'seat', guests: 2 }, 9).after).toBeNull();
  });

  it('flapping internet — no answer keeps the table waiting under the same ids; the room is not given back', async () => {
    const t = till();
    const a1 = t.act('t2', { kind: 'round', lines: [{ lineId: 'x1', productId: 'paneer', qty: 1, paidMinor: 32_000 }] }, 1);
    const r = await syncRoom(t.queue, { send: async () => ({ ok: false, refused: false }), giveOver: async () => true });
    expect(r.waiting).toEqual(['t2']);
    t.queue = afterSync(t.queue, r);
    expect(t.queue).toEqual([{ body: a1, state: 'waiting' }]);
    expect(mayGiveBack(t.queue)).toBe(false);
    // The next try sends the same action id.
    const sent: string[] = [];
    await syncRoom(t.queue, { send: async (b) => (sent.push(b.actionId), { ok: true }), giveOver: async () => true });
    expect(sent).toEqual([a1.actionId]);
  });

  /*
   * Review 2027-01-01 (#1) — the server answered, with an error of its own (5xx), the same action three times: that is not "no internet".
   * The table stops and goes to Needs checking with its payment, instead of being sent again for ever and never given back.
   */
  it('a server error three times on one action stops its table and gives it to Needs checking; the room can be given back', async () => {
    const t = till();
    t.act('t2', { kind: 'round', lines: [{ lineId: 'x1', productId: 'paneer', qty: 1, paidMinor: 32_000, name: 'Paneer Tikka' }] }, 1);
    t.act('t2', { kind: 'pay', expectedTotalMinor: 32_000, lines: [{ id: 'x1', qty: 1 }], paymentMode: 'cash' }, 5);
    const given: string[] = [];
    const sentBodies: ActionBody[] = [];
    const io = {
      send: async (b: ActionBody): Promise<SendAnswer> => (sentBodies.push(b), { ok: false, refused: false, answered: true }),
      giveOver: async (_t: string, why: string) => (given.push(why), true),
    };
    for (let i = 0; i < 2; i += 1) {
      t.queue = afterSync(t.queue, await syncRoom(t.queue, io));
      expect(given).toEqual([]);
      expect(mayGiveBack(t.queue)).toBe(false);
    }
    t.queue = afterSync(t.queue, await syncRoom(t.queue, io));
    expect(given).toHaveLength(1);
    expect(t.queue.map((q) => q.state)).toEqual(['stopped', 'stopped']);
    expect(mayGiveBack(t.queue)).toBe(true);
    // The dish's name goes with the round (D1: kept for a dish since removed from the menu).
    expect(sentBodies[0]!.action).toMatchObject({ kind: 'round', lines: [{ name: 'Paneer Tikka' }] });
  });

  it('offline print — the till token, "GST bill number follows", and UPDATED after a change', () => {
    const t = till();
    t.act('t1', { kind: 'pay', expectedTotalMinor: 28_000, lines: [{ id: 'l-dal', qty: 1 }], paymentMode: 'cash' }, 1);
    const words = { token: (n: string) => `Token ${n}`, gstFollows: 'GST bill number follows', updated: 'UPDATED' };
    const paid = t.room().bills.find((b) => b.id === 'bill-1')!;
    expect(offlinePrintHead(paid, words, 'A12')).toEqual(['Token A12', 'GST bill number follows']);
    const changed = applyToCopy(t.room(), { ...makeAction([], t.room(), { tableId: 't1', action: { kind: 'take_off', lineId: 'l-dal', reason: 'x', cooked: true }, takenAt: at(2), deviceKey: 'd', takenBy: null, newId: ids() }), tableBillId: 'bill-1' });
    expect(offlinePrintHead(changed.bills.find((b) => b.id === 'bill-1')!, words, 'A12')).toContain('UPDATED');
  });

  it('a look-only device keeps no guest phone or name, whatever the copy carried', () => {
    const c = copy() as RoomCopy & { bills: Array<RoomCopy['bills'][number] & { phone?: string; buyerName?: string }> };
    c.bills[0]!.phone = '+919800807001';
    c.bills[0]!.buyerName = 'Rohan';
    expect(JSON.stringify(keepable(c))).not.toMatch(/\+91|Rohan/);
  });

  /*
   * Review 2027-01-01 (#4) — a business that adds GST on top: the till's total for a bill it added to offline is the server's (each line at its
   * rate, rounded per line; the service charge at the highest rate), so the bill is not short and not flagged total_differs.
   */
  it('#4 — a bill with GST on top: dishes added offline carry the GST the server adds, the service charge too', () => {
    const base: RoomCopy = { ...copy(), gst: { onTop: true, dineInRateBp: null } };
    base.bills[0] = { ...base.bills[0]!, gstOnTop: true, totalMinor: 29_400, lines: [
      { ...base.bills[0]!.lines[0]!, gstRateBp: 500 },
      { id: 'l-gst', productId: null, variantId: null, name: 'GST', kind: 'tax', qty: 1, priceMinor: 1_400, paidMinor: 1_400, cancelled: false, sent: false, takenFromId: null, gstRateBp: null },
    ] };
    expect(billTotal(base.bills[0]!)).toBe(29_400);
    const round = (tableId: string, tableBillId: string, lines: Array<{ productId: string; paidMinor: number; gstRateBp: number }>): ActionBody => ({
      actionId: `a-${tableBillId}`, tableId, tableBillId, takenAt: at(1).toISOString(), after: null, copyAt: base.at, deviceKey: 'till-a', takenBy: 'meena',
      action: { kind: 'round', lines: lines.map((l, i) => ({ lineId: `${tableBillId}-${i}`, productId: l.productId, qty: 1, paidMinor: l.paidMinor, gstRateBp: l.gstRateBp })) },
    });
    // T1: Butter Naan ₹60 at 5% onto Dal ₹280 at 5%: ₹340 + ₹3 + ₹14 = ₹357.
    const t1 = applyToCopy(base, round('t1', 'bill-1', [{ productId: 'naan', paidMinor: 6_000, gstRateBp: 500 }]));
    expect(t1.bills.find((b) => b.id === 'bill-1')!.totalMinor).toBe(35_700);
    // T2, opened here: Paneer Tikka ₹240 at 5% and a ₹99.99 drink at 18%: ₹12 + ₹18 (₹17.998 rounds to ₹18.00).
    const t2 = applyToCopy(base, round('t2', 'bill-2', [{ productId: 'tikka', paidMinor: 24_000, gstRateBp: 500 }, { productId: 'drink', paidMinor: 9_999, gstRateBp: 1_800 }]));
    const bill2 = t2.bills.find((b) => b.id === 'bill-2')!;
    expect(bill2.gstOnTop).toBe(true);
    expect(bill2.totalMinor).toBe(24_000 + 9_999 + 1_200 + 1_800);
    // A 10% service charge on that food, at 18%: ₹34.00 charge + ₹6.12.
    expect(billTotal({ ...bill2, serviceChargeBp: 1_000 })).toBe(24_000 + 9_999 + 1_200 + 1_800 + 3_400 + 612);
    // GST included in the prices: nothing added.
    expect(billTotal({ ...bill2, gstOnTop: false })).toBe(24_000 + 9_999);
    // Kept through a reload.
    expect(keepable(t2).gst).toEqual({ onTop: true, dineInRateBp: null });
    expect(keepable(t2).bills.find((b) => b.id === 'bill-2')!.lines[1]!.gstRateBp).toBe(1_800);
  });

  /* Review 2027-01-01 (#8) — two POS tabs of one browser: each writes the room per action, never the whole row over the other's. */
  it('#8 — a second tab’s kept change survives this tab’s write; a change this tab sent is not brought back; the newer copy wins', () => {
    const body = (id: string, takenBy = 'meena'): ActionBody => ({ actionId: id, tableId: 't2', tableBillId: 'b2', takenAt: at(1).toISOString(), after: null, copyAt: null, deviceKey: 'till-a', takenBy, action: { kind: 'seat', guests: 2 } });
    const older = copy();
    const newer = { ...copy(), at: '2027-01-01T14:05:00.000Z' };
    const mine: { queue: Queued[]; copy: RoomCopy } = { queue: [{ body: body('a1'), state: 'waiting' as const }, { body: body('a2'), state: 'waiting' as const, failures: 1 }], copy: older };
    const stored: { queue: Queued[]; copy: RoomCopy } = { queue: [{ body: body('a2'), state: 'stopped' as const, why: 'refused' }, { body: body('b1'), state: 'waiting' as const }, { body: body('a0'), state: 'waiting' as const }], copy: newer };
    const merged = mergeRoom(mine, stored, new Set(['a0', 'a1', 'a2']));
    expect(merged.queue.map((q) => [q.body.actionId, q.state])).toEqual([['a1', 'waiting'], ['a2', 'stopped'], ['b1', 'waiting']]);
    expect(merged.queue[1]!.failures).toBe(1);
    expect(merged.copy!.at).toBe(newer.at);
    expect(mergeRoom(mine, null, new Set())).toBe(mine);
  });

  /* Review 2027-01-01 (S10) — one room per business and person: never shown to, or sent under, another login; kept while it still waits. */
  it('S10 — a room is kept per business and person; at sign-out it stays only while a change waits; an old row is its taker’s only', () => {
    const meena = { tenantId: 'spice', userId: 'meena' };
    expect(roomKey(meena, 'mg')).toBe('spice|meena|mg');
    expect(roomKey({ tenantId: 'spice', userId: 'anita' }, 'mg')).not.toBe(roomKey(meena, 'mg'));
    expect(roomKey({ tenantId: 'chai', userId: 'meena' }, 'mg')).not.toBe(roomKey(meena, 'mg'));
    expect(roomKey(null, 'mg')).toBeNull();
    const body = (takenBy: string): ActionBody => ({ actionId: takenBy, tableId: 't2', tableBillId: 'b2', takenAt: at(1).toISOString(), after: null, copyAt: null, deviceKey: 'till-a', takenBy, action: { kind: 'seat', guests: 2 } });
    expect(staysAfterSignOut({ key: 'spice|meena|mg', queue: [{ body: body('meena'), state: 'waiting' }] }, meena)).toBe(true);
    expect(staysAfterSignOut({ key: 'spice|meena|mg', queue: [{ body: body('meena'), state: 'stopped' }] }, meena)).toBe(false);
    expect(staysAfterSignOut({ key: 'spice|anita|mg', queue: [] }, meena)).toBe(true);
    expect(oldRowIsTheirs({ queue: [{ body: body('meena'), state: 'waiting' }] }, 'meena')).toBe(true);
    expect(oldRowIsTheirs({ queue: [{ body: body('meena'), state: 'waiting' }, { body: body('anita'), state: 'waiting' }] }, 'meena')).toBe(false);
  });
});
