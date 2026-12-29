import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-797 — the bills this device keeps are sent once each, oldest first, one at a time, by one sender: the order, the waits, the
 * lock and what each answer of the server does. `tab()` is one more tab of the same till; the server is `post`.
 */
const post = vi.fn();
class ApiError extends Error {
  retryAfterMs?: number;
  constructor(
    public status: number,
    message: string,
    public code?: string,
    _support?: unknown,
    _field?: unknown,
    public body?: unknown,
  ) {
    super(message);
  }
}
vi.mock('./api', () => ({ ApiError, api: { recordCounterSale: (...a: unknown[]) => post(...a), registerTill: vi.fn() } }));

const NOW = Date.parse('2026-12-29T10:30:00.000Z');
const SEC = 1_000;
const MIN = 60 * SEC;
const who = { tenantId: 'biz', branches: ['mg'] };
let device: ReturnType<typeof offlineDevice>;

/** The browser's Web Locks, one for every tab. */
function webLocks() {
  const held = new Set<string>();
  return {
    request: async (name: string, _how: { ifAvailable: boolean }, work: (lock: object | null) => Promise<unknown>) => {
      if (held.has(name)) return work(null);
      held.add(name);
      try {
        return await work({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}
const tab = async () => {
  vi.resetModules();
  const bills = await import('./offline-bills');
  const told: unknown[] = [];
  bills.watch((t) => told.push(t));
  return { ...(await import('./offline-sender')), ...bills, told };
};
type Tab = Awaited<ReturnType<typeof tab>>;
const keep = async (t: Tab, id: string, n = 0, more = {}) => expect(await t.keep(aBill(id, { takenAt: new Date(NOW - MIN * 60 + n * SEC).toISOString(), ...more }))).toMatchObject({ ok: true });
const sale = (b: { idempotencyKey: string }) => ({ appointmentId: `sale-${b.idempotencyKey}`, tokenNo: null, offlineToken: null });
const sent = () => post.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
const holds = () => device.idb.rows<BillRow>('bills').map((b) => `${b.id} ${b.state}`);
const row = (id: string) => device.idb.rows<BillRow>('bills').find((b) => b.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  device = offlineDevice();
  vi.stubGlobal('navigator', { locks: webLocks() });
  post.mockReset();
  post.mockImplementation(async (b) => sale(b));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('FR-3 — one bad bill never holds the others', () => {
  it('AC-3: ten bills, the third always fails: nine are saved in the order they were taken, the third has its next try', async () => {
    const t = await tab();
    for (let n = 1; n <= 10; n += 1) await keep(t, `b${n}`, n);
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      if (b.idempotencyKey === 'b3') throw new ApiError(500, 'Something went wrong', 'internal_error');
      return sale(b);
    });
    await t.sendKept(who);
    expect(sent()).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10']);
    expect(holds()).toEqual(['b3 waiting']);
    expect(row('b3')).toMatchObject({ tries: 1, nextAt: NOW + 10 * SEC });
  });

  it('10 s, 30 s, 2 min, 10 min, then every 30 min; stored, so a reload does not begin the wait again', async () => {
    let t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(new ApiError(503, 'Busy', 'busy'));
    for (const [i, wait] of [10 * SEC, 30 * SEC, 2 * MIN, 10 * MIN, 30 * MIN, 30 * MIN].entries()) {
      await t.sendKept(who);
      expect(post, `try ${i + 1}`).toHaveBeenCalledTimes(i + 1);
      expect(row('a')).toMatchObject({ tries: i + 1, nextAt: Date.now() + wait });
      t = await tab(); // the page is loaded again
      vi.setSystemTime(Date.now() + wait - 1);
      await t.sendKept(who);
      expect(post, 'not before its time').toHaveBeenCalledTimes(i + 1);
      vi.setSystemTime(Date.now() + 1);
    }
  });

  it('a new bill goes before one that failed; "Send now" does not wait for the next try', async () => {
    const t = await tab();
    await keep(t, 'bad', 1);
    post.mockRejectedValueOnce(new ApiError(500, 'no'));
    await t.sendKept(who);
    await keep(t, 'new', 2);
    await t.sendKept(who);
    expect(sent()).toEqual(['bad', 'new']);
    await t.sendKept(who, true);
    expect(sent()).toEqual(['bad', 'new', 'bad']);
    expect(holds()).toEqual([]);
  });

  it('a next try written while the clock was a year ahead does not hold the bill for a year', async () => {
    const t = await tab();
    await keep(t, 'a');
    device.idb.poke('bills', { ...row('a')!, tries: 2, nextAt: NOW + 365 * 24 * 60 * MIN } as unknown as Record<string, unknown>);
    await t.sendKept(who);
    expect(holds()).toEqual([]);
  });
});

describe('FR-4 — what stops the queue, and for how long', () => {
  it('each answer of the server, and none', async () => {
    const { whatNow } = await tab();
    const at = (status: number, code?: string) => whatNow(new ApiError(status, '', code));
    expect([at(401), at(408), at(429), at(502), at(503), at(504), at(503, 'session_not_renewed')]).toEqual(Array(7).fill('stop'));
    expect([new TypeError('Failed to fetch'), new SyntaxError('<html>'), new Error('No answer in time')].map(whatNow)).toEqual(Array(3).fill('stop'));
    expect([at(500), at(500, 'internal_error'), at(503, 'busy'), at(403, 'forbidden')]).toEqual(Array(4).fill('later'));
    // Of the sign-in or the account, not of the bill: a support session only looks, a business is switched off.
    expect([at(403, 'impersonation_read_only'), at(403, 'account_suspended'), at(403, 'no_membership')]).toEqual(Array(3).fill('later'));
    expect([at(400), at(403, 'sell_expired_forbidden'), at(404), at(409), at(409, 'idempotency_key_in_use')]).toEqual(Array(5).fill('refused'));
  });

  it('429: nothing more is sent until the time the server gave, not even by "Send now"; no bill is marked as failed', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    post.mockRejectedValueOnce(Object.assign(new ApiError(429, 'Slow down', 'rate_limited'), { retryAfterMs: 40 * SEC }));
    await t.sendKept(who);
    expect(t.sendingNow().until).toBe(NOW + 40 * SEC);
    expect(t.nextLook([], who, Date.now())).toBe(40 * SEC);
    vi.setSystemTime(NOW + 39 * SEC);
    await t.sendKept(who);
    await t.sendKept(who, true);
    expect(sent()).toEqual(['a']);
    expect(row('a')!.tries).toBeUndefined();
    vi.setSystemTime(NOW + 40 * SEC);
    await t.sendKept(who);
    expect(sent()).toEqual(['a', 'a', 'b']);
  });

  it('401: the bills wait and the till says "sign in"; it does not ask every few seconds, and "Send now" may', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValueOnce(new ApiError(401, 'Sign in', 'unauthorized'));
    await t.sendKept(who);
    expect(t.sendingNow()).toMatchObject({ signedOut: true, round: null });
    await t.sendKept(who);
    expect(sent()).toEqual(['a']);
    expect(holds()).toEqual(['a waiting']);
    await t.sendKept(who, true);
    expect(t.sendingNow().signedOut).toBe(false);
    expect(holds()).toEqual([]);
  });

  it('no connection: the queue stops at once and keeps its order', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    expect(sent()).toEqual(['a']);
    await t.sendKept(who);
    expect(sent()).toEqual(['a', 'a', 'b']);
  });

  it('a bill nobody answers in time goes behind the others, so it cannot hold them', async () => {
    const t = await tab();
    await keep(t, 'slow', 1);
    await keep(t, 'b', 2);
    post.mockRejectedValueOnce(new Error('No answer in time'));
    await t.sendKept(who);
    await t.sendKept(who);
    expect(sent()).toEqual(['slow', 'b', 'slow']);
    expect(holds()).toEqual([]);
  });

  it.each([['{}', {}], ['nothing', undefined], ['a page of the network', { html: 'Sign in to the Wi-Fi' }]])('200 with %s is not a sale: the bill is not lost', async (_what, answer) => {
    const t = await tab();
    await keep(t, 'a');
    post.mockResolvedValueOnce(answer);
    await t.sendKept(who);
    expect(holds()).toEqual(['a waiting']);
    await t.sendKept(who);
    expect(holds()).toEqual([]);
  });
});

describe('FR-2 — one sender on the device', () => {
  const both = async (one: Tab, two: Tab) => {
    let open = 0;
    let most = 0;
    post.mockImplementation(async (b) => {
      most = Math.max(most, (open += 1));
      await new Promise((r) => setTimeout(r, 20));
      open -= 1;
      return sale(b);
    });
    await Promise.all([one.sendKept(who), two.sendKept(who), one.sendKept(who)]);
    await two.sendKept(who);
    return most;
  };
  it.each([
    ['with Web Locks', () => ({ locks: webLocks() })],
    ['without them: a lease in the store', () => ({})],
    ['where asking for a lock throws', () => ({ locks: { request: () => Promise.reject(new Error('SecurityError')) } })],
  ])('AC-6: two tabs at the same moment, %s: each bill is sent once, one request at a time', async (_how, browser) => {
    vi.stubGlobal('navigator', browser());
    const one = await tab();
    const two = await tab();
    for (const [i, id] of ['a', 'b', 'c'].entries()) await keep(one, id, i);
    expect(await both(one, two)).toBe(1);
    expect(sent()).toEqual(['a', 'b', 'c']);
    expect(holds()).toEqual([]);
  });

  it('a tab that died with the lease lets go after 30 s; one of a clock that was wrong does not hold for ever', async () => {
    const t = await tab();
    await keep(t, 'a');
    expect(await t.holdLease('dead')).toBe(true);
    expect(await t.holdLease('me')).toBe(false);
    vi.setSystemTime(NOW + t.LEASE_MS - 1);
    expect(await t.holdLease('me')).toBe(false);
    vi.setSystemTime(NOW + t.LEASE_MS);
    expect(await t.holdLease('me')).toBe(true);
    vi.setSystemTime(NOW - 60 * MIN);
    expect(await t.holdLease('other')).toBe(true);
  });

  it('a phone too full for the lease still sends', async () => {
    vi.stubGlobal('navigator', {});
    const t = await tab();
    await keep(t, 'a');
    device.idb.faults.put = '*';
    await t.sendKept(who);
    expect(sent()).toEqual(['a']);
  });
});

describe('BR-3 · BR-4', () => {
  it('only this business’s bills, at the branches this sign-in works at', async () => {
    const t = await tab();
    await keep(t, 'mine');
    await keep(t, 'other-branch', 1, { branch: 'airport' });
    await keep(t, 'other-business', 2, { tenantId: 'somebody-else' });
    await t.sendKept(who);
    expect(sent()).toEqual(['mine']);
    expect(holds().sort()).toEqual(['other-branch waiting', 'other-business waiting']);
  });

  it('a bill kept while others are being sent is kept at once, and goes with them', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    post.mockImplementationOnce(async (b) => {
      await keep(t, 'c', 3);
      return sale(b);
    });
    await t.sendKept(who);
    expect(sent()).toEqual(['a', 'b', 'c']);
  });

  it('200 bills take a minute of waiting at most, and stay under what a sign-in may ask (300 a minute)', async () => {
    const { SEND_GAP_MS } = await tab();
    expect(200 * SEND_GAP_MS).toBeLessThanOrEqual(MIN);
    expect(MIN / SEND_GAP_MS).toBeLessThanOrEqual(200);
  });
});

