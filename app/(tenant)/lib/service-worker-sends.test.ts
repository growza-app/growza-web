import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow } from './offline-bill-check';
import { fromDashboard } from './dashboard-root';
import { aBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-797 (FR-1) — the real `public/sw.js` with the app closed: it sends what the page said is kept, under the same sign-in alone,
 * never beside a page, and takes off the device only what the server has.
 */
const SOURCE = readFileSync(fromDashboard('public/sw.js'), 'utf8');
const ALLOWED = { userId: 'asha', tenantId: 'biz' };
type Reply = { status: number; body?: unknown; after?: string };
let device: ReturnType<typeof offlineDevice>;
let store: typeof import('./offline-bills');
let asked: string[];
let posted: string[];
let bodies: unknown[];
let told: unknown[];
let session: Reply;
let answer: (key: string) => Reply | Promise<Reply>;
let windows: Array<{ visibilityState: string }>;
let lockTaken: boolean;

/** The browser says there is internet again. `later`: the worker asked to be called once more. */
async function sync(tag = 'growza-till-send', meanwhile?: () => Promise<unknown>): Promise<'done' | 'later'> {
  const listeners: Record<string, (e: unknown) => void> = {};
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn),
    clients: { matchAll: async () => windows },
    location: { origin: 'https://app.test' },
    navigator: { locks: { request: (_n: string, _h: unknown, work: (l: unknown) => unknown) => Promise.resolve(work(lockTaken ? null : {})) } },
  };
  const net = async (path: string, init: RequestInit = {}) => {
    asked.push(`${init.method ?? 'GET'} ${path}`);
    if (path === '/api/v1/me') await meanwhile?.();
    if (path === '/api/v1/me') return Response.json(session.body ?? null, { status: session.status });
    if (path === '/api/v1/auth/refresh') {
      session = signedIn();
      return Response.json({});
    }
    const { idempotencyKey } = JSON.parse(String(init.body)) as { idempotencyKey: string };
    posted.push(idempotencyKey);
    bodies.push(JSON.parse(String(init.body)));
    const { status, body, after } = await answer(idempotencyKey);
    if (status === -1) throw new DOMException('Aborted', 'AbortError'); // the limit ran out
    if (status === 0) throw new TypeError('Failed to fetch');
    return Response.json(body ?? null, { status, headers: after ? { 'Retry-After': after } : {} });
  };
  class Tabs {
    postMessage = (m: unknown) => void told.push(m);
    close() {}
  }
  new Function('self', 'caches', 'fetch', 'BroadcastChannel', SOURCE)(self, {}, net, Tabs);
  let work: Promise<unknown> = Promise.resolve();
  listeners.sync!({ tag, waitUntil: (p: Promise<unknown>) => (work = p) });
  return work.then(() => 'done' as const, () => 'later' as const);
}
const signedIn = (over: object = {}): Reply => ({ status: 200, body: { member: { userId: 'asha' }, tenant: { id: 'biz' }, ...over } });
const holds = () => device.idb.rows<BillRow>('bills').map((b) => `${b.id} ${b.state}`);
const allow = async () => store.allowBackground(ALLOWED, (await store.list()).bills);

beforeEach(async () => {
  vi.resetModules();
  device = offlineDevice();
  store = await import('./offline-bills');
  [asked, posted, bodies, told, windows, lockTaken] = [[], [], [], [], [], false];
  session = signedIn();
  answer = (key) => ({ status: 201, body: { appointmentId: `sale-${key}`, tokenNo: null, offlineToken: key === 'b' ? 'A07' : null } });
  for (const [i, id] of ['a', 'b'].entries()) await store.keep(aBill(id, { takenAt: `2026-12-29T10:0${i}:00.000Z`, ...(id === 'b' ? { lines: aBill(id).lines.map((l) => ({ ...l, offers: [{ offerId: 'o1', kind: 'bogo' as const, offMinor: 0 }] })) } : {}) }));
  await allow();
});
afterEach(() => vi.unstubAllGlobals());

