import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { api, ApiError } from '../lib/api';
import { queueKey, readQueue } from '../lib/kitchen-queue';
import { classed, findAll, mount, words, type Node } from '../lib/test-support/hooks';
import { KitchenClient } from './KitchenClient';

/** Jira GRW-808, QA round 2, owner D-A and code review R1 · R3 · R5 — the kitchen screen, run as it runs. */
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('../lib/test-support/hooks')).hooks }));
vi.mock('next-intl', async (original) => {
  const actual = await original<typeof import('next-intl')>();
  const all = { en: (await import('../../../messages/en.json')).default, hi: (await import('../../../messages/hi.json')).default };
  return { ...actual, useLocale: () => 'en', useTranslations: (namespace: string) => actual.createTranslator({ locale: at.lang, messages: all[at.lang], namespace: namespace as never }) };
});
const at = vi.hoisted(() => ({ branch: 'mg', lang: 'en' as 'en' | 'hi' }));
vi.mock('../components/BranchProvider', () => ({ useBranch: () => ({ choice: null, one: at.branch }) }));
vi.mock('../components/SessionProvider', () => {
  const session = { tenantId: 'spice', userId: 'ravi', role: 'receptionist', timezone: 'Asia/Kolkata', branches: [{ id: 'mg' }] };
  return { useSession: () => session, useMayOpen: () => () => false, useRecipesOn: () => false, useAreas: () => ({}) };
});

const STATION_KEY = 'growza.kitchen.station';
const Q = queueKey('spice', 'mg', 'ravi');
const OVEN = { id: '11111111-1111-1111-1111-111111111111', name: 'Oven' };
const REMOVED = '99999999-9999-9999-9999-999999999999';
const card = (saleId: string, tokenNo: number, more: Record<string, unknown> = {}) => ({
  saleId, tokenNo, tableName: null, orderType: null, channel: 'counter', placedAt: new Date().toISOString(), late: false,
  dishes: [{ id: `${saleId}-d`, name: 'Pizza', qty: 1, done: false, isNew: false, cancelled: false }], ...more,
});
let kept: Map<string, string>;
let screen: ReturnType<typeof mount<ReturnType<typeof KitchenClient>>> | undefined;

