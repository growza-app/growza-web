import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * QA 2026-12-29 — the connection stays open and the answer never comes: the till stood on "SAVING…" (watched 150 s). A sale, a
 * table's order and a payment stop waiting after one limit; nobody knows then whether it was saved.
 */
const pay = { paymentMode: 'cash' as const, dueMinor: 12_000 };
const sale = { services: [], noStylist: true as const, idempotencyKey: 'k' };

describe('no till waits for ever for an answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    // The browser's own request: the server's reads its cookie first, by a real import the fake clock does not wait for.
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: '/pos' } }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const load = async (fetchFn: (url: string, init: RequestInit) => Promise<Response>) => {
    vi.stubGlobal('fetch', vi.fn(fetchFn));
    const { api } = await import('./api');
    const { ANSWER_LIMIT_MS } = await import('./answer-limit');
    const { noAnswer, neverArrived } = await import('./offline-till');
    return { api, ANSWER_LIMIT_MS, noAnswer, neverArrived };
  };
  const never = () => new Promise<Response>(() => undefined);

  it('Jira GRW-797 (FR-5) — 15 seconds for a bill, 8 for what it comes to', async () => {
    expect((await load(never)).ANSWER_LIMIT_MS).toBe(15_000);
    expect((await import('./answer-limit')).QUOTE_LIMIT_MS).toBe(8_000);
  });

  it.each([
    ['a sale, or a table’s order', (api: Awaited<ReturnType<typeof load>>['api']) => api.recordCounterSale(sale)],
    ['the payment of an open order', (api: Awaited<ReturnType<typeof load>>['api']) => api.settleCounterSale('s', pay)],
    ['the payment of a booking', (api: Awaited<ReturnType<typeof load>>['api']) => api.checkout('a', pay)],
  ])('%s: waits up to the limit, then says nobody answered, as with no internet: the till keeps what it can keep, under the same key', async (_what, call) => {
    let signal: AbortSignal | null | undefined;
    const { api, ANSWER_LIMIT_MS, noAnswer, neverArrived } = await load((_url, init) => {
      signal = init.signal;
      return never();
    });
    let failed: unknown = null;
    void call(api).catch((e: unknown) => (failed = e));
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
    expect(failed).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toBeInstanceOf(Error);
    expect(noAnswer(failed)).toBe(true);
    expect(neverArrived(failed)).toBe(true);
    // The request is given up, so its late answer reaches nobody.
    expect(signal?.aborted).toBe(true);
  });

  it('an answer whose body never ends is no answer either', async () => {
    const { api, ANSWER_LIMIT_MS, noAnswer } = await load(async () => ({ ok: true, status: 200, json: never }) as unknown as Response);
    let failed: unknown = null;
    void api.recordCounterSale(sale).catch((e: unknown) => (failed = e));
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
    expect(noAnswer(failed)).toBe(true);
    expect(failed).not.toBeNull();
  });

  it('a late answer, good or bad, changes nothing and breaks nothing', async () => {
    let answer!: (r: Response) => void;
    const { api, ANSWER_LIMIT_MS } = await load(() => new Promise((resolve) => (answer = resolve)));
    const ends: string[] = [];
    void api.settleCounterSale('s', pay).then(() => ends.push('paid'), () => ends.push('no answer'));
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
    answer(new Response('{}', { status: 500 }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ends).toEqual(['no answer']);
  });

  it('an answer in time leaves no timer behind', async () => {
    const { api } = await load(async () => new Response(JSON.stringify({ saleId: 's' }), { status: 200 }));
    await expect(api.settleCounterSale('s', pay)).resolves.toMatchObject({ saleId: 's' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
