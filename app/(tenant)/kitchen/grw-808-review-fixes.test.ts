import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { queueAction, queueKey, readQueue, type KitchenAction } from '../lib/kitchen-queue';
import { offlineSlips, pendingSlips, slipJobsOf, slipSent, slipsPending, SLIP_HOLD_MS, type SlipLine, type SlipSent } from '../lib/print/offline-slips';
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

describe('code review #1 — an offline press carries what the screen had seen', () => {
  it('the screen keeps the time of its last load and sends it with each kept press', () => {
    expect(screen).toContain('lastSeen.current = answer.at');
    expect(screen).toMatch(/seen: lastSeen\.current/);
  });
});

describe('code review #2 — a press made while older ones wait goes behind them', () => {
  it('Ready, Undo and a tick each go through the queue while it is not empty', () => {
    for (const kind of ["{ kind: 'ready'", "{ kind: 'undo'", "{ kind: done ? 'done' : 'undone'"]) expect(screen).toContain(`sendBehind(${kind}`);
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
  it('"On paper", in both languages; no chime for it', () => {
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
