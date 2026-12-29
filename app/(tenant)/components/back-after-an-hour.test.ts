import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { run } from '../lib/run-component';

/**
 * Review, 29 Dec 2026 — back in the app after more than an hour, the page was read with the session cookie that had run out: a 401 put
 * `SessionResume` in place of the page, and typed counts were gone. The session is renewed first (`SessionRefresh`), then the page is read.
 */
const refresh = vi.hoisted(() => vi.fn());
vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }), usePathname: () => '/products/p1/sizes' }));

const { LiveRefresh } = await import('./LiveRefresh');
const { SessionRefresh } = await import('./SessionRefresh');

let answer: { ok: (status: number) => void; lost: () => void };
let asked: string[];
let comeBack: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  asked = [];
  const heard: Array<() => void> = [];
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (_: string, fn: () => void) => heard.push(fn), removeEventListener: () => undefined });
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    return new Promise<Response>((done, fail) => (answer = { ok: (status) => done(new Response('{}', { status })), lost: () => fail(new TypeError('Failed to fetch')) }));
  });
  // In the layout's order.
  run(LiveRefresh, {});
  run(SessionRefresh, {});
  comeBack = () => heard.forEach((fn) => fn());
});
afterEach(() => {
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

it('a weak network holds the page for 4 seconds and no longer', async () => {
  comeBack();
  await pass(3_900);
  expect(refresh).not.toHaveBeenCalled();
  await pass(200);
  expect(refresh).toHaveBeenCalledTimes(1);
});
