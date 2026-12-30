import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TillPack } from '../lib/api';
import { offlineDevice } from '../lib/test-support/offline-device';

/** Jira GRW-800, review of 2026-12-30 — when a page renews what the till keeps, when it takes it away, and when it leaves it alone. */
const DB = 'growza-till-copy';
let session: Record<string, unknown> | null;
let mayBill = true;
const asked: string[] = [];
let answer: (branch: string) => Promise<TillPack>;
/** The mock of React outlives `resetModules`: a page is run by the same copy of this file as its hooks. */
const hooks = vi.hoisted(() => ({ of: null as null | typeof import('../lib/run-component') }));
vi.mock('react', async (real) => (hooks.of = await import('../lib/run-component')).withHooks(await real<object>()));
vi.mock('./SessionProvider', () => ({ useSession: () => session, useMayBill: () => mayBill }));
vi.mock('../lib/keep-shell', () => ({ keepShell: () => undefined, askAgain: () => undefined }));
vi.mock('../lib/api', async (real) => ({ ...(await real<object>()), api: { tillPack: (b: string) => (asked.push(b), answer(b)) } }));

let device: ReturnType<typeof offlineDevice>;
const asha = { userId: 'asha', tenantId: 'biz', phone: '+919800000001', role: 'owner', name: 'Asha', branches: [{ id: 'mg' }, { id: 'air' }] };
const pack = (user: string, branch: string): TillPack => ({ version: 'v', of: { user, tenant: 'biz', branch }, full: true, rows: 0, check: 0, products: [], removed: [], categories: [], addons: { groups: [], products: {} } });
const login = { labels: {}, workBranchName: null, branchCount: 2, whatsappDemo: false, products: true, returnWindowDays: 7, returnBranch: null };
const page = async () => {
  vi.resetModules();
  const { KeepTillCopy } = await import('./KeepTillCopy');
  const props = { login };
  const shown = hooks.of!.run(KeepTillCopy, props);
  /** `router.refresh()`: the server draws the page again, for whoever is signed in now. */
  return { redraw: () => ((props.login = { ...login }), void shown.words()) };
};
/** Timers and the store take turns. */
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 60; i += 1) await new Promise((r) => setImmediate(r));
};
const packs = () => device.idb.rows<{ branch: string }>('packs', DB).map((p) => p.branch);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  device = offlineDevice();
  vi.stubGlobal('navigator', { onLine: true });
  device.storage.setItem('growza.till.letter.mg', 'A');
  session = asha;
  mayBill = true;
  asked.length = 0;
  answer = async (b) => pack('asha', b);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('the server is away and the page does not know who is signed in: the copy stays, for this is what it is for', async () => {
  await page();
  await pass(2_000);
  expect(packs()).toEqual(['mg']);
  session = { ...asha, userId: null, tenantId: null, phone: null, role: null, branches: [] };
  mayBill = false;
  await page();
  await pass(2_000);
  expect(packs()).toEqual(['mg']);
});

it('BR-1 — somebody who takes no bills is signed in: it goes', async () => {
  await page();
  await pass(2_000);
  session = { ...asha, userId: 'kiran', role: 'staff' };
  mayBill = false;
  await page();
  await pass(2_000);
  expect(packs()).toEqual([]);
});

it('another person has signed in since: this page asks once and stops', async () => {
  answer = async (b) => pack('vikram', b);
  await page();
  await pass(2_000);
  await pass(300_000);
  expect(asked).toEqual(['mg']);
  expect(packs()).toEqual([]);
});

it('refused: it goes, and this page does not make it again', async () => {
  await page();
  await pass(2_000);
  const { ApiError } = await import('../lib/api');
  answer = async () => Promise.reject(new ApiError(403, 'no'));
  await pass(16 * 60_000);
  answer = async (b) => pack('asha', b);
  await pass(16 * 60_000);
  expect(packs()).toEqual([]);
  expect(asked).toHaveLength(2);
});

it('taken away by another tab, it is made again at the next look; and not asked for more than every 15 minutes', async () => {
  await page();
  await pass(2_000);
  await pass(300_000);
  expect(asked).toEqual(['mg']);
  device.storage.removeItem('growza.till.copy');
  await pass(61_000);
  expect(asked).toEqual(['mg', 'mg']);
  expect(packs()).toEqual(['mg']);
});

/* Review, 2026-12-30 — signed out in another tab, and the next person signed in there: this tab is drawn as theirs with no page load. */
describe('a tab that was told of a sign-out', () => {
  const reload = vi.fn();
  const channels: Array<{ onmessage?: (e: MessageEvent) => void }> = [];
  const told = async () => {
    const tab = await page();
    await pass(2_000);
    channels.forEach((c) => c.onmessage?.({ data: 'signed_out' } as MessageEvent));
    await pass(0);
    expect(packs()).toEqual([]);
    return tab;
  };
  beforeEach(() => {
    reload.mockReset();
    channels.length = 0;
    vi.stubGlobal('BroadcastChannel', class { onmessage?: (e: MessageEvent) => void; constructor() { channels.push(this); } postMessage() {} });
    Object.assign(device.window, { location: { reload } });
  });

  it.each([
    ['the next person', { ...asha, userId: 'vikram', phone: '+919800000002' }],
    ['the same one again', asha],
  ])('drawn for %s, it is loaded anew: nothing of what ended is left on', async (_who, next) => {
    const tab = await told();
    expect(reload).not.toHaveBeenCalled();
    session = next;
    tab.redraw();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('not while the sign-out is owed, not when nobody is known, and not under an open bill', async () => {
    const tab = await told();
    Object.assign(device.document, { cookie: 'growza_sign_out_owed=1' });
    tab.redraw();
    Object.assign(device.document, { cookie: '' });
    session = { ...asha, userId: null, phone: null };
    tab.redraw();
    session = asha;
    const { markBillOnTill } = await import('../lib/open-bill');
    markBillOnTill(true);
    tab.redraw();
    expect(reload).not.toHaveBeenCalled();
    markBillOnTill(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a tab that was told of nothing is never loaded anew', async () => {
    const tab = await page();
    tab.redraw();
    expect(reload).not.toHaveBeenCalled();
  });
});