describe('FR-7 · FR-9 · FR-10 — what the till does with the answer', () => {
  it('FR-9: the page dies after the server answered and before the bill is taken off: it is sent once more, with the same key', async () => {
    const t = await tab();
    await keep(t, 'a');
    // The server has saved it; the page that asked is gone before it could write that down, and its lock with it.
    let saved!: () => void;
    const server = new Promise<void>((r) => (saved = r));
    post.mockImplementationOnce(() => (saved(), new Promise(() => undefined)));
    void t.sendKept(who);
    await server;
    device.idb.crash();
    vi.stubGlobal('navigator', { locks: webLocks() });
    expect(holds()).toEqual(['a waiting']);
    post.mockImplementationOnce(async (b) => ({ ...sale(b), offlineToken: 'A01', replayed: true }));
    await (await tab()).sendKept(who);
    expect(sent()).toEqual(['a', 'a']);
    expect(holds()).toEqual([]);
    expect(device.idb.rows('gone')).toMatchObject([{ id: 'a' }]);
    expect(device.idb.rows('notices')).toEqual([]);
  });

  it('AC-8: the first copy was corrected on Orders since: nothing new, and the till shows the saved bill’s number', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockResolvedValueOnce({ appointmentId: 's1', tokenNo: null, offlineToken: 'A01', replayed: true, savedAs: '214' });
    await t.sendKept(who);
    expect(device.idb.rows('notices')).toEqual([{ id: 'a', branch: 'mg', was: 'A01', now: '214', saleId: 's1', saved: true }]);
  });

  it('FR-7: refused as another bill under its key: it is kept, with the number of the saved one', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValueOnce(new ApiError(409, 'Already sent', 'idempotency_key_in_use', undefined, undefined, { code: 'key_used_for_another_bill', savedAs: '214' }));
    await t.sendKept(who);
    expect(row('a')).toMatchObject({ state: 'refused', code: 'idempotency_key_in_use', savedAs: '214' });
    await t.markWaiting('a');
    expect(row('a')).not.toHaveProperty('savedAs');
  });

  it('FR-10: the pages are told once, when nothing is left to send now — not after each bill, and not while the queue is stopped', async () => {
    const t = await tab();
    for (const [i, id] of ['a', 'b', 'c', 'bad'].entries()) await keep(t, id, i);
    post.mockImplementationOnce(async (b) => sale(b)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    expect(t.told.filter((x) => x === 'all_sent')).toEqual([]);
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      if (b.idempotencyKey === 'bad') throw new ApiError(500, 'no');
      return sale(b);
    });
    await t.sendKept(who);
    await t.sendKept(who);
    expect(t.told.filter((x) => x === 'all_sent')).toEqual(['all_sent']);
  });

  it('the progress is of the round: 0 of 3, 1 of 3, 2 of 3, then nothing', async () => {
    const t = await tab();
    for (const [i, id] of ['a', 'b', 'c'].entries()) await keep(t, id, i);
    const said: string[] = [];
    t.onSending(
      () => said.push(t.sendingNow().round ? `${t.sendingNow().round!.sent} of ${t.sendingNow().round!.total}` : '-'),
      () => undefined,
    );
    await t.sendKept(who);
    expect(said).toEqual(['0 of 3', '1 of 3', '2 of 3', '-']);
  });
});