beforeEach(() => {
  at.branch = 'mg';
  at.lang = 'en';
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
afterEach(() => {
  screen?.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = async () => {
  screen = mount(() => KitchenClient());
  await screen.settle();
  return screen;
};
const answers = (cards: unknown[], at = '2027-01-01T10:00:00.000100Z') => vi.spyOn(api, 'kitchen').mockResolvedValue({ lateMinutes: 15, cards, stations: [OVEN], at } as never);
const buttons = (at: unknown, label: string) => findAll(at, (n) => n.type === 'button' && words(n) === label);
const press = async (b: Node) => {
  (b.props.onClick as () => void)();
  await screen!.settle();
};
const cardsShown = () => findAll(screen!.tree, classed('kd-card')).map((c) => c.props['aria-label']);
const tooLate = () => new ApiError(409, 'It is too late to undo.', 'too_late');

describe('QA round 2, bug 3 — the station this tablet remembered was removed', () => {
  const server = () =>
    vi.spyOn(api, 'kitchen').mockImplementation(async (_at, station) => ({ lateMinutes: 15, stations: [OVEN], cards: station === REMOVED ? [] : [card('s1', 1), card('s2', 2)] }) as never);

  it('shows every order under “All stations”, forgets the station, and says so once', async () => {
    kept.set(`${STATION_KEY}.mg`, REMOVED);
    server();
    await open();
    expect(cardsShown()).toEqual(['#01', '#02']);
    expect(words(screen!.tree)).not.toContain(en.kitchen.empty);
    expect(buttons(screen!.tree, en.kitchen.stationAll)[0]!.props['aria-pressed']).toBe(true);
    expect(kept.has(STATION_KEY)).toBe(false);
    expect(kept.has(`${STATION_KEY}.mg`)).toBe(false);
    expect(words(screen!.tree)).toContain('The station this screen showed was removed. It now shows all stations.');
    await press(buttons(screen!.tree, 'OK')[0]!);
    expect(words(screen!.tree)).not.toContain('was removed');
    expect((hi.kitchen as unknown as Record<string, string>).stationRemoved).toBeTruthy();
  });

  it('a station still there is kept, and nothing is said', async () => {
    kept.set(STATION_KEY, OVEN.id);
    server();
    await open();
    expect(kept.get(`${STATION_KEY}.mg`)).toBe(OVEN.id);
    expect(words(screen!.tree)).not.toContain('was removed');
  });
});

describe('QA — a station chosen at one branch, then another branch on screen', () => {
  const BAR = { id: '22222222-2222-2222-2222-222222222222', name: 'Bar' };
  it('says nothing was removed, shows all of the other branch, and keeps the first branch’s choice', async () => {
    vi.spyOn(api, 'kitchen').mockImplementation(async (branch) => ({ lateMinutes: 15, stations: branch === 'mg' ? [OVEN] : [BAR], cards: [card(`${branch}-1`, branch === 'mg' ? 1 : 2)] }) as never);
    await open();
    await press(buttons(screen!.tree, 'Oven')[0]!);
    at.branch = 'air';
    await press(buttons(screen!.tree, en.kitchen.soundOff)[0]!);
    expect(words(screen!.tree)).not.toContain('was removed');
    expect(cardsShown()).toEqual(['#02']);
    expect(buttons(screen!.tree, en.kitchen.stationAll)[0]!.props['aria-pressed']).toBe(true);
    at.branch = 'mg';
    await press(buttons(screen!.tree, en.kitchen.soundOn)[0]!);
    expect(buttons(screen!.tree, 'Oven')[0]!.props['aria-pressed']).toBe(true);
    expect(cardsShown()).toEqual(['#01']);
  });
});

describe('round 6 — the one station key of an earlier build', () => {
  const BAR = { id: '22222222-2222-2222-2222-222222222222', name: 'Bar' };
  const server = () =>
    vi.spyOn(api, 'kitchen').mockImplementation(async (branch, station) => ({
      lateMinutes: 15, stations: branch === 'mg' ? [OVEN] : [BAR], cards: station ? [card(`${branch}-bar`, 3)] : [card(`${branch}-all`, 9), card(`${branch}-bar`, 3)],
    }) as never);

  it('chosen at another branch: nothing is said or lost here, and it is taken up when that branch opens', async () => {
    kept.set(STATION_KEY, BAR.id);
    server();
    await open();
    expect(words(screen!.tree)).not.toContain('was removed');
    expect(kept.get(STATION_KEY)).toBe(BAR.id);
    expect(cardsShown()).toEqual(['#09', '#03']);
    at.branch = 'air';
    await press(buttons(screen!.tree, en.kitchen.soundOff)[0]!);
    expect(buttons(screen!.tree, 'Bar')[0]!.props['aria-pressed']).toBe(true);
    expect(cardsShown()).toEqual(['#03']);
    expect(kept.get(`${STATION_KEY}.air`)).toBe(BAR.id);
    expect(kept.has(STATION_KEY)).toBe(false);
  });

  it('is not read while drawing, only after the screen is on', () => {
    const src = readFileSync(new URL('./KitchenClient.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/useMemo\([^\n]*savedStation/);
    expect(src).toMatch(/useEffect\(\(\) => \{[^}]*savedStation\(location\)/);
  });

  it('the cards of all stations are never drawn while the saved one is being taken up', async () => {
    kept.set(STATION_KEY, OVEN.id);
    const calls = server();
    screen = mount(() => KitchenClient());
    const drawn: unknown[][] = [];
    for (let i = 0; i < 10; i += 1) {
      await screen.settle();
      drawn.push(cardsShown());
    }
    expect(drawn.every((d) => !d.includes('#09'))).toBe(true);
    expect(calls).toHaveBeenLastCalledWith('mg', OVEN.id);
  });
});

describe('round 6 review — a slow read for the branch before, answered after the branch changed', () => {
  it('never leaves the new branch on “Loading the orders…”', async () => {
    const BAR = { id: '22222222-2222-2222-2222-222222222222', name: 'Bar' };
    kept.set(`${STATION_KEY}.mg`, REMOVED);
    let answerMg: (v: unknown) => void = () => {};
    vi.spyOn(api, 'kitchen').mockImplementation((branch) =>
      branch === 'mg'
        ? (new Promise((r) => (answerMg = r)) as never)
        : (Promise.resolve({ lateMinutes: 15, stations: [BAR], cards: [card('air-1', 4)] }) as never),
    );
    await open();
    // The branch's answer comes in just as the screen turns to the other branch, before it reads anything there.
    const getItem = localStorage.getItem;
    vi.stubGlobal('localStorage', { ...localStorage, getItem: (k: string) => {
      if (k === `${STATION_KEY}.air`) queueMicrotask(() => answerMg({ lateMinutes: 15, stations: [OVEN], cards: [] }));
      return getItem(k);
    } });
    at.branch = 'air';
    await press(buttons(screen!.tree, en.kitchen.soundOff)[0]!);
    expect(cardsShown()).toEqual(['#04']);
    // And nothing of branch A is said on branch B.
    expect(words(screen!.tree)).not.toContain('was removed');
  });
});

describe('owner D-A — a card the kitchen has on paper', () => {
  it('stays, with Ready, and is counted neither as waiting nor as late', async () => {
    answers([card('s1', 1, { late: true }), card('s2', 2, { onPaper: true, late: true })]);
    await open();
    expect(cardsShown()).toEqual(['#01', '#02']);
    expect(findAll(screen!.tree, classed('kd-count')).map(words)).toEqual(['1 waiting', '1 late']);
    const paper = findAll(screen!.tree, classed('is-paper'))[0]!;
    expect(classed('is-late')(paper)).toBe(false);
    expect(words(paper)).not.toMatch(/late/i);
    expect(buttons(paper, en.kitchen.ready)).toHaveLength(1);
  });
});

describe('owner D-A — the chips and “new” agree with the cards on screen', () => {
  it('two takeaway orders, both on paper: nothing waiting or new, and the chips count the two they show', async () => {
    const dish = (id: string) => [{ id, name: 'Pizza', qty: 1, done: false, isNew: true, cancelled: false }];
    answers([card('s1', 1, { onPaper: true, orderType: 'takeaway', dishes: dish('a') }), card('s2', 2, { onPaper: true, orderType: 'takeaway', dishes: dish('b') })]);
    await open();
    expect(findAll(screen!.tree, classed('kd-count')).map(words)).toEqual(['0 waiting']);
    expect(findAll(screen!.tree, classed('kd-filter')).filter((n) => !classed('kd-station-pick')(n)).map(words)).toEqual(['All 2', `${en.kitchen.type.takeaway} 2`]);
    expect(findAll(screen!.tree, classed('kd-new'))).toEqual([]);
  });
});

describe('house rule — the Inventory report’s notes are set in Growza tokens', () => {
  it('no one-off size or margin', () => {
    const css = readFileSync(new URL('../styles/99-food-cost.css', import.meta.url), 'utf8');
    const rules = css.split('\n').filter((l) => /^\.fc2-(note|stats dd\.fc2-note|counted|left)\b/.test(l));
    expect(rules).toHaveLength(4);
    for (const rule of rules) expect(rule).not.toMatch(/(font-size|margin[a-z-]*):[^;]*\drem/);
  });
});

describe('QA round 5 — the default station on a card, in Hindi', () => {
  it('is the filter’s word; a station the owner named stays as typed', async () => {
    at.lang = 'hi';
    const dish = (id: string, station: string, defaultStation: boolean) => ({ id, name: 'Pizza', qty: 1, done: false, isNew: false, cancelled: false, station, defaultStation });
    answers([card('s1', 1, { dishes: [dish('a', 'Kitchen', true), dish('b', 'Oven', false)] })]);
    await open();
    expect(findAll(screen!.tree, classed('kd-station')).map(words)).toEqual(['किचन', 'Oven']);
  });
});

describe('code review R1 — a refused Undo from the queue never takes the card just pressed’s note away', () => {
  it('#12 keeps its 10 s Undo; “#10 is too late” is said beside it', async () => {
    answers([card('s12', 12)]);
    await open();
    kept.set(Q, JSON.stringify([{ actionId: 'u10', kind: 'undo', saleId: 's10', undoes: 'r10', label: '#10', at: new Date().toISOString() }]));
    vi.spyOn(api, 'kitchenReady').mockImplementation(async (_sale, ready) => {
      if (!ready) throw tooLate();
      return { saleId: 's12' };
    });
    await press(buttons(screen!.tree, en.kitchen.ready)[0]!);
    const note = findAll(screen!.tree, classed('kd-undo'))[0]!;
    expect(words(note)).toContain('#12');
    expect(buttons(note, en.kitchen.undo)).toHaveLength(1);
    expect(words(screen!.tree)).toContain(createTranslator({ locale: 'en', messages: en, namespace: 'kitchen' })('undoTooLate', { label: '#10' }));
  });
});

describe('code review R3 — a press says it saw the card it is on', () => {
  it('a card put back by Undo, newer than the screen’s last read: its own time is sent', async () => {
    answers([card('s12', 12, { at: '2027-01-01T10:05:00.000200Z' })], '2027-01-01T10:00:00.000100Z');
    await open();
    vi.spyOn(api, 'kitchenReady').mockRejectedValue(new TypeError('Failed to fetch'));
    await press(buttons(screen!.tree, en.kitchen.ready)[0]!);
    expect(readQueue(Q).map((a) => a.seen)).toEqual(['2027-01-01T10:05:00.000200Z']);
  });
});

describe('code review R5 — an Undo kept by an earlier build has no order name', () => {
  it('the refusal never reads “Too late to undo .”', async () => {
    kept.set(Q, JSON.stringify([{ actionId: 'u1', kind: 'undo', saleId: 's1', at: new Date().toISOString() }]));
    vi.spyOn(api, 'kitchenReady').mockRejectedValue(tooLate());
    answers([]);
    await open();
    expect(words(screen!.tree)).toContain('Too late to undo that order. It stays Ready.');
    expect((hi.kitchen as unknown as Record<string, string>).undoTooLateOrder).toBeTruthy();
  });
});
