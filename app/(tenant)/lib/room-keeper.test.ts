import { describe, expect, it } from 'vitest';
import {
  afterSync, applyToCopy, billTotal, foldRows, isPersonRowOf, keepable, makeAction, mapOf, mayGiveBack, mayRunRoom, mergeRoom, offerTakeover, offlinePrintHead, roomKey, roomNow, staysAfterSignOut, stoppedTableBill,
  syncRoom, tableChangeText, tablesToSend, waitingBy, type CopyBill,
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

  /*
   * Re-review 2027-01-01 (R1, R3, R4) — the room is the till's: one row per business and branch. Meena signs out and Anita carries on with
   * its copy; her sync sends Meena's changes too, each as Meena's. Nothing waiting, nor a room still run, is dropped at sign-out; every old
   * row (S10's per person, version 1's) is folded in, none of its changes lost.
   */
  it('R1, R3, R4 — one room per business and branch; sign-out keeps what waits and a room still run; old rows fold in whole', () => {
    expect(roomKey('spice', 'mg')).toBe('spice|mg');
    expect(roomKey('chai', 'mg')).not.toBe(roomKey('spice', 'mg'));
    expect(roomKey(null, 'mg')).toBeNull();
    expect(isPersonRowOf('spice|meena|mg', 'spice', 'mg')).toBe(true);
    expect(isPersonRowOf('spice|mg', 'spice', 'mg')).toBe(false);
    expect(isPersonRowOf('chai|meena|mg', 'spice', 'mg')).toBe(false);
    const body = (id: string, takenBy: string | null, min: number): ActionBody => ({ actionId: id, tableId: 't4', tableBillId: 'b4', takenAt: at(min).toISOString(), after: null, copyAt: null, deviceKey: 'till-a', takenBy, action: { kind: 'seat', guests: 2 } });
    expect(staysAfterSignOut({ key: 'spice|mg', queue: [{ body: body('p1', 'meena', 1), state: 'waiting' }] }, 'spice')).toBe(true);
    expect(staysAfterSignOut({ key: 'spice|mg', queue: [], keeping: true }, 'spice')).toBe(true);
    expect(staysAfterSignOut({ key: 'spice|mg', queue: [{ body: body('p1', 'meena', 1), state: 'stopped' }] }, 'spice')).toBe(false);
    expect(staysAfterSignOut({ key: 'chai|mg', queue: [] }, 'spice')).toBe(true);
    // R4 — Meena's S10 row, Anita's, and a version 1 row with a change of both and one of nobody: every change, once, in the order taken.
    const room = { queue: [{ body: body('a2', 'anita', 5), state: 'waiting' as const }], copy: null, keeping: false, declined: false, offlineSince: null };
    const meenas = { queue: [{ body: body('m1', 'meena', 2), state: 'waiting' as const }, { body: body('a2', 'anita', 5), state: 'waiting' as const }], copy: copy(), keeping: true, declined: false, offlineSince: 1_000 };
    const v1 = { queue: [{ body: body('x0', null, 1), state: 'waiting' as const }, { body: body('m3', 'meena', 3), state: 'waiting' as const }], copy: { ...copy(), at: '2027-01-01T13:00:00.000Z' }, keeping: false, declined: false, offlineSince: 900 };
    const folded = foldRows([room, meenas, v1]);
    expect(folded.queue.map((q) => q.body.actionId)).toEqual(['x0', 'm1', 'm3', 'a2']);
    expect(folded).toMatchObject({ keeping: true, offlineSince: 900 });
    expect(folded.copy!.at).toBe(copy().at);
    // R1 — what waits on this till, and whose.
    expect(waitingBy([{ ...folded.queue[1]!, takenByName: 'Meena' }, folded.queue[2]!, { ...folded.queue[3]!, takenByName: 'Anita' }, folded.queue[0]!, { body: body('s', 'anita', 9), state: 'sent' }])).toEqual([
      { userId: 'meena', name: 'Meena', n: 2 }, { userId: 'anita', name: 'Anita', n: 1 }, { userId: null, name: null, n: 1 },
    ]);
  });

  /* Security re-probe N1 — the signed text is the server's, to the character (growza offline-tables "N1 — the table change text ..."). */
  it('N1 — the table change text is the server’s: the change itself, under growza.table.v1', async () => {
    const body: ActionBody = {
      actionId: '44444444-4444-4444-4444-44444444444A', tableId: '66666666-6666-6666-6666-666666666666', tableBillId: '77777777-7777-7777-7777-777777777777',
      takenAt: '2027-01-01T10:15:00.000Z', after: null, copyAt: null, deviceKey: '33333333-3333-3333-3333-333333333333', takenBy: '55555555-5555-5555-5555-555555555555',
      action: { kind: 'pay', expectedTotalMinor: 184_000, lines: [{ id: '88888888-8888-8888-8888-888888888888', qty: 2 }], paymentMode: 'cash', guestName: ' Kiran ' },
    };
    const text = await tableChangeText({ tenantId: '11111111-1111-1111-1111-111111111111', branch: '22222222-2222-2222-2222-222222222222', body, takenBy: body.takenBy! });
    expect(text.split('\n')).toEqual([
      'growza.table.v1', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333',
      '44444444-4444-4444-4444-44444444444a', '2027-01-01t10:15:00.000z', '55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666',
      '77777777-7777-7777-7777-777777777777', '2d86837167d7656334a4e3320875cf875680987cf478b6534d3b92da8beb2854',
    ]);
    // Another change under the same id and time is another text: a kept signature proves nothing of it.
    const free = await tableChangeText({ tenantId: '11111111-1111-1111-1111-111111111111', branch: '22222222-2222-2222-2222-222222222222', body: { ...body, action: { kind: 'free', reason: 'Guest left' } }, takenBy: body.takenBy! });
    expect(free).not.toBe(text);
  });

  /*
   * Re-review 2 — one text per kind, to the character: the server's test/booking/a-table-change-is-signed-as-the-web-signs-it.test.ts
   * asserts the same six hashes over the same words, parsed as its route parses them. "Add items" and "cancel" are online-only: never kept.
   */
  const KEPT: Record<string, RoomAction> = {
    seat: { kind: 'seat' } as RoomAction,
    round: {
      kind: 'round', guests: 3,
      lines: [
        { lineId: 'AAAAAAAA-0000-4000-8000-000000000001', productId: 'BBBBBBBB-0000-4000-8000-000000000001', qty: 2, paidMinor: 46_000, name: 'Paneer Tikka' },
        { lineId: 'AAAAAAAA-0000-4000-8000-000000000002', productId: 'BBBBBBBB-0000-4000-8000-000000000002', variantId: 'CCCCCCCC-0000-4000-8000-000000000001', qty: 1, paidMinor: 12_000, addons: ['DDDDDDDD-0000-4000-8000-000000000001'] },
      ],
    } as RoomAction,
    take_off: { kind: 'take_off', lineId: 'AAAAAAAA-0000-4000-8000-000000000001', qty: 1, reason: ' Too spicy ', cooked: true } as RoomAction,
    service_charge: { kind: 'service_charge', on: true, bp: 1000 } as RoomAction,
    pay: { kind: 'pay', expectedTotalMinor: 58_000, lines: [{ id: 'AAAAAAAA-0000-4000-8000-000000000001', qty: 2 }], payments: [{ mode: 'upi', amountMinor: 40_000 }, { mode: 'cash', amountMinor: 18_000 }], tokenNo: 12 } as RoomAction,
    free: { kind: 'free', reason: 'Guest left' } as RoomAction,
  };
  const HASH: Record<string, string> = {
    seat: '25295fcafcd08bdd0ee46f94a2a44bcddff44ed69c6a097a2056a419658b6d16',
    round: 'df66fc30850e2da451737916664ed8dba63ea0425255628d8c90b85864228ae9',
    take_off: 'e447439e1331a8c60215615f03b3ea9e324d5fdc1d5b796ce6825e0500172110',
    service_charge: '08da7b76f2fd7a1696df6ac7fae9ea2a5f116c343fe5df1e84ceca2adcb5f35e',
    pay: '3173963c819cc30e6e71756e98ec7ac37c339acc3d6c3c1e795dff51cdcf67fa',
    free: '08c48a7cc741c52e6eadac06cf973eb1b8fa324c2e278126bebf8db2ff082237',
  };
  it.each(Object.keys(KEPT))('re-review 2 — the %s change text, per kind, is the server’s', async (kind) => {
    const body: ActionBody = {
      actionId: '44444444-4444-4444-4444-44444444444A', tableId: '66666666-6666-6666-6666-666666666666', tableBillId: '77777777-7777-7777-7777-777777777777',
      takenAt: '2027-01-01T10:15:00.000Z', after: null, copyAt: null, deviceKey: '33333333-3333-3333-3333-333333333333', takenBy: '55555555-5555-5555-5555-555555555555',
      action: KEPT[kind]!,
    };
    const text = await tableChangeText({ tenantId: '11111111-1111-1111-1111-111111111111', branch: '22222222-2222-2222-2222-222222222222', body, takenBy: body.takenBy! });
    expect(text.split('\n')[9]).toBe(HASH[kind]);
  });

  /* Security re-probe N3 — Meena's T4: 4 × Butter Naan and ₹1,840 cash kept, then the server stopped the table. */
  it('N3 — a stopped table goes to Needs checking with its dishes and the money taken, the amount being the money taken', () => {
    const naan = { lineId: 'l1', productId: 'naan', qty: 4, paidMinor: 24_000, name: 'Butter Naan' };
    const rest: ActionBody[] = [
      { actionId: 'r1', tableId: 't4', tableBillId: 'b4', takenAt: at(1).toISOString(), after: null, copyAt: null, deviceKey: 'till-a', takenBy: 'meena', action: { kind: 'round', lines: [naan] } },
      { actionId: 'p1', tableId: 't4', tableBillId: 'b4', takenAt: at(9).toISOString(), after: 'r1', copyAt: null, deviceKey: 'till-a', takenBy: 'meena', action: { kind: 'pay', expectedTotalMinor: 184_000, lines: [{ id: 'l1', qty: 4 }], paymentMode: 'cash' } },
    ];
    const held = stoppedTableBill('t4', rest);
    expect(held.totalMinor).toBe(184_000);
    expect(held.bill).toMatchObject({
      table: 't4', tableBillId: 'b4',
      products: [{ productId: 'naan', variantId: null, qty: 4, paidMinor: 24_000 }],
      offline: { bill: { lines: [{ name: 'Butter Naan' }] } },
      taken: [{ mode: 'cash', amountMinor: 184_000 }],
    });
    expect(JSON.stringify((held.bill.actions as unknown[])[0])).not.toContain('Butter Naan');
    // A split payment, as split.
    const split = stoppedTableBill('t4', [rest[0]!, { ...rest[1]!, action: { kind: 'pay', expectedTotalMinor: 184_000, lines: [], payments: [{ mode: 'cash', amountMinor: 84_000 }, { mode: 'upi', amountMinor: 100_000 }] } }]);
    expect(split.bill.taken).toEqual([{ mode: 'cash', amountMinor: 84_000 }, { mode: 'upi', amountMinor: 100_000 }]);
    // No payment: the amount is the dishes'.
    expect(stoppedTableBill('t4', [rest[0]!]).totalMinor).toBe(24_000);
  });

  /* Re-review check — billTotal gives the server's totals (growza offline-tables "GST parity": refreshTaxLineTx on the same bills). */
  it('GST parity — billTotal equals the server’s total over several rates, amounts and service charges', () => {
    const cases: Array<{ lines: Array<[number, number | null]>; bp: number | null; total: number }> = [
      { lines: [[18000, 500], [24000, 500]], bp: null, total: 44100 },
      { lines: [[33300, 500], [12345, 1800]], bp: 1000, total: 54919 },
      { lines: [[9999, 1200], [1, 1800], [50050, 500]], bp: 750, total: 69068 },
      { lines: [[100, null], [250, 500]], bp: 500, total: 382 },
      { lines: [[45, 500], [55, 500]], bp: 1250, total: 119 },
      { lines: [[184000, 500]], bp: 500, total: 202860 },
      { lines: [[7, 1800], [7, 1800], [7, 1800]], bp: 333, total: 25 },
    ];
    const bill = (c: (typeof cases)[number]): Pick<CopyBill, 'lines' | 'serviceChargeBp' | 'gstOnTop'> => ({
      gstOnTop: true,
      serviceChargeBp: c.bp,
      lines: c.lines.map(([paid, rate], i) => ({ id: `l${i}`, productId: 'p', variantId: null, name: 'Dish', kind: 'item', qty: 1, priceMinor: paid, paidMinor: paid, cancelled: false, sent: true, takenFromId: null, gstRateBp: rate })),
    });
    expect(cases.map((c) => billTotal(bill(c)))).toEqual(cases.map((c) => c.total));
  });
});
