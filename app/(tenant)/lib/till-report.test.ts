import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';

/** Jira GRW-799 (FR-1) — what a till says of the bills it holds: when, how often, and no word of whose they are. */
const tillReport = vi.fn();
vi.mock('./api', async () => {
  class ApiError extends Error {
    constructor(public status: number, message: string, public code?: string) {
      super(message);
    }
  }
  return { ApiError, api: { tillReport: (...a: unknown[]) => tillReport(...a) } };
});
/*
 * Jira GRW-803 (review S6) — a sign-out closes the customers of waiting bills first, and waits for it: that is `till-people-sign-out.test.ts`'s.
 * Here it is instant, so the clock below times the report alone (the fake store answers on the real event loop, not the fake clock).
 */
vi.mock('./till-people', async (actual) => ({ ...(await actual<typeof import('./till-people')>()), forgetOnSignOut: async () => undefined }));
const NOW = Date.parse('2026-12-29T10:40:00.000Z');
const WHO = { tenantId: 'biz', userId: 'asha', branches: ['mg'], heldTo: null as string | null };
let device: ReturnType<typeof offlineDevice>;
let now = NOW;
beforeEach(() => {
  vi.resetModules();
  now = NOW;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  device = offlineDevice();
  device.storage.setItem('growza.till.device', 'dev');
  device.storage.setItem('growza.till.letter.mg', 'A');
  tillReport.mockReset();
  tillReport.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const load = () => import('./till-report');
const keep = async (id: string, more: Parameters<typeof aBill>[1] = {}) => expect(await (await import('./offline-bills')).keep(aBill(id, more))).toMatchObject({ ok: true });
const said = (n = 0) => tillReport.mock.calls[n]![1] as { waiting: { count: number; amountMinor: number }; refused: number; damaged: number; oldestAt: string | null; open: boolean; tokens: unknown[]; location: string };
/** Marks a bill as the server answered. */
const mark = async (id: string, code: string) => (await import('./offline-bills')).markRefused(id, 'x', code);

describe('what it says', () => {
  it('AC-1: how many bills wait and what they come to, the oldest, and the last token given; nothing of the customer or the goods', async () => {
    await keep('one', { takenAt: '2026-12-29T09:00:00.000Z' });
    await keep('two', { takenAt: '2026-12-29T10:00:00.000Z' });
    await (await load()).tellTills(WHO);
    expect(tillReport.mock.calls[0]![0]).toBe('dev');
    expect(said()).toMatchObject({ location: 'mg', waiting: { count: 2, amountMinor: 48_000 }, refused: 0, damaged: 0, oldestAt: '2026-12-29T09:00:00.000Z', open: false, tokens: [{ day: '2026-12-29', given: 2, held: 2 }] });
    expect(JSON.stringify(said())).not.toMatch(/Meena|9845311101|Cricket/);
  });
  it('a refused bill still waits, for its money is in no figure; one the server has, saved or given over, does not', async () => {
    for (const id of ['refused', 'given', 'saved']) await keep(id);
    await mark('refused', 'invalid_request');
    await mark('given', 'cannot_be_saved');
    await mark('saved', 'idempotency_key_in_use');
    await (await load()).tellTills(WHO);
    expect(said()).toMatchObject({ waiting: { count: 1, amountMinor: 24_000 }, refused: 3, tokens: [{ given: 3, held: 1 }] });
  });
  it('another business’s bills, and another branch’s, are not this till’s', async () => {
    await keep('mine');
    await keep('theirs', { tenantId: 'other' });
    await keep('airport', { branch: 'airport' });
    await (await load()).tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(1);
    expect(said().waiting.count).toBe(1);
  });
  it('a branch this sign-in does not work at is not spoken for: the server would refuse it', async () => {
    await keep('one');
    await (await load()).tellTills({ ...WHO, heldTo: 'airport' });
    expect(tillReport).not.toHaveBeenCalled();
  });
  it('bills that cannot be read now are not "0 waiting": nothing is said', async () => {
    await keep('one');
    device.idb.faults.open = 'blocked';
    vi.resetModules();
    await (await load()).tellTills(WHO);
    expect(tillReport).not.toHaveBeenCalled();
  });
});

describe('when', () => {
  it('at once, then only on a change and at most once a minute; and every two minutes to say it is there', async () => {
    const { tellTills } = await load();
    expect(await tellTills(WHO)).toBe(120_000);
    now += 10_000;
    await keep('one');
    expect(await tellTills(WHO), 'the rest of the minute').toBe(50_000);
    expect(tillReport).toHaveBeenCalledTimes(1);
    now += 50_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(2);
    now += 60_000;
    expect(await tellTills(WHO), 'nothing new').toBe(60_000);
    expect(tillReport).toHaveBeenCalledTimes(2);
    now += 60_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(3);
  });
  it('two tabs are one till: the other does not say it again', async () => {
    await (await load()).tellTills(WHO);
    vi.resetModules();
    await (await load()).tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(1);
  });
  it('one that got no answer is said again after a minute, not sooner', async () => {
    tillReport.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { tellTills } = await load();
    expect(await tellTills(WHO)).toBe(60_000);
    now += 60_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(2);
  });
  it('one that never answers does not hold up the next', async () => {
    tillReport.mockImplementationOnce(() => new Promise(() => undefined));
    const { tellTills } = await load();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = tellTills(WHO);
    await vi.waitFor(() => expect(tillReport).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    expect(await first).toBe(60_000);
    now += 60_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(2);
  });
  it('a clock that was set back does not silence the till', async () => {
    const { tellTills } = await load();
    await tellTills(WHO);
    now -= 3_600_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(2);
  });
  it('the till’s screen: up while it is open in any tab, down when it is left, and at once when the page is closed', async () => {
    const { tellTills, tillUp, tillLeft, sayGone } = await load();
    tillUp('mg');
    await tellTills(WHO);
    expect(said().open).toBe(true);
    now += 1_000;
    sayGone();
    expect(said(1)).toMatchObject({ open: false });
    expect(tillReport.mock.calls[1]![2], 'the browser finishes it with the page gone').toBe(true);
    now += 1_000;
    tillUp('mg');
    await tellTills(WHO);
    expect(said(2).open, 'opened again: not after a minute').toBe(true);
    now += 60_000;
    tillLeft('mg');
    await tellTills(WHO);
    expect(said(3).open).toBe(false);
    sayGone();
    expect(tillReport, 'not up: nothing to take back').toHaveBeenCalledTimes(4);
  });
  it('the till is left, or opened again, inside the minute: each is said at once, and not again', async () => {
    const { tellTills, tillUp, tillLeft } = await load();
    tillUp('mg');
    await tellTills(WHO);
    now += 5_000;
    tillLeft('mg');
    await tellTills(WHO);
    expect(said(1).open).toBe(false);
    now += 5_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(2);
    tillUp('mg');
    await tellTills(WHO);
    expect(said(2).open, 'the internet may go in the next seconds, and nobody would miss this till').toBe(true);
    now += 5_000;
    await tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(3);
  });
  it('left, and the page closed before that was said: the closing call says it', async () => {
    const { tellTills, tillUp, tillLeft, sayGone } = await load();
    tillUp('mg');
    await tellTills(WHO);
    now += 5_000;
    tillLeft('mg');
    void sayGone();
    expect(said(1)).toMatchObject({ open: false });
    void sayGone();
    expect(tillReport, 'once').toHaveBeenCalledTimes(2);
  });
  it('"closed" never overtakes "open" on the way', async () => {
    let answer = () => undefined as void;
    tillReport.mockImplementationOnce(() => new Promise<void>((done) => (answer = done)));
    const { tellTills, tillUp, tillLeft } = await load();
    tillUp('mg');
    const first = tellTills(WHO);
    await vi.waitFor(() => expect(tillReport).toHaveBeenCalledTimes(1));
    tillLeft('mg');
    const second = tellTills(WHO);
    await new Promise((r) => setTimeout(r, 20));
    expect(tillReport).toHaveBeenCalledTimes(1);
    answer();
    await Promise.all([first, second]);
    expect(said(1).open).toBe(false);
  });
  it('no letter, no till', async () => {
    device.storage.removeItem('growza.till.letter.mg');
    await (await load()).tellTills(WHO);
    expect(tillReport).not.toHaveBeenCalled();
  });
});

describe('a browser that is no till', () => {
  it('gets no till id from being signed in: only the till makes one', async () => {
    device.storage.removeItem('growza.till.device');
    device.storage.removeItem('growza.till.letter.mg');
    const { tellTills, sayGone } = await load();
    await tellTills(WHO);
    await sayGone();
    expect(device.storage.getItem('growza.till.device')).toBeNull();
    // A letter with no id: site data half cleared. Still not made here.
    device.storage.setItem('growza.till.letter.mg', 'A');
    await tellTills(WHO);
    expect(device.storage.getItem('growza.till.device')).toBeNull();
    expect(tillReport).not.toHaveBeenCalled();
  });
});

describe('signing out from the till', () => {
  const order: string[] = [];
  beforeEach(() => {
    order.length = 0;
    Object.assign(device.window, { location: { assign: () => void order.push('left') } });
    vi.stubGlobal('sessionStorage', device.storage);
    vi.stubGlobal('localStorage', device.storage);
    vi.stubGlobal('fetch', async () => (order.push('logout'), new Response(null, { status: 204 })));
  });
  const atTheTill = async () => {
    const till = await load();
    till.tillUp('mg');
    await till.tellTills(WHO);
    tillReport.mockClear();
    return till;
  };
  const signOut = async () => (await import('./sign-out')).signOut();

  it('says that it is closed while the session still stands, and nothing after', async () => {
    const till = await atTheTill();
    tillReport.mockImplementation(async (_k: string, r: { open: boolean }) => void order.push(r.open ? 'open' : 'closed'));
    await signOut();
    expect(order).toEqual(['closed', 'logout', 'left']);
    now += 600_000;
    await till.tellTills(WHO);
    void till.sayGone();
    expect(tillReport).toHaveBeenCalledTimes(1);
  });
  it('from a tab where the till is not open: the session ends for the other one too', async () => {
    const other = await atTheTill();
    vi.resetModules();
    const mine = await load();
    await mine.tellTills(WHO);
    void mine.sayGone();
    expect(tillReport, 'closing this tab closes no till').not.toHaveBeenCalled();
    await signOut();
    expect(said()).toMatchObject({ open: false });
    // The other tab looks before it hears of it: it does not open the till again.
    now += 1_000;
    await other.tellTills(WHO);
    expect(tillReport).toHaveBeenCalledTimes(1);
  });
  it('is not stopped by a report that fails', async () => {
    await atTheTill();
    tillReport.mockRejectedValue(new TypeError('Failed to fetch'));
    await signOut();
    expect(order).toEqual(['logout', 'left']);
  });
  it('waits two seconds at most for one that does not answer', async () => {
    await atTheTill();
    tillReport.mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const out = signOut();
      await vi.advanceTimersByTimeAsync(1_900);
      expect(order).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      await out;
      expect(order).toEqual(['logout', 'left']);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('the bills are as they were: a report changes nothing on the device', async () => {
  await keep('one');
  const before = JSON.stringify(device.idb.rows<BillRow>('bills'));
  await (await load()).tellTills(WHO);
  expect(JSON.stringify(device.idb.rows<BillRow>('bills'))).toBe(before);
});
