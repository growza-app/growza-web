import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushQueue, goBehind, keptPress, putBack, queueAction, queueKey, readQueue, readScreen, type KitchenAction, type Press } from '../lib/kitchen-queue';
import { api, ApiError } from '../lib/api';
import { sendKept } from './KitchenClient';
import { notGotText, offlineSlips, pendingSlips, slipJobsOf, slipSent, slipsPending, SLIP_HOLD_MS, type SlipLine, type SlipSent } from '../lib/print/offline-slips';
import type { TillKitchenCopy } from '../lib/tills';
import { flagWords } from '../reports/needs-checking/flag-words';

/** Jira GRW-808 — the code review, the security review and the blind QA of the offline kitchen, as the web app has them. */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const screen = read('./KitchenClient.tsx');
const messages = (lang: 'en' | 'hi') =>
  JSON.parse(read(`../../../messages/${lang}.json`)) as { kitchen: Record<string, string>; needsChecking: { flag: Record<string, string> } };
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const kitchen: TillKitchenCopy = { stations: [{ id: 'st-oven', name: 'Oven', sortOrder: 1 }], categoryStation: { 'cat-pizza': 'st-oven' } };
const pizza: SlipLine = { ref: 0, categoryId: 'cat-pizza', name: 'Pizza (Large)', qty: 1 };
const naan: SlipLine = { ref: 1, categoryId: null, name: 'Butter Naan', qty: 2 };
const at = { letter: 'A', branch: 'b1', day: '2026-12-29', when: 'now', destination: 'TAKEAWAY', offlineToken: 'A12', takenBy: null };

const key = queueKey('t1', 'mg-road', 'ravi');
const card = (saleId: string, onPaper = false) => ({ saleId, onPaper, checkWithCounter: false, dishes: [{ id: `l-${saleId}`, done: false }] });
const pressed = new Date('2026-12-29T14:00:00.000Z');
const press = (actionId: string, p: Press, seen: string | null = null) => keptPress(p, actionId, pressed, seen);
/** The server, as the screen's sender meets it: every call written down, in the order made. */
const server = () => {
  const calls: Array<{ saleId: string; ready: boolean; extra: Record<string, unknown> | undefined }> = [];
  const spy = vi.spyOn(api, 'kitchenReady').mockImplementation(async (saleId, ready, _station, extra) => {
    calls.push({ saleId, ready, extra: extra as Record<string, unknown> });
    return { saleId };
  });
  return { calls, spy };
};
afterEach(() => vi.restoreAllMocks());

describe('code review #1 · re-review N6 — an offline press carries what the screen had seen', () => {
  it('the `seen` sent is the last load’s', async () => {
    const store = memory();
    const { calls } = server();
    const first = readScreen({ cards: [card('s1')], at: '2026-12-29T13:58:00.000Z' }, [], null, null);
    const last = readScreen({ cards: [card('s1')], at: '2026-12-29T13:59:00.000Z' }, [], null, first.ids);
    queueAction(key, press('a1', { kind: 'ready', saleId: 's1', station: null }, last.seen), store);
    await flushQueue(key, (a) => sendKept(a), store);
    expect(calls).toEqual([{ saleId: 's1', ready: true, extra: { actionId: 'a1', at: pressed.toISOString(), seen: '2026-12-29T13:59:00.000Z' } }]);
  });
  it('an Undo sent later names the Ready it takes back', async () => {
    const store = memory();
    const { calls } = server();
    queueAction(key, press('u1', { kind: 'undo', saleId: 's1', station: null, undoes: 'a1' }), store);
    await flushQueue(key, (a) => sendKept(a), store);
    expect(calls[0]!.extra).toMatchObject({ actionId: 'u1', undoes: 'a1' });
  });
});

