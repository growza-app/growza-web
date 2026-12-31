import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { run } from '../lib/run-component';

/**
 * Review, 29 Dec 2026 — back in the app after more than an hour, the page was read with the session cookie that had run out: a 401 put
 * `SessionResume` in place of the page, and typed counts were gone. The session is renewed first (`SessionRefresh`), then the page is read.
 */
const refresh = vi.hoisted(() => vi.fn());
vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }), usePathname: () => '/products/p1/sizes' }));

const { api } = await import('../lib/api');
const { LiveRefresh } = await import('./LiveRefresh');
const { SessionRefresh } = await import('./SessionRefresh');

let answer: { ok: (status: number, body?: object) => void; lost: () => void };
let asked: string[];
let comeBack: () => void;
let online: () => void;
let went: string[];
/** What every route but the renewal answers. */
let other: () => Response;
beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  asked = [];
  const heard: Array<() => void> = [];
  vi.stubGlobal('document', { documentElement: { lang: 'en' }, visibilityState: 'visible', addEventListener: (_: string, fn: () => void) => heard.push(fn), removeEventListener: () => undefined });
  const heardOnline: Array<() => void> = [];
  went = [];
  other = () => new Response('{"version":"v1"}', { status: 200 });
  vi.stubGlobal('window', {
    location: { pathname: '/products/p1/sizes', assign: (to: string) => went.push(to) },
    sessionStorage: { getItem: () => null, setItem: () => undefined },
    fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
    addEventListener: (on: string, fn: () => void) => on === 'online' && heardOnline.push(fn),
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  });
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!url.endsWith('/auth/refresh')) return Promise.resolve(other());
    asked.push(url);
    return new Promise<Response>((done, fail) => {
      answer = { ok: (status, body = {}) => done(new Response(JSON.stringify(body), { status })), lost: () => fail(new TypeError('Failed to fetch')) };
      init?.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
    });
  });
  // In the layout's order.
  run(LiveRefresh, {});
  run(SessionRefresh, {});
  comeBack = () => heard.forEach((fn) => fn());
  online = () => heardOnline.forEach((fn) => fn());
});
afterEach(async () => {
  // A renewal nobody answered is given up, so the next test starts with none.
  await vi.advanceTimersByTimeAsync(25_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it('the session is renewed first, once, and then the page is read', async () => {
  comeBack();
  await pass(500);
  expect(asked).toEqual(['/api/v1/auth/refresh']);
  expect(refresh).not.toHaveBeenCalled();
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  await pass(10_000);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('signed out for good: the page is read, and leads to the sign-in screen as before', async () => {
  comeBack();
  answer.ok(401);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('no network: the page stays as it is, and the next return asks again', async () => {
  comeBack();
  answer.lost();
  await pass(10_000);
  expect(refresh).not.toHaveBeenCalled();
  comeBack();
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
});

const signedOut = () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });

it('a slow renewal: the page is not read before it is through, however long that is', async () => {
  comeBack();
  await pass(12_000);
  expect(refresh).not.toHaveBeenCalled();
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(asked).toHaveLength(1);
});

it('the sign-in service is down: the page stays, and the next tick asks again and reads it, on a screen that is not live too', async () => {
  comeBack();
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(29_000);
  expect(refresh).not.toHaveBeenCalled();
  expect(asked).toHaveLength(1);
  await pass(1_500);
  expect(asked).toHaveLength(2);
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  await pass(60_000);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('the sign-in service is down but the session is still good: the next tick reads the page (review)', async () => {
  comeBack();
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(30_500);
  expect(asked).toHaveLength(2);
  expect(refresh).not.toHaveBeenCalled();
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('and with the session run out it stays as it is', async () => {
  other = signedOut;
  comeBack();
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(30_500);
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(1_000);
  expect(refresh).not.toHaveBeenCalled();
  expect(went).toEqual([]);
});

it('no network: the read that was dropped is made when it is back', async () => {
  online();
  expect(asked).toHaveLength(0);
  comeBack();
  answer.lost();
  await pass(1_000);
  online();
  expect(asked).toHaveLength(2);
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('a renewal with no answer at all is given up, and the next tick asks anew', async () => {
  comeBack();
  await pass(30_500);
  expect(asked).toHaveLength(2);
  answer.ok(200);
  await pass(0);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('the bell meets "signed out" at the same moment: it shares the renewal, and nobody is sent to /login while it is under way or cannot be made', async () => {
  other = signedOut;
  comeBack();
  const bell = api.liveVersion().catch((e: Error) => e);
  await pass(6_000);
  expect(asked).toHaveLength(1);
  expect(await bell).toBeInstanceOf(Error);
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(0);
  const later = api.liveVersion().catch((e: Error) => e);
  await pass(0);
  answer.ok(401, { error: 'provider_unavailable' });
  await pass(0);
  expect(await later).toBeInstanceOf(Error);
  expect(went).toEqual([]);
  expect(refresh).not.toHaveBeenCalled();
});

it('signed out for good, the bell still goes to /login', async () => {
  other = signedOut;
  comeBack();
  const bell = api.liveVersion().catch((e: Error) => e);
  await pass(500);
  answer.ok(401, { error: 'refresh_failed' });
  await bell;
  // Jira GRW-803 (review S6) — once what the device keeps of customers is closed.
  await vi.waitFor(() => expect(went).toEqual(['/login']));
});
