import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fromDashboard } from './dashboard-root';

/**
 * Jira GRW-324 — the service worker stores no logged-in page.
 *
 * These run the real `public/sw.js` against an in-memory `caches` and a stub
 * `fetch`, the way `browser-support.test.ts` runs its probe. The earlier check
 * only searched the file's text for two strings, so it stayed green if the
 * strings sat in a comment or behind the branch they were meant to guard — and
 * the worker cached every page for a shared phone's next user.
 */

const SOURCE = readFileSync(fromDashboard('public/sw.js'), 'utf8');
const ORIGIN = 'https://app.test';

type Listener = (event: never) => void;

function makeWorker(network: (url: string) => Response | Promise<Response>) {
  const listeners: Record<string, Listener> = {};
  const stores = new Map<string, Map<string, Response>>();
  const fetches: string[] = [];
  const keyOf = (r: { url: string } | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;

  const cacheApi = (name: string) => {
    const entries = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, entries);
    return {
      async match(r: { url: string } | string) {
        return entries.get(keyOf(r))?.clone();
      },
      async put(r: { url: string } | string, res: Response) {
        entries.set(keyOf(r), res);
      },
      async addAll(urls: string[]) {
        for (const u of urls) entries.set(keyOf(u), await network(u));
      },
    };
  };

  const caches = {
    open: async (name: string) => cacheApi(name),
    async match(r: { url: string } | string) {
      for (const entries of stores.values()) {
        const hit = entries.get(keyOf(r));
        if (hit) return hit.clone();
      }
      return undefined;
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };

  const self = {
    addEventListener: (type: string, fn: Listener) => void (listeners[type] = fn),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    location: { origin: ORIGIN },
  };
  const fetchImpl = async (r: { url: string } | string) => {
    fetches.push(keyOf(r));
    return network(keyOf(r));
  };

  new Function('self', 'caches', 'fetch', SOURCE)(self, caches, fetchImpl);

  /** One event: what the worker answered (or `undefined` if it left the request to the browser), and whether it stored anything. */
  async function dispatch(type: 'fetch' | 'install' | 'activate', init: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    const event = {
      ...init,
      respondWith: (p: Promise<Response>) => void (answer = p),
      waitUntil: (p: Promise<unknown>) => void waits.push(p),
    };
    listeners[type]!(event as never);
    const response = answer ? await answer : undefined;
    await Promise.all(waits);
    return { response, answered: answer !== undefined };
  }

  const get = (path: string, opts: { mode?: string; headers?: Record<string, string>; method?: string; origin?: string } = {}) =>
    dispatch('fetch', {
      request: {
        url: `${opts.origin ?? ORIGIN}${path}`,
        method: opts.method ?? 'GET',
        mode: opts.mode ?? 'cors',
        headers: new Headers(opts.headers),
      },
    });

  return { dispatch, get, stores, fetches, self };
}

const ok = (body = 'ok') => new Response(body, { status: 200 });
/*
 * Read from the worker, not typed here. Bumping CACHE_VERSION is how an icon or a page change reaches a
 * browser that already has the old one, so it has to be free to bump — a copy of the number in this file
 * makes every bump fail two unrelated tests and look like a regression.
 */
const CURRENT = `booking-dashboard-${/CACHE_VERSION = '([^']+)'/.exec(SOURCE)![1]}`;

/** Everything held in every cache, excluding the offline notice the worker precaches at install. */
const stored = (w: ReturnType<typeof makeWorker>) =>
  [...w.stores.values()].flatMap((entries) => [...entries.keys()]).filter((k) => !k.endsWith('/offline.html'));

describe('the service worker', () => {
  it('precaches only the offline notice at install, and takes over at once', async () => {
    const w = makeWorker(() => ok('offline notice'));
    await w.dispatch('install');
    expect([...(w.stores.get(CURRENT)?.keys() ?? [])]).toEqual([`${ORIGIN}/offline.html`]);
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  describe('a page load (AC-01, AC-02, AC-05)', () => {
    it('always goes to the network and stores nothing', async () => {
      const w = makeWorker(() => ok('<html>Hindi</html>'));
      const r = await w.get('/clients?q=9900100001', { mode: 'navigate' });
      expect(await r.response!.text()).toBe('<html>Hindi</html>');
      expect(stored(w)).toEqual([]);
    });

    it('shows the offline notice when the network fails, never an earlier copy of the page', async () => {
      let offline = false;
      const w = makeWorker((url) => {
        if (offline && !url.endsWith('/offline.html')) throw new TypeError('offline');
        return ok(url.endsWith('/offline.html') ? 'offline notice' : "<html>previous user's clients</html>");
      });
      await w.dispatch('install');
      await w.get('/clients', { mode: 'navigate' }); // visited while online
      offline = true;
      const r = await w.get('/clients', { mode: 'navigate' });
      expect(await r.response!.text()).toBe('offline notice');
    });

    it('does not store a 502 from the proxy either', async () => {
      const w = makeWorker(() => new Response('bad gateway', { status: 502 }));
      const r = await w.get('/', { mode: 'navigate' });
      expect(r.response!.status).toBe(502);
      expect(stored(w)).toEqual([]);
    });

    it('treats a navigation that carries _rsc as a page load, not as a payload', async () => {
      const w = makeWorker(() => ok('page'));
      expect((await w.get('/clients?_rsc=abc', { mode: 'navigate' })).answered).toBe(true);
      expect(stored(w)).toEqual([]);
    });
  });

  describe('what it leaves to the browser (BR-01)', () => {
    it.each([
      ['a Next RSC payload (header)', '/appointments', { headers: { RSC: '1' } }],
      ['a Next RSC payload (query)', '/appointments?_rsc=x1y2', {}],
      ['the API', '/api/v1/appointments', {}],
      ['an upload', '/uploads/tenant-1/logo.png', {}],
    ])('does not answer, and stores nothing, for %s', async (_name, path, opts) => {
      const w = makeWorker(() => ok());
      const r = await w.get(path, opts);
      expect(r.answered).toBe(false);
      expect(w.fetches).toEqual([]);
      expect(stored(w)).toEqual([]);
    });

    it('ignores a POST and another origin', async () => {
      const w = makeWorker(() => ok());
      expect((await w.get('/anything', { method: 'POST' })).answered).toBe(false);
      expect((await w.get('/_next/static/a.js', { origin: 'https://cdn.test' })).answered).toBe(false);
    });
  });

  /*
   * Blind QA (3), 2026-12-29 — a number typed in To buy was never sent when the page was reloaded: Chromium asks the worker about
   * every request, and the closing page is gone before "not mine" comes back. The browser is told at install not to ask for a write.
   */
  describe('a write never waits for the worker', () => {
    it('is routed straight to the network by the browser itself: POST, PUT, PATCH and DELETE, and no read', async () => {
      const w = makeWorker(() => ok());
      const addRoutes = vi.fn(async () => undefined);
      await w.dispatch('install', { addRoutes });
      expect(addRoutes.mock.calls).toEqual([
        [{ condition: { or: ['POST', 'PUT', 'PATCH', 'DELETE'].map((requestMethod) => ({ requestMethod })) }, source: 'network' }],
      ]);
    });

    it('a browser that refuses the rule, or has none (Safari), still installs the worker', async () => {
      const w = makeWorker(() => ok('offline notice'));
      await w.dispatch('install', { addRoutes: async () => Promise.reject(new TypeError('no such condition')) });
      expect([...(w.stores.get(CURRENT)?.keys() ?? [])]).toEqual([`${ORIGIN}/offline.html`]);
      await makeWorker(() => ok()).dispatch('install');
    });
  });

  describe('build assets (AC-04)', () => {
    it('serves a cached chunk without asking the network again', async () => {
      const w = makeWorker(() => ok('chunk'));
      await w.get('/_next/static/chunks/app-1.js');
      await w.get('/_next/static/chunks/app-1.js');
      expect(w.fetches).toEqual([`${ORIGIN}/_next/static/chunks/app-1.js`]);
    });

    it.each([502, 404])('never stores a %i, so the next request fetches again', async (status) => {
      const w = makeWorker(() => new Response('nope', { status }));
      await w.get('/_next/static/chunks/app-2.js');
      await w.get('/_next/static/chunks/app-2.js');
      expect(w.fetches).toHaveLength(2);
      expect(stored(w)).toEqual([]);
    });

    it('never stores a redirect', async () => {
      const redirected = ok();
      Object.defineProperty(redirected, 'redirected', { value: true });
      const w = makeWorker(() => redirected);
      await w.get('/_next/static/chunks/app-3.js');
      expect(stored(w)).toEqual([]);
    });

    it('holds the write open with waitUntil, so it cannot be cut short', async () => {
      const w = makeWorker(() => ok('chunk'));
      await w.get('/_next/static/chunks/app-4.js');
      expect(stored(w)).toEqual([`${ORIGIN}/_next/static/chunks/app-4.js`]);
    });
  });

  describe('install assets', () => {
    it('keeps icons, serving the copy first and refreshing behind it', async () => {
      let version = 'one';
      const w = makeWorker(() => ok(version));
      expect(await (await w.get('/icons/icon-192.png')).response!.text()).toBe('one');
      version = 'two';
      expect(await (await w.get('/icons/icon-192.png')).response!.text()).toBe('one'); // stale first…
      expect(await (await w.get('/icons/icon-192.png')).response!.text()).toBe('two'); // …then refreshed
    });

    /*
     * 2026-11-07 — Chrome re-reads an installed app's manifest to update its home-screen icon. Served stale-first, that
     * check saw the old icon list after a release, and the new icon waited for the next check, a day or more later.
     */
    it.each(['/manifest.json', '/admin-manifest.json'])('serves %s fresh every time, and the stored copy only offline', async (path) => {
      let version = 'one';
      let offline = false;
      const w = makeWorker(() => {
        if (offline) throw new TypeError('offline');
        return ok(version);
      });
      expect(await (await w.get(path)).response!.text()).toBe('one');
      version = 'two';
      expect(await (await w.get(path)).response!.text(), 'the new icon list on the very next read').toBe('two');
      offline = true;
      expect(await (await w.get(path)).response!.text(), 'offline: the last one seen').toBe('two');
    });
  });

  describe('the alert icon (Jira GRW-647)', () => {
    it("is the manifest's own 192px icon, and the file is there", async () => {
      const { APP_ICONS } = await import('../../icons.generated');
      const url = /const ICON_URL = '([^']+)'/.exec(SOURCE)?.[1];
      expect(url).toBe(APP_ICONS.icon192);
      expect(() => readFileSync(fromDashboard(`public${url}`))).not.toThrow();
    });
  });

  describe('activate (AC-03)', () => {
    it('deletes every earlier cache, including one that holds logged-in pages', async () => {
      const w = makeWorker(() => ok());
      w.stores.set('booking-dashboard-v4', new Map([[`${ORIGIN}/clients`, ok("<html>a client's phone</html>")]]));
      w.stores.set('some-other-cache', new Map());
      await w.dispatch('install');
      await w.dispatch('activate');
      expect([...w.stores.keys()]).toEqual([CURRENT]);
      expect(w.self.clients.claim).toHaveBeenCalled();
    });
  });
});