describe('code review #2 — a press made while older ones wait goes behind them', () => {
  it('nothing waiting: it is sent straight away', async () => {
    const store = memory();
    expect(await goBehind(key, press('a1', { kind: 'ready', saleId: 's1' }), (a) => sendKept(a), store)).toEqual({ state: 'send' });
    expect(readQueue(key, store)).toEqual([]);
  });
  it('one waiting: the new press is kept, and sent after it', async () => {
    const store = memory();
    const { calls } = server();
    queueAction(key, press('a1', { kind: 'ready', saleId: 's1' }), store);
    const out = await goBehind(key, press('a2', { kind: 'ready', saleId: 's2' }), (a) => sendKept(a), store);
    expect(out.state).toBe('kept');
    await (out.state === 'kept' ? out.waiting : null);
    expect(calls.map((c) => c.saleId)).toEqual(['s1', 's2']);
  });
});

describe('re-review N5 — a press the tablet cannot keep is never sent ahead of older ones', () => {
  /** A full tablet: what is there can be read and taken out, nothing longer can be written. */
  const full = () => {
    const store = memory();
    queueAction(key, press('a1', { kind: 'ready', saleId: 's1' }), store);
    const size = store.getItem(key)!.length;
    const set = store.setItem;
    store.setItem = (k, v) => {
      if (v.length > size) throw new Error('QuotaExceededError');
      set(k, v);
    };
    return store;
  };
  it('the internet is back: the older press is sent first, then this one', async () => {
    const store = full();
    const order: string[] = [];
    const out = await goBehind(key, press('a2', { kind: 'ready', saleId: 's2' }), async (a) => (order.push(a.actionId), 'sent'), store);
    order.push('a2-sent-now');
    expect(out).toEqual({ state: 'send' });
    expect(order).toEqual(['a1', 'a2-sent-now']);
  });
  it('still no internet: refused, and the older press keeps its place', async () => {
    const store = full();
    const out = await goBehind(key, press('a2', { kind: 'ready', saleId: 's2' }), async () => 'wait', store);
    expect(out).toEqual({ state: 'blocked' });
    expect(readQueue(key, store).map((a) => a.actionId)).toEqual(['a1']);
  });
  it('a send already on its way is waited for, not run over', async () => {
    const store = full();
    const order: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const running = flushQueue(key, async (a) => (await gate, order.push(a.actionId), 'sent'), store);
    const next = goBehind(key, press('a2', { kind: 'ready', saleId: 's2' }), async () => 'sent', store).then((o) => (order.push(o.state), o));
    open();
    await Promise.all([running, next]);
    expect(order).toEqual(['a1', 'send']);
  });
  it('the screen says so, in both languages', () => {
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).kitchen.notSentYet, lang).toBeTruthy();
    expect(screen).toContain("t('notSentYet'");
  });
});

describe('re-review N3 — an Undo the server refused never leaves the card shown as back', () => {
  const undone = () => press('u1', { kind: 'undo', saleId: 's1', station: null, undoes: 'a1', label: '#09' });
  it('409 too_late: the screen is told which order stays Ready, and the press is let go', async () => {
    const store = memory();
    vi.spyOn(api, 'kitchenReady').mockRejectedValue(new ApiError(409, 'It is too late to undo.', 'too_late'));
    const late: string[] = [];
    queueAction(key, undone(), store);
    expect(await flushQueue(key, (a) => sendKept(a, (x) => late.push(`${x.saleId} ${x.label}`)), store)).toBe(0);
    expect(late).toEqual(['s1 #09']);
  });
  it('another refusal, or a Ready’s, says nothing of the kind', async () => {
    const late = vi.fn();
    vi.spyOn(api, 'kitchenReady').mockRejectedValue(new ApiError(404, 'Order not found', 'not_found'));
    expect(await sendKept(undone(), late)).toBe('refused');
    expect(late).not.toHaveBeenCalled();
  });
  it('the words, in both languages', () => {
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).kitchen.undoTooLate, lang).toContain('{label}');
    expect(screen).toContain("t('undoTooLate'");
  });
});

describe('security review S8 — one cook’s kept presses are never sent under another’s login', () => {
  it('the queue is kept per person: cook B reads nothing of cook A’s', () => {
    const store = memory();
    const a: KitchenAction = { actionId: 'a1', kind: 'ready', saleId: 's1', station: null, at: '2026-12-29T14:00:00.000Z' };
    queueAction(queueKey('t1', 'mg-road', 'ravi'), a, store);
    expect(readQueue(queueKey('t1', 'mg-road', 'kiran'), store)).toEqual([]);
    expect(readQueue(queueKey('t1', 'mg-road', 'ravi'), store)).toEqual([a]);
    expect(screen).toMatch(/queueKey\([^)]*session[^)]*userId/);
  });
});

