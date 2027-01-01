import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BillRow } from './offline-bill-check';
import { aBill, offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-797 — the bills this device keeps are sent once each, oldest first, one at a time, by one sender: the order, the waits, the
 * lock and what each answer of the server does. `tab()` is one more tab of the same till; the server is `post`.
 */
const post = vi.fn();
const me = vi.fn();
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
const notSaved = vi.fn();
const checkout = vi.fn();
vi.mock('./api', () => ({ ApiError, api: { recordCounterSale: (...a: unknown[]) => post(...a), checkoutKept: (...a: unknown[]) => checkout(...a), registerTill: vi.fn(), meNow: () => me(), offlineNotSaved: (b: unknown) => notSaved(b) } }));

const NOW = Date.parse('2026-12-29T10:30:00.000Z');
const SEC = 1_000;
const MIN = 60 * SEC;
const who = { tenantId: 'biz', userId: 'asha', branches: ['mg'], heldTo: null };
/** `/me`, as the cookie of this moment has it. */
const signedIn = (tenant = 'biz', user = 'asha', branches = ['mg']) => ({ tenant: { id: tenant }, member: { userId: user }, branches: branches.map((id) => ({ id })), impersonation: null });
/** A desk held to one branch. */
const desk = (at: string, open = [at]) => ({ ...signedIn('biz', 'asha', open), member: { userId: 'asha', role: 'receptionist', locationId: at } });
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
/** What the server says it has under the key of a bill of this device, and that the owner removed it. */
const held = (id: string) => {
  const b = row(id)!;
  const bill = JSON.parse((b as unknown as { json: string }).json) as { totalMinor: number; body: { products: Array<{ productId: string; variantId?: string; qty: number; paidMinor: number }> } };
  return { totalMinor: bill.totalMinor, lines: bill.body.products.map(({ productId, variantId, qty, paidMinor }) => ({ productId, variantId: variantId ?? null, qty, paidMinor })), by: { name: 'Kapil', owner: true } };
};
const row = (id: string) => device.idb.rows<BillRow>('bills').find((b) => b.id === id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  device = offlineDevice();
  vi.stubGlobal('navigator', { locks: webLocks() });
  post.mockReset();
  post.mockImplementation(async (b) => sale(b));
  notSaved.mockReset();
  notSaved.mockResolvedValue({ kept: true });
  me.mockReset();
  me.mockImplementation(async () => signedIn());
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

describe('a bill that waits for something about the sign-in, not about itself', () => {
  it.each([
    [403, 'capability_denied', 'Your role does not let you do this.'],
    [403, 'not_entitled', 'This business does not sell products.'],
    [403, 'feature_off', 'The till is switched off for this business.'],
  ])('%s %s: it waits for its next try, with the reason the API gave', async (status, code, words) => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValueOnce(new ApiError(status, words, code));
    await t.sendKept(who);
    expect(row('a')).toMatchObject({ state: 'waiting', tries: 1, nextAt: NOW + 10 * SEC, reason: words });
    // The next try fails on the server: that reason is over.
    post.mockRejectedValueOnce(new ApiError(500, 'Something went wrong', 'internal_error'));
    await t.sendKept(who, true);
    expect(row('a')).toMatchObject({ tries: 2 });
    expect(row('a')).not.toHaveProperty('reason');
  });
});

describe('FR-4 — what stops the queue, and for how long', () => {
  it('each answer of the server, and none', async () => {
    const { whatNow } = await tab();
    const at = (status: number, code?: string) => whatNow(new ApiError(status, '', code));
    expect([at(401), at(408), at(429), at(502), at(503), at(504), at(503, 'session_not_renewed')]).toEqual(Array(7).fill('stop'));
    expect([new TypeError('Failed to fetch'), new SyntaxError('<html>')].map(whatNow)).toEqual(Array(2).fill('stop'));
    const { AnswerTooLateError } = await import('./answer-limit');
    expect(whatNow(new AnswerTooLateError()), 'this bill got no answer: the others go on').toBe('later');
    expect([at(500), at(500, 'internal_error'), at(503, 'busy'), at(403, 'forbidden')]).toEqual(Array(4).fill('later'));
    // Of the sign-in or the account, not of the bill: a support session only looks, a business is switched off.
    expect([at(403, 'impersonation_read_only'), at(403, 'account_suspended'), at(403, 'no_membership')]).toEqual(Array(3).fill('later'));
    // What the API says of the bill itself: by a code this till knows, or in a sentence.
    const ofTheBill: Array<[number, string]> = [
      [400, 'invalid_request'], [400, 'below_price'], [400, 'coupon_refused'], [400, 'This product is not available'], [403, 'sell_expired_forbidden'], [403, 'owner_only'],
      [404, 'That client is not available'], [409, 'idempotency_key_in_use'], [409, 'till_unknown'], [409, 'customer_deleted'], [409, 'amount_unusually_large'],
    ];
    expect(ofTheBill.filter(([status, code]) => at(status, code) !== 'refused')).toEqual([]);
    // Of the sign-in, its role, the plan or a switch; and a code this till has never heard of: never "refused".
    for (const code of ['capability_denied', 'not_entitled', 'feature_off', 'cross_site', 'a_code_of_next_year']) expect(at(403, code), code).toBe('later');
    expect(at(404, 'not_found')).toBe('later');
    // No code of ours: a proxy or a web filter answered, not the API.
    expect([at(400), at(403), at(404), at(409), at(451)]).toEqual(Array(5).fill('stop'));
    // Fastify's own, before our code saw the bill.
    expect(whatNow(new ApiError(404, 'x', 'Not Found', undefined, undefined, { statusCode: 404, error: 'Not Found', message: 'Route not found' }))).toBe('later');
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

  it('no connection: the bills wait, and when they are tried next is said — until the server answers again', async () => {
    const t = await tab();
    await keep(t, 'a');
    const next = () => t.sendingNow().retryAt;
    me.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    expect([next(), t.sendingNow().round]).toEqual([NOW + 10 * SEC, null]);
    post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    expect(next()).toBe(NOW + 10 * SEC);
    // Long after, with the connection back: that time is past, and not said while "who is signed in" is asked.
    vi.setSystemTime(NOW + 10 * MIN);
    let meanwhile: unknown;
    me.mockImplementationOnce(async () => ((meanwhile = next()), signedIn()));
    await t.sendKept(who);
    expect([meanwhile, next()]).toEqual([null, null]);
    expect(holds()).toEqual([]);
  });

  it('signed out, or told to wait by the server: that is said, not a next try of our own', async () => {
    const t = await tab();
    await keep(t, 'a');
    me.mockRejectedValueOnce(new ApiError(401, 'x', 'unauthorized'));
    await t.sendKept(who);
    expect(t.sendingNow()).toMatchObject({ signedOut: true, retryAt: null });
  });

  it('GST on top is learnt from the same "/me", so an owner’s change reaches an open till', async () => {
    const t = await tab();
    await keep(t, 'a');
    me.mockResolvedValue({ ...signedIn(), branches: [{ id: 'mg', taxOnTop: true }] });
    await t.sendKept(who);
    expect((await import('./gst-on-top')).gstOnTop('mg')).toBe(true);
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

  it('bills nobody answers in time wait their turn as failed ones do: A and B never answer, and C is sent in the same round', async () => {
    const t = await tab();
    const { AnswerTooLateError } = await import('./answer-limit');
    for (const [i, id] of ['a', 'b', 'c'].entries()) await keep(t, id, i);
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      if (b.idempotencyKey !== 'c') throw new AnswerTooLateError();
      return sale(b);
    });
    await t.sendKept(who);
    expect(sent()).toEqual(['a', 'b', 'c']);
    expect(holds().sort()).toEqual(['a waiting', 'b waiting']);
    expect(row('a')).toMatchObject({ tries: 1, nextAt: NOW + 10 * SEC });
  });

  it('nobody answers at all, not even who is signed in: that is no connection, and no bill is marked', async () => {
    const t = await tab();
    const { AnswerTooLateError } = await import('./answer-limit');
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    me.mockImplementationOnce(async () => signedIn()).mockRejectedValue(new AnswerTooLateError());
    post.mockRejectedValue(new AnswerTooLateError());
    await t.sendKept(who);
    expect(sent()).toEqual(['a']);
    expect(row('a')!.tries).toBeUndefined();
  });

  it('a web filter answers for the server (403, a page): the queue stops, and no bill is refused', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    post.mockRejectedValue(new ApiError(403, 'Blocked'));
    await t.sendKept(who);
    expect(sent()).toEqual(['a']);
    expect(holds()).toEqual(['a waiting', 'b waiting']);
  });

  it('the wait the server gave holds for every tab, and after a reload', async () => {
    const one = await tab();
    const two = await tab();
    await keep(one, 'a');
    post.mockRejectedValueOnce(Object.assign(new ApiError(429, 'Slow down', 'rate_limited'), { retryAfterMs: 40 * SEC }));
    await one.sendKept(who);
    vi.setSystemTime(NOW + 39 * SEC);
    const reloaded = await tab();
    for (const t of [two, reloaded]) {
      await t.sendKept(who);
      await t.sendKept(who, true);
      expect(t.sendingNow().until, 'and the bar says when').toBe(NOW + 40 * SEC);
    }
    expect(sent()).toEqual(['a']);
    vi.setSystemTime(NOW + 40 * SEC);
    await reloaded.sendKept(who);
    expect(sent()).toEqual(['a', 'a']);
    expect(reloaded.sendingNow().until).toBeNull();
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

  it('the lease is renewed before each request: a bill of 15 s and a slow "who is signed in" do not let a second tab in', async () => {
    vi.stubGlobal('navigator', {});
    const t = await tab();
    const other = await tab();
    await keep(t, 'a');
    const took: boolean[] = [];
    const slow = async () => {
      vi.setSystemTime(Date.now() + 15 * SEC);
      took.push(await other.holdLease('other'));
    };
    me.mockImplementation(async () => (await slow(), signedIn()));
    post.mockImplementation(async () => {
      await slow();
      throw new ApiError(403, 'The till is switched off for this business.', 'feature_off');
    });
    await t.sendKept(who);
    expect(took).toEqual([false, false, false]);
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
  it.each([
    ['another business', signedIn('other', 'ravi', ['elsewhere'])],
    ['another person of this business', signedIn('biz', 'ravi')],
    ['a support session', { ...signedIn(), impersonation: { businessName: 'x', role: 'owner' } }],
  ])('signed in since, in another tab: %s — nothing is sent from this one, and nothing is marked', async (_name, now) => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    me.mockResolvedValue(now);
    await t.sendKept(who);
    expect(sent()).toEqual([]);
    expect(holds()).toEqual(['a waiting', 'b waiting']);
    expect(t.sendingNow().signedOut).toBe(true);
  });

  it('they sign in while the bills go: the refusal is the other business’s, so it is not stored, and the rest is not sent', async () => {
    const t = await tab();
    for (const [i, id] of ['a', 'b', 'c'].entries()) await keep(t, id, i);
    post.mockImplementationOnce(async (b) => sale(b)).mockImplementation(async () => {
      me.mockResolvedValue(signedIn('other', 'ravi', ['elsewhere']));
      throw new ApiError(400, 'Pick one of your open branches.', 'invalid_request');
    });
    await t.sendKept(who);
    expect(sent()).toEqual(['a', 'b']);
    expect(holds()).toEqual(['b waiting', 'c waiting']);
    expect(row('b')!.tries).toBeUndefined();
  });

  it('a desk moved to another branch since: the bills of the one it left wait and that is said, the others go', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2, { branch: 'airport' });
    me.mockResolvedValue(desk('airport'));
    await t.sendKept({ ...who, heldTo: 'mg' });
    expect(sent()).toEqual(['b']);
    expect(holds()).toEqual(['a waiting']);
    expect(t.sendingNow().heldTo).toBe('airport');
  });

  it('a branch closed since: its bills are sent all the same — saved already, or refused in words — and never dropped in silence', async () => {
    const t = await tab();
    for (const [i, id] of ['saved', 'new', 'open'].entries()) await keep(t, id, i, { branch: id === 'open' ? 'mg' : 'closed' });
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      if (b.idempotencyKey === 'new') throw new ApiError(400, 'Pick one of your open branches.', 'invalid_request');
      return sale(b);
    });
    await t.sendKept(who);
    expect(sent()).toEqual(['saved', 'new', 'open']);
    expect(holds()).toEqual(['new refused']);
    expect(row('new')).toMatchObject({ reason: 'Pick one of your open branches.' });
  });

  it('the desk’s own branch is closed: its bills go, though it is told of no open branch', async () => {
    const t = await tab();
    await keep(t, 'a');
    me.mockResolvedValue(desk('mg', []));
    await t.sendKept({ ...who, branches: [], heldTo: 'mg' });
    expect(sent()).toEqual(['a']);
  });

  it('nothing to send: nobody is asked who is signed in', async () => {
    await (await tab()).sendKept(who);
    expect(me).not.toHaveBeenCalled();
  });

  it('only this business’s bills, at the branches this sign-in works at', async () => {
    const t = await tab();
    await keep(t, 'mine');
    await keep(t, 'other-branch', 1, { branch: 'airport' });
    await keep(t, 'other-business', 2, { tenantId: 'somebody-else' });
    me.mockResolvedValue(desk('mg'));
    await t.sendKept({ ...who, heldTo: 'mg' });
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

describe('Jira GRW-798 — a bill whose money was taken is not lost', () => {
  const cannot = (why = 'total') => new ApiError(400, 'The bill does not add up.', 'cannot_be_saved', undefined, undefined, { cannotBeSaved: true, why });

  it('it says what is on the customer’s paper, so the server need not judge it anew', async () => {
    const t = await tab();
    await keep(t, 'a', 0, {
      lines: [
        { productId: 'bat', name: 'Cricket Bat', size: 'Size 5', qty: 2, listMinor: 24_000, paidMinor: 20_000 },
        { productId: 'cap', name: '', qty: 1, listMinor: 5_000, paidMinor: 5_000, offers: [{ offerId: 'o1', kind: 'coupon', offMinor: 1_000 }] },
      ],
      discountMinor: 4_000, offers: { offMinor: 1_000, couponCode: 'NEW10' }, gst: { onTop: true, taxMinor: 1_200, quoted: true }, totalMinor: 25_200,
      payments: [{ mode: 'cash', amountMinor: 25_200 }],
    });
    await t.sendKept(who);
    expect(post.mock.calls[0]![0]).toMatchObject({
      idempotencyKey: 'a',
      offline: { deviceKey: 'dev', tokenNo: 1, bill: { totalMinor: 25_200, offMinor: 1_000, taxMinor: 1_200, taxOnTop: true, lines: [{ name: 'Cricket Bat', size: 'Size 5' }, { name: 'Item', offers: [{ offerId: 'o1', kind: 'coupon', offMinor: 1_000 }] }] } },
    });
  });

  it('GST inside the prices adds nothing: none is said to be on top', async () => {
    const t = await tab();
    await keep(t, 'a', 0, { gst: { onTop: false, taxMinor: 900, quoted: true } });
    await t.sendKept(who);
    expect((post.mock.calls[0]![0] as { offline: { bill: object } }).offline.bill).toMatchObject({ taxMinor: 0, taxOnTop: false });
  });

  it('one that can never be saved is given to the server whole, and stays here with its reason', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    await t.sendKept(who);
    expect(notSaved).toHaveBeenCalledTimes(1);
    expect(notSaved.mock.calls[0]![0]).toMatchObject({ key: 'a', location: 'mg', token: 'A01', totalMinor: 24_000, takenAt: expect.any(String), deviceKey: 'dev', reason: 'total', bill: { idempotencyKey: 'a', customerName: 'Meena Rao' } });
    expect(row('a')).toMatchObject({ state: 'refused', code: 'cannot_be_saved', givenBy: 'asha' });
    // Retry by another: the server still has it from the first.
    const { markWaiting } = await import('./offline-bills');
    await markWaiting('a');
    me.mockResolvedValue(signedIn('biz', 'ravi'));
    await t.sendKept({ ...who, userId: 'ravi' });
    expect(row('a')).toMatchObject({ state: 'refused', givenBy: 'asha' });
  });

  it.each<[string, unknown]>([
    ['the line drops', new TypeError('Failed to fetch')],
    ['403', new ApiError(403, 'This till was not set up at this branch.', 'till_unknown')],
    ['404: a server of before', new ApiError(404, 'Not found', 'Not Found')],
    ['409: too many today', new ApiError(409, 'Too many bills', 'too_many_not_saved')],
    ['413 of a proxy', new ApiError(413, 'Too large')],
    ['500', new ApiError(500, 'Something went wrong', 'internal_error')],
    ['another page answered for the server', undefined],
  ])('%s: the server does not have it, so the bill waits, longer each time, and is given again', async (_name, said) => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    const no = () => (said === undefined ? notSaved.mockResolvedValueOnce('<html>') : notSaved.mockRejectedValueOnce(said));
    no();
    await t.sendKept(who);
    expect(holds()).toEqual(['a waiting']);
    expect(row('a')).toMatchObject({ tries: 1, nextAt: NOW + 10 * SEC });
    await t.sendKept(who);
    expect(notSaved, 'not before its time').toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + 10 * SEC);
    no();
    await t.sendKept(who);
    expect(row('a')).toMatchObject({ tries: 2, nextAt: NOW + 40 * SEC });
    vi.setSystemTime(NOW + 40 * SEC);
    await t.sendKept(who);
    expect(notSaved).toHaveBeenCalledTimes(3);
    expect(holds()).toEqual(['a refused']);
  });

  it('D4 — removed by the owner since: the till lets go of it when it is tried again', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(new ApiError(409, 'This bill was removed by the owner or a manager.', 'bill_removed', undefined, undefined, { was: held('a') }));
    await t.sendKept(who);
    expect(holds()).toEqual([]);
    expect(notSaved).not.toHaveBeenCalled();
    // Said on the till, once.
    expect(device.idb.rows('notices')).toEqual([expect.objectContaining({ id: 'a', tenantId: 'biz', branch: 'mg', was: 'A01', removed: { name: 'Kapil', owner: true } })]);
  });

  it.each<[string, (was: ReturnType<typeof held>) => unknown]>([
    ['another total', (was) => ({ ...was, totalMinor: 100 })],
    ['other lines', (was) => ({ ...was, lines: [{ ...was.lines[0]!, qty: 9 }] })],
    ['fewer lines', (was) => ({ ...was, lines: [] })],
    ['a server that does not say', () => undefined],
  ])('what was removed under its number is not this bill (%s): it stays, refused, and says so', async (_name, change) => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(new ApiError(409, 'This bill was removed by the owner or a manager.', 'bill_removed', undefined, undefined, { was: change(held('a')) }));
    await t.sendKept(who);
    expect(holds()).toEqual(['a refused']);
    expect(row('a')).toMatchObject({ code: 'bill_removed' });
    expect(device.idb.rows('notices')).toEqual([]);
  });

  it('nor when it is only asked about: it stays, and is not asked about again', async () => {
    let t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    await t.sendKept(who);
    t = await tab();
    notSaved.mockResolvedValue({ kept: true, removed: true, was: { ...held('a'), totalMinor: 100 } });
    await t.sendKept(who);
    expect(row('a')).toMatchObject({ state: 'refused', code: 'bill_removed' });
    vi.setSystemTime(NOW + 5 * MIN);
    const asked = notSaved.mock.calls.length;
    await t.sendKept(who);
    expect(notSaved).toHaveBeenCalledTimes(asked);
  });

  it('D4 — and one the server has whole is asked about: at once in a page loaded anew, then every 5 minutes; gone when it was removed', async () => {
    let t = await tab();
    await keep(t, 'a');
    await keep(t, 'b', 1);
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      throw b.idempotencyKey === 'a' ? cannot() : new ApiError(400, 'Only 1 left', 'Only 1 left');
    });
    await t.sendKept(who);
    expect(holds()).toEqual(['a refused', 'b refused']);
    t = await tab();
    notSaved.mockClear();
    await t.sendKept(who);
    await t.sendKept(who);
    expect(notSaved.mock.calls.map((c) => (c[0] as { key: string }).key), 'not the other: the server never had it').toEqual(['a']);
    expect(notSaved.mock.calls[0]![0]).toMatchObject({ location: 'mg', token: 'A01', bill: { idempotencyKey: 'a' } });
    expect(holds()).toEqual(['a refused', 'b refused']);
    vi.setSystemTime(NOW + 5 * MIN);
    notSaved.mockResolvedValue({ kept: true, removed: true, was: held('a') });
    await t.sendKept(who);
    expect(holds()).toEqual(['b refused']);
    expect(device.idb.rows('notices')).toHaveLength(1);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('D4 — no answer to that question changes nothing', async () => {
    let t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    await t.sendKept(who);
    t = await tab();
    notSaved.mockRejectedValue(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    expect(holds()).toEqual(['a refused']);
  });

  it('over the day’s cap: it says so, and the other bills go on', async () => {
    const t = await tab();
    await keep(t, 'a', 1);
    await keep(t, 'b', 2);
    post.mockImplementation(async (b: { idempotencyKey: string }) => {
      if (b.idempotencyKey === 'a') throw cannot();
      return sale(b);
    });
    notSaved.mockRejectedValue(new ApiError(409, 'Too many bills', 'too_many_not_saved'));
    await t.sendKept(who);
    expect(holds()).toEqual(['a waiting']);
    expect(row('a')).toMatchObject({ code: 'too_many_not_saved', reason: 'Too many bills' });
  });

  it('signed out in between: nothing is written of the bill', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    notSaved.mockRejectedValueOnce(new ApiError(401, 'Sign in', 'unauthorized'));
    await t.sendKept(who);
    expect(holds()).toEqual(['a waiting']);
    expect(row('a')!.tries).toBeUndefined();
  });

  it('it says who took it, also when another one sends it', async () => {
    const t = await tab();
    const b = aBill('a');
    await t.keep({ ...b, bodyFor: (n) => ({ ...b.bodyFor(n), offline: { ...b.bodyFor(n).offline, takenBy: 'sunita' } }) });
    post.mockRejectedValue(cannot());
    await t.sendKept(who);
    expect((post.mock.calls[0]![0] as { offline: object }).offline).toMatchObject({ takenBy: 'sunita' });
    expect(notSaved.mock.calls[0]![0]).toMatchObject({ takenBy: 'sunita' });
  });

  it('given, and its answer is lost: it is given again under the same key', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(cannot());
    notSaved.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await t.sendKept(who);
    vi.setSystemTime(NOW + 10 * SEC);
    await t.sendKept(who);
    expect(notSaved.mock.calls.map((c) => (c[0] as { key: string }).key)).toEqual(['a', 'a']);
    expect(notSaved).toHaveBeenCalledTimes(2);
    expect(holds()).toEqual(['a refused']);
  });

  it('a refusal somebody can put right is not given up', async () => {
    const t = await tab();
    await keep(t, 'a');
    post.mockRejectedValue(new ApiError(400, 'Only 1 left in stock', 'Only 1 left in stock', undefined, undefined, { left: 1 }));
    await t.sendKept(who);
    expect(notSaved).not.toHaveBeenCalled();
    expect(row('a')).toMatchObject({ state: 'refused' });
  });

  it('a record that cannot be read goes to the server as it is, once — of this business and this branch only', async () => {
    const t = await tab();
    const bad = (id: string, tenantId: string, branch: string) => device.idb.poke('bills', { id, tenantId, branch, token: 'A09', takenAt: 'x', totalMinor: 100, state: 'waiting', json: '{"broken' });
    await t.list();
    bad('mine', 'biz', 'mg');
    bad('other-branch', 'biz', 'airport');
    bad('other-business', 'else', 'far');
    await t.list();
    me.mockResolvedValue(desk('mg'));
    await t.sendKept({ ...who, heldTo: 'mg' });
    await t.sendKept({ ...who, heldTo: 'mg' });
    expect(notSaved).toHaveBeenCalledTimes(1);
    expect(notSaved.mock.calls[0]![0]).toMatchObject({ key: expect.stringMatching(/^[0-9a-f-]{36}$/), location: 'mg', reason: 'unreadable', deviceKey: expect.stringMatching(/^[0-9a-f-]{36}$/), bill: { raw: expect.stringContaining('broken') } });
    expect((await t.list()).damaged).toHaveLength(3);
  });

  it.each<[string, unknown]>([['403', new ApiError(403, 'No', 'till_unknown')], ['404', new ApiError(404, 'Not found', 'Not Found')], ['409', new ApiError(409, 'Too many', 'too_many_not_saved')], ['413', new ApiError(413, 'Too large')], ['no answer', new TypeError('Failed to fetch')]])(
    'and after %s it is still to be given, by the same waits, and the others are given meanwhile',
    async (_name, said) => {
      let t = await tab();
      await t.list();
      for (const id of ['x', 'y']) device.idb.poke('bills', { id, tenantId: 'biz', branch: 'mg', token: 'A09', takenAt: 'x', totalMinor: 100, state: 'waiting', json: `{"broken${id}` });
      await t.list();
      const raws = () => notSaved.mock.calls.map((c) => (c[0] as { bill: { raw: string } }).bill.raw.includes('brokenx'));
      notSaved.mockRejectedValueOnce(said);
      await t.sendKept(who);
      await t.sendKept(who);
      expect(raws(), 'the first waits, the second is there').toEqual([true, false]);
      t = await tab();
      vi.setSystemTime(NOW + 10 * SEC);
      await t.sendKept(who);
      await t.sendKept(who);
      expect(raws(), 'and of the one that is there it is asked whether somebody removed it').toEqual([true, false, true, false]);
    },
  );

  it('D4 — a record that cannot be read, removed by the owner: it is gone from the till too', async () => {
    const t = await tab();
    await t.list();
    device.idb.poke('bills', { id: 'x', tenantId: 'biz', branch: 'mg', token: 'A09', takenAt: 'x', totalMinor: 100, state: 'waiting', json: '{"broken' });
    await t.sendKept(who);
    expect((await t.list()).damaged).toHaveLength(1);
    vi.setSystemTime(NOW + 5 * MIN);
    notSaved.mockResolvedValue({ kept: true, removed: true });
    await t.sendKept(who);
    const keys = notSaved.mock.calls.map((c) => (c[0] as { key: string }).key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect((await t.list()).damaged).toEqual([]);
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
    expect(device.idb.rows('notices')).toEqual([{ id: 'a', branch: 'mg', tenantId: 'biz', was: 'A01', now: '214', saleId: 's1', saved: true }]);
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

describe('Jira GRW-806 — a booking paid on this phone', () => {
  it('goes to the booking’s own checkout, with its key; a walk-in’s bill still goes as a sale', async () => {
    checkout.mockReset();
    checkout.mockImplementation(async (id: string) => ({ appointmentId: id, offlineToken: 'A01' }));
    const t = await tab();
    const booked = aBill('pay-neha', { takenAt: new Date(NOW - 30 * MIN).toISOString() });
    await keep(t, 'walk-in', 0);
    expect(await t.keep({ ...booked, bodyFor: (tokenNo) => ({ ...booked.bodyFor(tokenNo), bookingId: 'appt-neha' }) })).toMatchObject({ ok: true });
    await t.sendKept(who);
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(checkout.mock.calls[0]![0]).toBe('appt-neha');
    expect(checkout.mock.calls[0]![1]).toMatchObject({ idempotencyKey: 'pay-neha', bookingId: 'appt-neha' });
    expect(sent()).toEqual(['walk-in']);
  });
});
