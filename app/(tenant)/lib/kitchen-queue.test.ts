import { describe, expect, it } from 'vitest';
import { flushQueue, queueAction, queueKey, readQueue, withQueued, type KitchenAction, type SendOutcome } from './kitchen-queue';

/** Jira GRW-808 (FR-6) — Ready and ticks pressed with no internet: kept in order, sent once, in order. */

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const key = queueKey('t1', 'mg-road');
const ready = (n: number, saleId = `s${n}`): KitchenAction => ({ actionId: `a${n}`, kind: 'ready', saleId, station: null, at: `2026-12-29T14:0${n}:00.000Z` });

describe('kitchen queue', () => {
  it('AC-4 — three cards marked Ready offline are sent once each, in the order pressed', async () => {
    const store = memory();
    for (const n of [1, 2, 3]) queueAction(key, ready(n), store);
    const sent: string[] = [];
    const left = await flushQueue(key, async (a) => (sent.push(a.actionId), 'sent'), store);
    expect(sent).toEqual(['a1', 'a2', 'a3']);
    expect(left).toBe(0);
    expect(readQueue(key, store)).toEqual([]);
    // A second flush sends nothing again.
    await flushQueue(key, async (a) => (sent.push(a.actionId), 'sent'), store);
    expect(sent).toHaveLength(3);
  });

  it('a press kept twice is kept once', () => {
    const store = memory();
    queueAction(key, ready(1), store);
    queueAction(key, ready(1), store);
    expect(readQueue(key, store)).toHaveLength(1);
  });

  it('no answer: that one and all after it wait, in order', async () => {
    const store = memory();
    for (const n of [1, 2, 3]) queueAction(key, ready(n), store);
    const answers: SendOutcome[] = ['sent', 'wait'];
    const sent: string[] = [];
    const left = await flushQueue(key, async (a) => (sent.push(a.actionId), answers.shift() ?? 'sent'), store);
    expect(sent).toEqual(['a1', 'a2']);
    expect(left).toBe(2);
    expect(readQueue(key, store).map((a) => a.actionId)).toEqual(['a2', 'a3']);
  });

  it('a refusal (a card another cook closed) is let go, and the rest go on', async () => {
    const store = memory();
    for (const n of [1, 2]) queueAction(key, ready(n), store);
    const sent: string[] = [];
    await flushQueue(key, async (a) => (sent.push(a.actionId), a.actionId === 'a1' ? 'refused' : 'sent'), store);
    expect(sent).toEqual(['a1', 'a2']);
    expect(readQueue(key, store)).toEqual([]);
  });

  it('one flush at a time: a second started meanwhile sends nothing', async () => {
    const store = memory();
    queueAction(key, ready(1), store);
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const sent: string[] = [];
    const first = flushQueue(key, async (a) => (sent.push(a.actionId), await gate, 'sent'), store);
    await flushQueue(key, async (a) => (sent.push(`again-${a.actionId}`), 'sent'), store);
    open();
    await first;
    expect(sent).toEqual(['a1']);
  });

  it('each business and branch has its own queue', () => {
    const store = memory();
    queueAction(queueKey('t1', 'mg-road'), ready(1), store);
    expect(readQueue(queueKey('t1', 'airport'), store)).toEqual([]);
    expect(readQueue(queueKey('t2', 'mg-road'), store)).toEqual([]);
  });

  it('what cannot be read is an empty queue, never a crash', () => {
    const store = memory();
    store.setItem(key, '{not json');
    expect(readQueue(key, store)).toEqual([]);
    store.setItem(key, JSON.stringify([{ nope: 1 }, ready(1)]));
    expect(readQueue(key, store).map((a) => a.actionId)).toEqual(['a1']);
  });

  it('the screen as the cook left it: Ready cards off (an Undo after brings one back), ticks shown', () => {
    const cards = [
      { saleId: 's1', dishes: [{ id: 'l1', done: false }] },
      { saleId: 's2', dishes: [{ id: 'l2', done: false }] },
      { saleId: 's3', dishes: [{ id: 'l3', done: false }] },
    ];
    const queue: KitchenAction[] = [
      ready(1),
      ready(2),
      { actionId: 'u2', kind: 'undo', saleId: 's2', station: null, at: '2026-12-29T14:05:00.000Z' },
      { actionId: 't3', kind: 'done', lineId: 'l3', at: '2026-12-29T14:06:00.000Z' },
      { actionId: 'b1', kind: 'ready', saleId: 's3', station: 'st-bar', at: '2026-12-29T14:07:00.000Z' },
    ];
    const shown = withQueued(cards, queue, null);
    expect(shown.map((c) => c.saleId)).toEqual(['s2', 's3']);
    expect(shown[1]!.dishes[0]!.done).toBe(true);
    // The Bar's Ready is the Bar screen's, not the all-stations screen's.
    expect(withQueued(cards, queue, 'st-bar').map((c) => c.saleId)).toEqual(['s1', 's2']);
  });
});