describe('code review #3 · security S6 — a slip printed at the till shows, muted, and is never a new order', () => {
  it('it is on the screen, and makes no sound; a live one that arrives does', () => {
    const before = readScreen({ cards: [card('s1')] }, [], null, null);
    expect(before.rings).toBe(false);
    const paper = readScreen({ cards: [card('s1'), card('p1', true)] }, [], null, before.ids);
    expect(paper.shown.map((c) => c.saleId)).toEqual(['s1', 'p1']);
    expect(paper.rings).toBe(false);
    expect(readScreen({ cards: [card('s1'), card('s2'), card('p1', true)] }, [], null, paper.ids).rings).toBe(true);
  });
  it('re-review N2 — a card brought back by Undo with no internet goes with its own kind: paper stays below the live ones', () => {
    const cards = [card('s1'), card('p1', true)];
    expect(putBack(cards, card('p2', true)).map((c) => c.saleId)).toEqual(['s1', 'p2', 'p1']);
    expect(putBack(cards, card('s2')).map((c) => c.saleId)).toEqual(['s2', 's1', 'p1']);
  });
  it('"On paper", in both languages', () => {
    expect(messages('en').kitchen.onPaper).toBe('On paper');
    expect(messages('hi').kitchen.onPaper).toBeTruthy();
    expect(screen).toContain("t('onPaper')");
    expect(screen).toMatch(/is-paper/);
  });
});

