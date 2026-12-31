import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fromDashboard } from './dashboard-root';
import { FakeIdb } from './test-support/fake-idb';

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

  const idb = new FakeIdb();
  new Function('self', 'caches', 'fetch', 'indexedDB', SOURCE)(self, caches, fetchImpl, idb);
  /** What `till-copy.ts` keeps of who is signed in here: a till can open. Null: nobody. */
  const till = async (newest: number | null) => {
    const ask = idb.open('growza-till-copy', 1) as { onupgradeneeded?: () => void; onsuccess?: () => void; result?: never };
    await new Promise<void>((done) => {
      ask.onupgradeneeded = () => void (ask.result as unknown as { createObjectStore: (n: string, o: object) => void }).createObjectStore('login', { keyPath: 'id' });
      ask.onsuccess = () => done();
    });
    if (newest !== null) idb.poke('login', { id: 'now', newest }, 'growza-till-copy');
  };

  /** One event: what the worker answered (or `undefined` if it left the request to the browser), and whether it stored anything. */
  async function dispatch(type: 'fetch' | 'install' | 'activate' | 'message', init: Record<string, unknown> = {}) {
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

  return { dispatch, get, stores, fetches, self, idb, till };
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

  /*
   * Jira GRW-800 — a till opens with no internet from one page that is the same for everybody. What is in the caches is read back whole:
   * GRW-324 was a page of clients left behind on a shared phone.
   */
  describe("the till's page (GRW-800)", () => {
    const VERSION = 'abc123';
    const SHELL = `growza-till-shell-${VERSION}`;
    const pageOf = (version: string) =>
      `<html><head><meta name="till-shell" content="${version}"/><link rel="stylesheet" href="/_next/static/css/a.css"/></head><body><script src="/_next/static/chunks/main-${version}.js"></script></body></html>`;
    const PERSONAL = 'Meena Rao +919845311101 ₹24,000';
    /** A server that answers everything a till's page loads, and whatever else is asked of it with somebody's data. */
    const site = (state: { version: string; down?: 'offline' | number; broken?: string }) => (url: string) => {
      const { pathname } = new URL(url, ORIGIN);
      if (state.down === 'offline') throw new TypeError('offline');
      if (state.down) return new Response('away', { status: state.down });
      if (state.broken === pathname) return new Response('gone', { status: 404 });
      if (pathname === '/offline.html') return ok('offline notice');
      if (pathname === '/till-offline') return ok(pageOf(state.version));
      if (pathname === '/_next/static/css/a.css') return ok('@font-face{src:url(/_next/static/media/noto.woff2)}');
      if (pathname.startsWith('/_next/static/chunks/main-')) return ok('c.u=e=>"static/chunks/47.lazy.js"');
      if (pathname.startsWith('/_next/static/')) return ok('part');
      return ok(PERSONAL);
    };
    /** Asked by a page of a till; what the worker answered. */
    const keep = async (w: ReturnType<typeof makeWorker>, version = VERSION) => {
      const said: unknown[] = [];
      await w.dispatch('message', { data: { tillShell: version }, ports: [{ postMessage: (m: unknown) => said.push(m) }] });
      return said;
    };
    const DAY = 86_400_000;
    const text = async (r: { response: Response | undefined }) => r.response!.text();

    it('is kept with everything it is made of, that which its scripts load later too', async () => {
      const w = makeWorker(site({ version: VERSION }));
      await keep(w);
      expect([...w.stores.get(SHELL)!.keys()].map((k) => k.replace(ORIGIN, '')).sort()).toEqual([
        '/_next/static/chunks/47.lazy.js', `/_next/static/chunks/main-${VERSION}.js`, '/_next/static/css/a.css', '/_next/static/media/noto.woff2', '/till-offline',
      ]);
    });

    // QA, 30 Dec 2026 — the general notice said nothing of how to make the till open.
    it.each([
      ['en', '/pos', 'Open the till once with the internet on. After that it also works without it.'],
      ['hi', '/orders/new', 'एक बार इंटरनेट के साथ काउंटर खोलें। उसके बाद यह बिना इंटरनेट भी चलेगा।'],
      ['en', '/stock', 'Growza needs an internet connection'],
      ['en', '/', 'Growza needs an internet connection'],
    ])('no till was opened on this browser (%s): %s says "%s"', async (lang, path, words) => {
      const state: Parameters<typeof site>[0] = { version: VERSION };
      const notice = readFileSync(fromDashboard('public/offline.html'), 'utf8');
      const w = makeWorker((url) => (url.endsWith('/offline.html') ? ok(notice) : site(state)(url)));
      Object.assign(w.self, { cookieStore: { get: async () => ({ value: lang }) } });
      await w.dispatch('install');
      state.down = 'offline';
      const said = await text(await w.get(path, { mode: 'navigate' }));
      expect(said).toContain(words);
      expect(said.match(/<p>/g)).toHaveLength(1);
      expect(said.includes('Retry')).toBe(lang === 'en');
    });

    it('nothing of anybody is ever stored, whatever a day at the till asks for', async () => {
      const state: Parameters<typeof site>[0] = { version: VERSION };
      const w = makeWorker(site(state));
      await w.dispatch('install');
      await keep(w);
      const day = async () => {
        for (const page of ['/', '/pos', '/orders/new', '/products/sell', '/orders', '/customers/c1', '/login', '/till-offline', '/clients?q=9900100001']) await w.get(page, { mode: 'navigate' });
        for (const call of ['/api/v1/till-pack?locationId=mg', '/api/v1/till-pack/photos?locationId=mg&products=bat', '/api/v1/me', '/api/v1/products', '/uploads/biz/bat.webp', '/pos?_rsc=x1', '/till-offline?_rsc=x1']) await w.get(call);
      };
      await day();
      state.down = 'offline';
      await day();
      state.down = 502;
      await day();
      await w.dispatch('activate');
      for (const [name, entries] of w.stores) {
        for (const [url, response] of entries) {
          expect(url, name).toMatch(new RegExp(`^${ORIGIN}/(?:_next/static/|till-offline$|offline\\.html$)`));
          expect(await response.clone().text(), url).not.toContain('Meena');
        }
      }
    });

    it('is asked for with no cookie', () => {
      expect(SOURCE).toContain("fetch(SHELL_PAGE, { credentials: 'omit', cache: 'no-store' })");
    });

    it('opens when a page cannot be loaded; the platform’s own pages keep the notice', async () => {
      const state: Parameters<typeof site>[0] = { version: VERSION };
      const w = makeWorker(site(state));
      await w.dispatch('install');
      await keep(w);
      await w.till(Date.now() - DAY);
      expect(await text(await w.get('/pos', { mode: 'navigate' })), 'online: the page itself').toBe(PERSONAL);
      state.down = 'offline';
      for (const page of ['/', '/pos', '/orders', '/login']) expect(await text(await w.get(page, { mode: 'navigate' })), page).toBe(pageOf(VERSION));
      expect(await text(await w.get('/admin/businesses', { mode: 'navigate' }))).toBe('offline notice');
      state.down = 502;
      expect(await text(await w.get('/pos', { mode: 'navigate' })), 'the server is away').toBe(pageOf(VERSION));
      expect((await w.get('/orders', { mode: 'navigate' })).response!.status, 'no till: as it answered').toBe(502);
    });

    it('opens the till after eight seconds of no answer', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        let slow = false;
        const answer = site({ version: VERSION });
        const w = makeWorker((url) => (slow ? new Promise<Response>(() => undefined) : answer(url)));
        await keep(w);
        await w.till(Date.now() - DAY);
        slow = true;
        const opened = w.get('/pos', { mode: 'navigate' });
        await vi.advanceTimersByTimeAsync(8_000);
        expect(await text(await opened)).toBe(pageOf(VERSION));
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['nobody is signed in here', null],
      ['its prices are more than seven days old', Date.now() - 8 * DAY],
    ])('%s: a slow page is waited for, and an answer of 502 is shown, for the till has nothing to open', async (_why, newest) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        let answer!: (r: Response) => void;
        const state = { slow: false };
        const online = site({ version: VERSION });
        const w = makeWorker((url) => (state.slow ? new Promise<Response>((r) => (answer = r)) : online(url)));
        await keep(w);
        await w.till(newest);
        state.slow = true;
        const opened = w.get('/pos', { mode: 'navigate' });
        await vi.advanceTimersByTimeAsync(20_000);
        for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
        answer(ok('the page, late'));
        expect(await text(await opened)).toBe('the page, late');
        const away = w.get('/pos', { mode: 'navigate' });
        answer(new Response('away', { status: 502 }));
        expect((await away).response!.status).toBe(502);
      } finally {
        vi.useRealTimers();
      }
    });

    it('says whether it has the page: not when the internet went meanwhile, and at once when it is there', async () => {
      const state: Parameters<typeof site>[0] = { version: VERSION, down: 'offline' };
      const w = makeWorker(site(state));
      expect(await keep(w)).toEqual([{ kept: false }]);
      state.down = undefined;
      expect(await keep(w)).toEqual([{ kept: true }]);
      const before = w.fetches.length;
      expect(await keep(w)).toEqual([{ kept: true }]);
      expect(w.fetches).toHaveLength(before);
    });

    it('asked twice at once, it is got once', async () => {
      const w = makeWorker(site({ version: VERSION }));
      expect(await Promise.all([keep(w), keep(w)])).toEqual([[{ kept: true }], [{ kept: true }]]);
      expect(w.fetches.filter((u) => u.endsWith('/till-offline'))).toHaveLength(1);
    });

    it('a till left open over a release has the page of the release: whole, under its own version', async () => {
      const w = makeWorker(site({ version: 'v2' }));
      expect(await keep(w, 'v1')).toEqual([{ kept: true }]);
      expect([...w.stores].filter(([, entries]) => entries.has(`${ORIGIN}/till-offline`)).map(([name]) => name)).toEqual(['growza-till-shell-v2']);
    });

    it('cut in the middle it is not used, and the one before opens', async () => {
      const state: Parameters<typeof site>[0] = { version: VERSION };
      const w = makeWorker(site(state));
      await keep(w);
      state.version = 'next1';
      state.broken = '/_next/static/chunks/main-next1.js';
      await keep(w, 'next1');
      state.down = 'offline';
      expect(await text(await w.get('/pos', { mode: 'navigate' }))).toBe(pageOf(VERSION));
    });

    it('a new version is stored whole beside the one before, and the update of this worker takes neither (BR-5)', async () => {
      const state: Parameters<typeof site>[0] = { version: 'v1' };
      const w = makeWorker(site(state));
      for (const version of ['v1', 'v2', 'v3']) {
        state.version = version;
        await keep(w, version);
      }
      // Not out yet: what the server has is kept already.
      await keep(w, 'v4');
      await w.dispatch('activate');
      expect([...w.stores.keys()].filter((k) => k.startsWith('growza-till-shell-') && w.stores.get(k)!.has(`${ORIGIN}/till-offline`))).toEqual(['growza-till-shell-v2', 'growza-till-shell-v3']);
      state.down = 'offline';
      expect(await text(await w.get('/', { mode: 'navigate' }))).toBe(pageOf('v3'));
    });
  });
});
