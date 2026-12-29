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
  it('no letter, no till', async () => {
    device.storage.removeItem('growza.till.letter.mg');
    await (await load()).tellTills(WHO);
    expect(tillReport).not.toHaveBeenCalled();
  });
});

it('the bills are as they were: a report changes nothing on the device', async () => {
  await keep('one');
  const before = JSON.stringify(device.idb.rows<BillRow>('bills'));
  await (await load()).tellTills(WHO);
  expect(JSON.stringify(device.idb.rows<BillRow>('bills'))).toBe(before);
});
