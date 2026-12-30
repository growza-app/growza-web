import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { middleware } from '../../../middleware';
import { fromDashboard } from './dashboard-root';
import { offlineDevice } from './test-support/offline-device';

/**
 * Jira GRW-800, review of 2026-12-30 — signed out with no internet, the cookies stayed: when it was back, whoever opened the app was in as
 * the one who had left. The device remembers that the sign-out is owed, and shows no signed-in page before the server has it.
 */
let device: ReturnType<typeof offlineDevice>;
let jar: Map<string, string>;
const assign = vi.fn();
const owed = () => jar.has('growza_sign_out_owed');
beforeEach(() => {
  vi.resetModules();
  device = offlineDevice();
  jar = new Map([['growza_lang', 'en']]);
  Object.defineProperty(device.document, 'cookie', {
    get: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    set: (text: string) => {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(text)!;
      if (/max-age=0\b/.test(text)) jar.delete(name!);
      else jar.set(name!, value!);
    },
  });
  Object.assign(device.window, { location: { assign } });
  vi.stubGlobal('sessionStorage', device.storage);
  vi.stubGlobal('localStorage', device.storage);
});
afterEach(() => vi.unstubAllGlobals());

describe('on the device', () => {
  it('no internet: it is owed, and sent once when the sign-in page can', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), Promise.reject(new TypeError('Failed to fetch'))));
    await (await import('./sign-out')).signOut();
    expect(assign).toHaveBeenCalledWith('/login');
    expect(owed()).toBe(true);

    const { sendOwedSignOut } = await import('./sign-out-owed');
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), new Response(null, { status: 500 })));
    await sendOwedSignOut();
    expect(owed(), 'not heard is still owed').toBe(true);
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), new Response(null, { status: 204 })));
    await Promise.all([sendOwedSignOut(), sendOwedSignOut()]);
    expect(owed()).toBe(false);
    await sendOwedSignOut();
    expect(calls).toEqual(Array(3).fill('/api/v1/auth/refresh/sign-out')); // the refresh cookie is sent there only, and outlives the session
  });

  it('a "Wi-Fi without internet" that never answers holds nobody for longer than a few seconds', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_, no) => init.signal!.addEventListener('abort', () => no(init.signal!.reason))));
    const from = Date.now();
    await (await import('./sign-out')).signOut();
    expect(Date.now() - from).toBeLessThan(5_000);
    expect(owed()).toBe(true);
  }, 10_000);

  it('a sign-in waits for the answer itself, longer than the server works on it, and then goes on', async () => {
    jar.set('growza_sign_out_owed', '1');
    let answer!: (r: Response) => void;
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => (signals.push(init.signal!), new Promise((yes, no) => ((answer = yes), init.signal!.addEventListener('abort', () => no(init.signal!.reason))))));
    const limit = vi.spyOn(AbortSignal, 'timeout');
    const { sendOwedSignOut } = await import('./sign-out-owed');
    let gone = false;
    const wait = sendOwedSignOut().then(() => (gone = true));
    // The server stops at 10 seconds (`/auth/logout`): after that nothing it does can end a newer session.
    expect(limit.mock.calls).toEqual([[15_000]]);
    await new Promise((r) => setTimeout(r, 4_300));
    expect(gone, 'not after four seconds, as leaving does').toBe(false);
    // The mark went meanwhile (another tab): the one on its way is waited for all the same.
    jar.delete('growza_sign_out_owed');
    let second = false;
    void sendOwedSignOut().then(() => (second = true));
    await new Promise((r) => setImmediate(r));
    expect(second).toBe(false);
    answer(new Response(null, { status: 200 }));
    await wait;
    expect(signals).toHaveLength(1);
    limit.mockRestore();
  }, 10_000);

  it('the server has it: nothing is owed', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
    await (await import('./sign-out')).signOut();
    expect(owed()).toBe(false);
  });

  it.each([
    ['login/page.tsx', 2],
    ['join/[token]/JoinForm.tsx', 1],
    ['claim-session/page.tsx', 1],
  ])('%s: a sign-in waits for the sign-out before it, or that would end the new session, and settles it', (file, ways) => {
    const src = readFileSync(fromDashboard(`app/(auth)/${file}`), 'utf8');
    expect(src.match(/await sendOwedSignOut\(\);/g)).toHaveLength(ways);
    expect(src.match(/signedIn\(\);\s+window\.location\.replace\('\/'\)/g)).toHaveLength(ways);
  });
});

/* Security, 2026-12-30 — a second tab renewed the session while the sign-out was on its way: answered last, it signed the person in again. */
describe('a renewal beside a sign-out', () => {
  const asked: string[] = [];
  let answer: (r: Response) => void;
  const start = async () => {
    const tab = { ...(await import('./renew-session')), ...(await import('./sign-out-owed')) };
    const how = tab.renewSession();
    await new Promise((r) => setImmediate(r));
    return { ...tab, how };
  };
  const ok = () => new Response('{}', { status: 200 });
  beforeEach(() => {
    asked.length = 0;
    vi.stubGlobal('fetch', (url: string) => (asked.push(url), url.endsWith('/refresh') ? new Promise<Response>((r) => (answer = r)) : Promise.resolve(ok())));
  });

  it('none is asked for while a sign-out is owed', async () => {
    jar.set('growza_sign_out_owed', '1');
    expect(await (await start()).how).toBe('signedOut');
    expect(asked).toEqual([]);
  });

  it.each([['still owed', false], ['answered already', true]])('one answered after it is ended too (the sign-out is %s)', async (_when, settled) => {
    const { how, oweSignOut, signOutSettled } = await start();
    oweSignOut();
    if (settled) signOutSettled();
    answer(ok());
    expect(await how).toBe('signedOut');
    expect(asked).toEqual(['/api/v1/auth/refresh', '/api/v1/auth/refresh/sign-out']);
    expect(owed()).toBe(false);
  });

  it('somebody has signed in since: their session is not ended by it', async () => {
    const { how, oweSignOut, signedIn } = await start();
    oweSignOut();
    signedIn();
    answer(ok());
    expect(await how).toBe('signedOut');
    expect(asked).toEqual(['/api/v1/auth/refresh']);
  });

  it('with no sign-out it is a renewal as before', async () => {
    const { how } = await start();
    answer(ok());
    expect(await how).toBe('renewed');
  });
});

describe('the pages (middleware)', () => {
  const open = (path: string, cookie = 'growza_session=t; growza_sign_out_owed=1') =>
    middleware(new NextRequest(`http://localhost:3100${path}`, { headers: { cookie, host: 'app.growza.biz', 'x-forwarded-proto': 'https' } }));
  it.each(['/', '/pos', '/customers/c1', '/pos?_rsc=x1'])('%s is the sign-in page while it is owed', (path) => {
    const res = open(path);
    expect([res.status, res.headers.get('location'), res.headers.get('cache-control')]).toEqual([307, 'https://app.growza.biz/login', 'no-store']);
  });
  it.each(['/login', '/join/abc', '/claim-session', '/till-offline', '/api/v1/auth/logout', '/sw.js'])('%s is as before', (path) => {
    expect(open(path).headers.get('location')).toBeNull();
  });
  it('nothing owed: every page is as before', () => {
    for (const cookie of ['growza_session=t', 'growza_session=t; growza_sign_out_owed=']) expect(open('/', cookie).headers.get('location')).toBeNull();
  });
});