describe('code review #4 — a bill is never sent ahead of its slips', () => {
  it('kept with every slip "not told yet"; told, the wait is over', () => {
    const pending = pendingSlips([pizza, naan], kitchen);
    expect(pending.map((s) => [s.station, s.said]).sort()).toEqual([
      ['kitchen', 'unknown'],
      ['st-oven', 'unknown'],
    ]);
    expect(slipsPending(pending)).toBe(true);
    const told: SlipSent[][] = [];
    const jobs = slipJobsOf([pizza, naan], kitchen, at, (s) => told.push(s), memory());
    jobs[0]!.told({ printedAt: new Date('2026-12-29T14:12:00Z') });
    // One slip told: the other is still "not told yet" — never left out, which the server would read as "not printed".
    expect(told.at(-1)).toHaveLength(2);
    expect(slipsPending(told.at(-1))).toBe(true);
    jobs[1]!.told('no');
    expect(slipsPending(told.at(-1))).toBe(false);
    expect(SLIP_HOLD_MS).toBeGreaterThanOrEqual(30_000);
  });

  it('the counter bill and the table round are kept with their slips and held', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toContain('pendingNow.length > 0 ? { slipsMs: SLIP_HOLD_MS } : {}');
    expect(pay).toMatch(/keepTableRound\([\s\S]{0,1200}pendingSlips\(/);
    const room = read('../lib/room-store.ts');
    expect(room).toContain('q.slipsHeldUntil > Date.now()');
    const bills = read('../lib/offline-bills.ts');
    expect(bills).toContain("...(hold.slipsMs ? { nextAt: Date.now() + hold.slipsMs } : {})");
  });
});

describe('code review #5 — the table sheet’s Cancel slip says when it failed', () => {
  it('the sheet shows its printer’s status line', () => {
    expect(read('../pos/OfflineTableSheet.tsx')).toContain('<PrintStatusLine printer={printer} />');
  });
});

describe('security review S7 — a "No" names who said it', () => {
  it('the slip says the login that answered No; a printed one names nobody', () => {
    const [oven] = offlineSlips([pizza], kitchen);
    expect(slipSent(oven!, 'A-K1', 'no', 'user-meena')).toMatchObject({ said: 'no', saidBy: 'user-meena' });
    expect(slipSent(oven!, 'A-K1', { printedAt: new Date() }, 'user-meena')).not.toHaveProperty('saidBy');
  });
});

describe('security review S2 · S3 — the owner is told', () => {
  const say = { money: (m: number) => `₹${m / 100}`, when: (iso: string) => iso };
  it('kitchen_not_got names who said No; already_counted names the ingredients; both languages', () => {
    expect(flagWords({ code: 'kitchen_not_got', detail: { saidBy: ['Anita', 'Farah'], items: [{ name: 'Pizza' }] } }, say)).toMatchObject({ key: 'kitchen_not_got', values: { who: 'Anita, Farah' } });
    expect(flagWords({ code: 'already_counted', detail: { items: [{ name: 'Milk' }] } }, say)).toMatchObject({ key: 'already_counted' });
    for (const lang of ['en', 'hi'] as const) for (const key of ['kitchen_not_got', 'already_counted']) expect(messages(lang).needsChecking.flag[key], `${lang} ${key}`).toBeTruthy();
  });
});

describe('blind QA Q2 — the Ready note says it once, and says when it was Ready already', () => {
  it('"#10 · Bar is ready." — never "#10 · Bar ready is ready."', () => {
    for (const lang of ['en', 'hi'] as const) {
      const k = messages(lang).kitchen;
      const once = k.stationReadyDone!.replace('{label}', '#10').replace('{station}', 'Bar');
      expect(once, lang).not.toMatch(/ready is ready|तैयार तैयार/i);
    }
    expect(messages('en').kitchen.stationReadyDone).toBe('{label} · {station} is ready.');
    expect(screen).toContain('<span>{undo.text}</span>');
  });
  it('already closed by another tablet: "#09 was already ready." and no Undo', () => {
    expect(messages('en').kitchen.alreadyReady).toBe('{label} was already ready.');
    expect(messages('hi').kitchen.alreadyReady).toBeTruthy();
    expect(messages('en').kitchen.stationAlreadyReady).toBe('{label} · {station} was already ready.');
    expect(screen).toContain('if (answer.already)');
    expect(screen).toMatch(/\{undo\.canUndo \? \(/);
  });
});

describe('SEC-3 — a “No” is signed by who answered it', () => {
  it('the slip is told only once signed, with the signature over its own text', async () => {
    const told: SlipSent[][] = [];
    const signed: string[] = [];
    const sign = async (slip: SlipSent) => (signed.push(notGotText({ tenantId: 'T1', branch: 'B1', deviceKey: 'D1', ref: 'BILL-1', saidBy: slip.saidBy!, station: slip.station, lineIds: slip.lineIds })), 'SIG');
    const jobs = slipJobsOf([pizza], kitchen, { ...at, saidBy: 'USER-MEENA', sign }, (x) => told.push(x), memory());
    jobs[0]!.told('no');
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]![0]).toMatchObject({ said: 'no', saidBy: 'USER-MEENA', saidBySignature: 'SIG' });
    // The API's `notGotText`: the same eight lines, in this order, in lower case.
    expect(signed).toEqual(['growza.notgot.v1\nt1\nb1\nd1\nbill-1\nuser-meena\nst-oven\n0']);
  });
  it('no key here: told with no signature, never held back', async () => {
    const told: SlipSent[][] = [];
    slipJobsOf([pizza], kitchen, { ...at, saidBy: 'user-meena', sign: async () => null }, (x) => told.push(x), memory())[0]!.told('no');
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]![0]).not.toHaveProperty('saidBySignature');
  });
  it('the bill and the round are signed over their own id', () => {
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toMatch(/notGotSigner\(tillAt, attemptKey\)/);
    expect(pay).toMatch(/notGotSigner\(location, actionId\)/);
  });
  it('Needs checking says the name is not proven, in both languages', () => {
    const words = flagWords({ code: 'kitchen_not_got', detail: { saidBy: ['Ravi'], unproven: true, items: [{ name: 'Pizza' }] } }, { money: String, when: String });
    expect(words).toMatchObject({ key: 'kitchen_not_got_unproven', values: { who: 'Ravi' } });
    for (const lang of ['en', 'hi'] as const) expect(messages(lang).needsChecking.flag.kitchen_not_got_unproven, lang).toContain('{who}');
  });
});