describe('the browser sends the kept bills with the app closed', () => {
  it('oldest first, as the page would: off the device, with the new number to tell the customer, and every open page told', async () => {
    expect(await sync()).toBe('done');
    expect(posted).toEqual(['a', 'b']);
    expect(holds()).toEqual([]);
    expect(device.idb.rows<{ id: string }>('gone').map((g) => g.id)).toEqual(['a', 'b']);
    expect(device.idb.rows('notices')).toEqual([{ id: 'b', branch: 'mg', tenantId: 'biz', was: 'A02', now: 'A07', saleId: 'sale-b' }]);
    expect(told.at(-1)).toBe('all_sent');
  });

  it.each([
    ['a page is in view: it sends', () => void (windows = [{ visibilityState: 'visible' }])],
    ['a page holds the lock', () => void (lockTaken = true)],
  ])('%s — nothing is sent here, and the browser asks again later', async (_name, now) => {
    now();
    expect(await sync()).toBe('later');
    expect(posted).toEqual([]);
    expect(holds()).toHaveLength(2);
  });

  it('Jira GRW-798 — with what is on the customer’s paper, the same as the page sends it', async () => {
    const page = (await store.list()).bills.map((b) => b.body);
    await sync();
    expect(bodies).toEqual(page);
    expect(bodies[0]).toMatchObject({ offline: { bill: { totalMinor: 24_000, lines: [{ name: 'Cricket Bat' }] } } });
    expect(bodies[1]).toMatchObject({ offline: { bill: { lines: [{ name: 'Cricket Bat', offers: [{ offerId: 'o1', kind: 'bogo', offMinor: 0 }] }] } } });
  });

  it('Jira GRW-801 (FR-4) — with each line’s GST as the till worked it out, and the rules’ version, the same as the page sends it', async () => {
    const gst = { rateBp: 1200, taxableMinor: 21_429, taxMinor: 2_571 };
    await store.keep(aBill('c', { takenAt: '2026-12-29T10:05:00.000Z', lines: aBill('c').lines.map((l) => ({ ...l, gst })), rulesVersion: 1 }));
    await allow();
    const page = (await store.list()).bills.map((b) => b.body);
    await sync();
    expect(bodies).toEqual(page);
    expect(bodies[2]).toMatchObject({ offline: { bill: { rulesVersion: 1, lines: [{ name: 'Cricket Bat', rateBp: 1200, taxableMinor: 21_429, taxMinor: 2_571 }] } } });
    expect((bodies[0] as { offline: { bill: object } }).offline.bill).not.toHaveProperty('rulesVersion');
  });

  it('security review of GRW-801 (#1) — a paper that said "GST included" says so with the bill, the same as the page sends it', async () => {
    await store.keep(aBill('d', { takenAt: '2026-12-29T10:06:00.000Z', gstShown: true }));
    await allow();
    const page = (await store.list()).bills.map((b) => b.body);
    await sync();
    expect(bodies).toEqual(page);
    expect(bodies.at(-1)).toMatchObject({ offline: { bill: { gstShown: true } } });
    expect((bodies[0] as { offline: { bill: object } }).offline.bill).not.toHaveProperty('gstShown');
  });

  it('the app is behind another one: it sends', async () => {
    windows = [{ visibilityState: 'hidden' }];
    expect(await sync()).toBe('done');
    expect(posted).toEqual(['a', 'b']);
  });

  it.each([
    ['somebody else of the same business', signedIn({ member: { userId: 'ravi' } })],
    ['another business', signedIn({ tenant: { id: 'other' } })],
    ['a support session', signedIn({ impersonation: { businessName: 'x', role: 'owner' } })],
    ['nobody', { status: 403, body: { error: 'forbidden' } }],
  ])('BR-3: signed in now is %s — nothing is sent', async (_name, who) => {
    session = who;
    expect(await sync()).toBe('done');
    expect(posted).toEqual([]);
    expect(holds()).toHaveLength(2);
  });

  it('the session of an hour is over: renewed once, then sent', async () => {
    session = { status: 401 };
    expect(await sync()).toBe('done');
    expect(asked.slice(0, 3)).toEqual(['GET /api/v1/me', 'POST /api/v1/auth/refresh', 'GET /api/v1/me']);
    expect(holds()).toEqual([]);
  });

  it('signed out while it asks who is signed in: the session is not renewed', async () => {
    session = { status: 401 };
    await sync('growza-till-send', () => store.forgetBackground());
    expect(asked).toEqual(['GET /api/v1/me']);
    expect(holds()).toHaveLength(2);
  });

  it.each([
    ['somebody else signs in', () => void (session = signedIn({ member: { userId: 'ravi' } }))],
    ['they sign out, with no answer from the server', async () => void (await store.forgetBackground())],
  ])('%s while the bills go: the rest is not sent', async (_name, then) => {
    answer = async (key) => {
      await then();
      return { status: 201, body: { appointmentId: `sale-${key}` } };
    };
    expect(await sync()).toBe('done');
    expect(posted).toEqual(['a']);
    expect(holds()).toEqual(['b waiting']);
  });

  it('signed out: the record is gone and is not made again, the bills stay, and the worker sends nothing though the cookies live', async () => {
    await store.forgetBackground();
    await allow();
    expect(device.idb.rows<{ id: string }>('sender').map((r) => r.id)).not.toContain('background');
    expect(await sync()).toBe('done');
    expect(asked).toEqual([]);
    expect(holds()).toHaveLength(2);
  });

  it('the wait the server gave (429) is kept for the pages, and one a page was given is kept here', async () => {
    answer = () => ({ status: 429, body: { error: 'rate_limited' }, after: '40' });
    expect(await sync()).toBe('later');
    const until = await store.heldUntil();
    expect(until - Date.now()).toBeGreaterThan(35_000);
    expect(await sync()).toBe('later');
    expect(posted).toEqual(['a']);
  });

  it('a desk moved to another branch since: the bills of the one it left stay', async () => {
    session = signedIn({ member: { userId: 'asha', role: 'receptionist', locationId: 'airport' } });
    expect(await sync()).toBe('done');
    expect(posted).toEqual([]);
    expect(holds()).toHaveLength(2);
  });

  it('only what the page said is kept: a write that failed and landed after all is not sent, nor a bill kept since', async () => {
    await store.keep(aBill('c', { takenAt: '2026-12-29T10:05:00.000Z' }));
    const b = device.idb.rows<BillRow>('bills').find((r) => r.id === 'b')!;
    device.idb.poke('bills', { ...b, write: 'another-write' });
    await sync();
    expect(posted).toEqual(['a']);
    expect(holds().sort()).toEqual(['b waiting', 'c waiting']);
  });

  it.each([
    ['nobody answers in time', { status: -1 }, 'later', ['a', 'b']],
    ['a web filter answers for', { status: 403 }, 'later', ['a']],
    ['refused', { status: 409, body: { error: 'idempotency_key_in_use' } }, 'done', ['a', 'b']],
    ['failed on', { status: 500, body: { error: 'internal_error' } }, 'later', ['a', 'b']],
    ['not answered', { status: 0 }, 'later', ['a']],
    ['asked to wait for', { status: 429 }, 'later', ['a']],
    ['answered by the network’s own page', { status: 200, body: { hello: 1 } }, 'later', ['a']],
  ])('a bill %s stays as it is, for the page', async (_name, reply, end, tried) => {
    answer = (key) => (key === 'a' ? reply : { status: 200, body: { appointmentId: 's', replayed: true } });
    expect(await sync()).toBe(end);
    expect(posted).toEqual(tried);
    expect(holds()).toContain('a waiting');
  });

  it('a bill whose next try is not yet waits for it (FR-3)', async () => {
    await store.markWaiting('a', { tries: 2, nextAt: Date.now() + 30_000 });
    await sync();
    expect(posted).toEqual(['b']);
  });

  it('a device that keeps nothing: no store is made, and nobody is asked who is signed in', async () => {
    device = offlineDevice();
    expect(await sync()).toBe('done');
    expect(asked).toEqual([]);
    expect(device.idb.disk.version).toBe(0);
  });

  it('another tag, or a browser without locks: nothing', async () => {
    expect(await sync('something-else')).toBe('done');
    expect(asked).toEqual([]);
    expect(SOURCE).toContain('if (!locks) return;');
  });

  it('the same lock, limit and pace as the page', () => {
    const page = readFileSync(fromDashboard('app/(tenant)/lib/offline-sender.ts'), 'utf8');
    for (const text of [page, SOURCE]) expect(text).toContain("= 'growza-till-send';");
    // Two requests for a bill here (who is signed in, and the bill): 300 a minute at most, what one sign-in may make.
    expect(Number(/SEND_GAP_MS = (\d+);/.exec(SOURCE)![1])).toBeGreaterThanOrEqual(400);
    expect(readFileSync(fromDashboard('app/(tenant)/lib/answer-limit.ts'), 'utf8')).toContain('ANSWER_LIMIT_MS = 15_000');
    expect(SOURCE).toContain('SEND_LIMIT_MS = 15_000');
  });
});
