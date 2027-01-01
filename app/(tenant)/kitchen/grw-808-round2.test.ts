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
  const messages = (await import('../../../messages/en.json')).default;
  return { ...actual, useLocale: () => 'en', useTranslations: (namespace: string) => actual.createTranslator({ locale: 'en', messages, namespace: namespace as never }) };
});
vi.mock('../components/BranchProvider', () => ({ useBranch: () => ({ choice: null, one: 'mg' }) }));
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
    kept.set(STATION_KEY, REMOVED);
    server();
    await open();
    expect(cardsShown()).toEqual(['#01', '#02']);
    expect(words(screen!.tree)).not.toContain(en.kitchen.empty);
    expect(buttons(screen!.tree, en.kitchen.stationAll)[0]!.props['aria-pressed']).toBe(true);
    expect(kept.has(STATION_KEY)).toBe(false);
    expect(words(screen!.tree)).toContain('The station this screen showed was removed. It now shows all stations.');
    await press(buttons(screen!.tree, 'OK')[0]!);
    expect(words(screen!.tree)).not.toContain('was removed');
    expect((hi.kitchen as unknown as Record<string, string>).stationRemoved).toBeTruthy();
  });

  it('a station still there is kept, and nothing is said', async () => {
    kept.set(STATION_KEY, OVEN.id);
    server();
    await open();
    expect(kept.get(STATION_KEY)).toBe(OVEN.id);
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
