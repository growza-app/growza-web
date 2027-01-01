// Service worker for the admin dashboard PWA.
//
// Jira GRW-324 — this worker stores NO logged-in page.
//
// This app is a live operational tool (bookings, availability, offers): stale
// data is the risk, not slowness. And every page it serves is personal — it
// changes with the signed-in person and with their language — so a copy saved
// by URL is wrong by construction: after sign-out it is the previous user's
// client names and phone numbers, after a language switch it is the old
// language. The first version cached every page it served and served the copy
// when the network failed; nothing ever purged it.
//
// So it caches only what is the same for everyone and safe to keep:
//   - hashed build assets (/_next/static/) — cache-first, they never change
//   - the install icons (hashed names)   — stale-while-revalidate
//   - the manifests                      — network first, the copy only when offline
// and everything else — pages, Next's RSC payloads, /api/*, /uploads/* — goes
// straight to the network, untouched. If a PAGE load fails because the device
// is offline, a small honest offline notice replaces the browser's error page.
//
// Jira GRW-800 — and one page more: `/till-offline`, that a till opens from with no internet. It is asked for with no cookie, is the same
// for everybody, and says nothing of anybody: names, products and prices are in this device's own store, which signing out empties.
//
// Only an OK, non-redirected response is ever stored, and every write is held
// open with event.waitUntil so the worker cannot be stopped mid-write.

// v7 — bumping this is what deletes the logged-in pages the earlier versions
// left on people's devices: `activate` removes every cache but the current one.
// v7 also replaces the worker itself, which is how Jira GRW-647's `push` and
// `notificationclick` listeners below reach a device that already has v6.
const CACHE_VERSION = 'v8';
const CACHE_NAME = `booking-dashboard-${CACHE_VERSION}`;
const OFFLINE_URL = '/offline.html';

/**
 * Blind QA (3), 2026-12-29 — a write never waits for this worker. The `fetch` listener below leaves every write to the browser, but
 * Chromium still asks it first, and a page that is closing is gone before the answer: a number typed in To buy was never sent on a
 * reload, on Back or on a typed address (0 of 48 tries; 48 of 48 with this rule, also with the worker asleep). The rule is read by the
 * browser itself, so the request goes straight out. Safari has no such rule and does not lose the request.
 */
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE'];

self.addEventListener('install', (event) => {
  if (event.addRoutes) {
    // A browser that refuses the rule keeps the worker it had before the rule.
    event.waitUntil(event.addRoutes({ condition: { or: WRITES.map((requestMethod) => ({ requestMethod })) }, source: 'network' }).catch(() => {}));
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([OFFLINE_URL])).then(() => self.skipWaiting()),
  );
});

// skipWaiting + claim on purpose: a worker that waits for every tab to close
// would leave the old caches on an installed app that is never closed.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && !key.startsWith(SHELL)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/*
 * Jira GRW-800 (FR-1, BR-5) — the till's page with everything it is made of, in one cache for each version of the app: the page is put in
 * last, so a cache that has it is whole, and a till is never half old and half new. A page of a browser that is a till asks for it
 * (`KeepTillCopy`). A new version is stored beside the one before, and is what the NEXT load opens: nothing here replaces an open page.
 */
const SHELL = 'growza-till-shell-';
const SHELL_PAGE = '/till-offline';
/** A page of a till is not waited for longer than this, where the till can open from here. */
const SHELL_AFTER_MS = 8000;
const PARTS_MAX = 400;
/** Every build file named in the page, in its styles and in the scripts themselves (those they load later). */
const PARTS = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[\w.~%()[\]/-]+?\.(?:js|css|woff2)/g;
const partsIn = (text) => [...new Set(text.match(PARTS) ?? [])].map((path) => (path.startsWith('/') ? path : `/_next/${path}`));

/** What is being got now, by the version asked for: a page asks again while it waits. */
const keeping = new Map();
self.addEventListener('message', (event) => {
  const version = event.data?.tillShell;
  if (typeof version !== 'string' || !VERSION_TEXT.test(version)) return;
  const work =
    keeping.get(version) ??
    keepShell(version)
      .catch(() => false)
      .finally(() => keeping.delete(version));
  keeping.set(version, work);
  // The page asks until it hears that this browser has it (`keep-shell.ts`).
  event.waitUntil(work.then((kept) => event.ports?.[0]?.postMessage({ kept })));
});
const VERSION_TEXT = /^[\w.-]{1,80}$/;

/** True: the page is here, whole, for the version asked for or a newer one that is out already. */
async function keepShell(asked) {
  // `dev`: a build with no version of its own is every time another one.
  const has = async (version) => version !== 'dev' && (await caches.keys()).includes(SHELL + version) && Boolean(await (await caches.open(SHELL + version)).match(SHELL_PAGE));
  if (await has(asked)) return true;
  const page = await fetch(SHELL_PAGE, { credentials: 'omit', cache: 'no-store' });
  if (!page.ok || page.redirected) return false;
  const html = await page.clone().text();
  // The page says of which version it is, and is kept as that one.
  const version = /name="till-shell" content="([^"]+)"/.exec(html)?.[1];
  if (!version || !VERSION_TEXT.test(version)) return false;
  if (await has(version)) return true;
  const name = SHELL + version;
  const cache = await caches.open(name);
  const all = new Set(partsIn(html));
  for (const path of all) {
    if (all.size > PARTS_MAX) return false;
    const had = await caches.match(path);
    const part = had ?? (await fetch(path, { credentials: 'omit' }));
    if (!part.ok || part.redirected) return false;
    if (/\.(?:js|css)$/.test(path)) for (const more of partsIn(await part.clone().text())) all.add(more);
    await cache.put(path, part);
  }
  await cache.put(SHELL_PAGE, page);
  // The one before stays, for a page still open.
  const shells = (await caches.keys()).filter((key) => key.startsWith(SHELL) && key !== name);
  await Promise.all(shells.slice(0, -1).map((key) => caches.delete(key)));
  return true;
}

/** The newest whole one, or nothing: this browser is no till. */
async function shell() {
  for (const key of (await caches.keys()).filter((k) => k.startsWith(SHELL)).reverse()) {
    const page = await (await caches.open(key)).match(SHELL_PAGE);
    if (page) return page;
  }
  return undefined;
}

/** Where a till is, and where the app's icon opens. */
// Jira GRW-805 — a salon's Record payment is a till too (`shell-state.ts`).
// Jira GRW-806 — and today's bookings, as a till: their payment is taken with no internet.
const OPENS_TILL = ['/', '/pos', '/orders/new', '/products/sell', '/appointments/new', '/appointments'];
/** The platform's own pages, and what the API answers itself, are no till's. */
const notOurs = (pathname) => /^\/(?:admin|api|uploads|d)(?:\/|$)/.test(pathname);

const WEEK_MS = 7 * 86_400_000;
/**
 * Would a till open here: somebody who bills is signed in, with prices of the last seven days (`till-copy.ts`)? The page decides that by
 * itself; this is only whether to stop waiting for the network. With nothing to open, the page that was asked for is all there is.
 */
async function tillOpens() {
  const db = await openStore('growza-till-copy').catch(() => null); // storage is blocked
  if (!db) return false;
  try {
    const login = await inStore(db, ['login'], 'readonly', (store) => store('login').get('now'));
    return login?.newest > Date.now() - WEEK_MS;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/**
 * QA, 30 Dec 2026 — a till's address with no till's page here: no till was ever opened on this browser, and it says so. A copy of its own, so
 * that the notice stays one file; the words are those of `payFlow.offline.noCopy`.
 */
const NO_TILL = 'Open the till once with the internet on. After that it also works without it.';
const NO_TILL_HI = 'एक बार इंटरनेट के साथ काउंटर खोलें। उसके बाद यह बिना इंटरनेट भी चलेगा।';
async function offlineNotice(pathname) {
  const notice = await caches.match(OFFLINE_URL);
  if (!notice || pathname === '/' || !OPENS_TILL.includes(pathname)) return notice;
  const hindi = (await self.cookieStore?.get('growza_lang').catch(() => null))?.value === 'hi';
  let html = (await notice.text()).replace(/<p>.*<\/p>/, `<p>${hindi ? NO_TILL_HI : NO_TILL}</p>`);
  if (hindi) html = html.replace("You're offline", 'इंटरनेट नहीं है').replace('>Retry<', '>फिर कोशिश करें<');
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function openPage(request, pathname) {
  const atTill = OPENS_TILL.includes(pathname);
  const till = async () => (atTill && (await tillOpens()) ? shell() : undefined);
  let timer;
  try {
    const page = fetch(request);
    const late = new Promise((resolve) => {
      if (atTill) timer = setTimeout(resolve, SHELL_AFTER_MS);
    }).then(async () => (await till()) ?? page);
    const response = await Promise.race([page, late]);
    // The API or the server behind the proxy is away: a till bills all the same.
    return [502, 503, 504].includes(response.status) ? ((await till()) ?? response) : response;
  } catch {
    return (notOurs(pathname) ? undefined : await shell()) ?? (await offlineNotice(pathname)) ?? Response.error();
  } finally {
    clearTimeout(timer);
  }
}

/** Hashed build output: the same for everyone, and a URL never changes its content. */
const isBuildAsset = (pathname) => pathname.startsWith('/_next/static/');

/** What installing the app needs: the same for everyone, and small. */
const isInstallAsset = (pathname) => pathname.startsWith('/icons/');

/**
 * The manifests: what an installed app's name and icons are. Chrome re-reads it to update the home-screen icon, so it
 * must see today's — network first; the stored copy is only for a device that is offline.
 */
const isManifest = (pathname) => pathname === '/manifest.json' || pathname === '/admin-manifest.json';

/**
 * Keeps a copy of `response` and hands it back. A 502 from the proxy during a
 * deploy, a 404, or a redirect is returned to the page but never stored — one
 * bad response must not stick to a URL until somebody bumps the version.
 */
function store(event, request, response) {
  if (!response.ok || response.redirected) return response;
  const copy = response.clone();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.put(request, copy))
      .catch(() => {}),
  );
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // A page load: always the network. Only a failed load — the device is offline —
  // gets the till's page or the offline notice; nothing about the page was ever kept.
  if (request.mode === 'navigate') {
    event.respondWith(openPage(request, url.pathname));
    return;
  }

  if (isBuildAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => cached ?? fetch(request).then((response) => store(event, request, response))),
    );
    return;
  }

  if (isManifest(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => store(event, request, response))
        .catch(async () => (await caches.match(request)) ?? Response.error()),
    );
    return;
  }

  if (isInstallAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => store(event, request, response))
          .catch(() => cached ?? Response.error());
        if (cached) event.waitUntil(network); // the refresh must not be cut short
        return cached ?? network;
      }),
    );
  }

  // Anything else — RSC payloads, /api/*, /uploads/* — is not handled here, so
  // the browser goes to the network as if there were no worker.
});

/*
 * Jira GRW-647 — phone alerts.
 *
 * Both listeners are event-driven: they cost nothing when nothing is being pushed, and they touch neither the
 * `fetch` handler above nor the caches. A device whose owner has never turned an alert on will never fire them.
 *
 * The payload is written by `modules/alerts/deliver.ts` and holds no customer name and no phone number — it
 * crosses Google's and Apple's servers to get here. `url` opens the app, which then fetches the real detail
 * over the session's own auth.
 */
/**
 * The manifest's own 192px icon. Written by `tools/make-icons.mjs` with the manifests — by hand it went stale once:
 * from the "G and arrow" icon until 2026-11-07 every alert pointed at a file that had been deleted.
 */
const ICON_URL = '/icons/icon-192.c9592266.png';

self.addEventListener('push', (event) => {
  // A push with no data, or with something that is not our JSON, is not a reason to show nothing: the browser
  // REQUIRES a visible notification for every push (userVisibleOnly), and some browsers post their own
  // "this site has been updated in the background" if we do not. So there is always a fallback.
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const title = typeof payload.title === 'string' ? payload.title : 'Growza';
  const body = typeof payload.body === 'string' ? payload.body : 'Something happened at your business.';
  const url = typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      // The same file the manifest names. Content-hashed, so it changes when the icon does — and it is already
      // in this worker's cache, because `isInstallAsset` keeps /icons/.
      icon: ICON_URL,
      badge: ICON_URL,
      // Same tag replaces rather than stacks: a Saturday rush leaves one line in the shade saying the latest,
      // not forty the owner has to clear one at a time.
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url ?? '/';

  /*
   * Focus the app if it is already open, rather than opening a second copy of it.
   *
   * `includeUncontrolled` matters: a tab opened before this worker took control is still the owner's app, and
   * leaving it out would open a new window beside the one they are looking at.
   */
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          /*
           * Navigate the tab they already have, THEN bring it forward — both paths, which the first version
           * did not do (review 2026-10-24): it focused only when `navigate` rejected, so on the success path a
           * background window was navigated and never raised, and from the owner's side the notification
           * simply vanished.
           *
           * `navigate` can reject on an older browser or a cross-origin tab; focusing is still better than
           * nothing, so that failure falls through to the same focus.
           */
          if (!client.navigate) return client.focus();
          return client
            .navigate(target)
            .then((navigated) => (navigated ?? client).focus())
            .catch(() => client.focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

/*
 * Jira GRW-797 (FR-1) — the bills a till kept with no internet, sent with the app closed or behind another app, where the browser has
 * Background Sync. The open app does it otherwise (`app/(tenant)/lib/offline-sender.ts`), and never both: this leaves it to a page that
 * can be seen, and takes the same lock. A browser without locks does not come here.
 *
 * It sends only what the page has said is kept (`sender` › `background`), only under the sign-in that said so, and writes only what the
 * server HAS: a bill it refuses, or fails on, stays as it is for the page, which knows the words and the waits. The bill's own id is its
 * key, so one sent here and there is one sale.
 */
const SEND = 'growza-till-send';
const SEND_LIMIT_MS = 15_000;
/** Who is signed in is asked before each bill: two requests for one, and a sign-in may make 300 a minute. */
const SEND_GAP_MS = 400;
const pause = () => new Promise((resolve) => setTimeout(resolve, SEND_GAP_MS));

self.addEventListener('sync', (event) => {
  if (event.tag === SEND) event.waitUntil(sendKeptBills());
});

const later = () => new Error('Bills still wait'); // the browser calls again, a little later each time

async function sendKeptBills() {
  const locks = self.navigator?.locks;
  if (!locks) return;
  const left = await locks.request(SEND, { ifAvailable: true }, (lock) => (lock ? sendAllowed() : 1));
  if (left > 0) throw later();
}

const inView = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).some((c) => c.visibilityState === 'visible');

async function ours(path, init) {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), SEND_LIMIT_MS);
  try {
    const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: giveUp.signal, ...init });
    return { status: res.status, body: await res.json().catch(() => null), waitMs: Number(res.headers.get('retry-after') ?? 0) * 1000 };
  } finally {
    clearTimeout(timer);
  }
}

/** Not now: for every tab too, when the server says how long. */
async function notNow(db, { waitMs }) {
  if (waitMs > 0) await inStore(db, ['sender'], 'readwrite', (s) => void s('sender').put({ id: 'hold', until: Date.now() + waitMs })).catch(() => undefined);
  throw later();
}

/** The very person who kept them, in the same business; never a support session: else null. The session is renewed once, as a page does. */
async function sameSignIn(db, who, stillAllowed) {
  let me = await ours('/api/v1/me');
  // Not after a sign-out in a tab: it would bring the session back.
  if (me.status === 401 && (await stillAllowed()) && (await ours('/api/v1/auth/refresh', { method: 'POST' })).status < 300) me = await ours('/api/v1/me');
  if (me.status >= 500 || me.status === 429) await notNow(db, me);
  return me.status === 200 && !me.body?.impersonation && me.body?.member?.userId === who.userId && me.body?.tenant?.id === who.tenantId ? me.body.member : null;
}

/** Null: this device keeps no bills, and none is made here. */
const openTill = () => openStore('growza-till');
const openStore = (name) =>
  new Promise((resolve) => {
    const ask = indexedDB.open(name);
    ask.onupgradeneeded = () => ask.transaction.abort();
    ask.onerror = () => resolve(null);
    ask.onsuccess = () => {
      ask.result.onversionchange = () => ask.result.close();
      resolve(ask.result);
    };
  });
/** One transaction; resolves with what `work` asked for, once it is stored. */
const inStore = (db, stores, mode, work) =>
  new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, { durability: 'strict' });
    const asked = work((name) => tx.objectStore(name));
    tx.oncomplete = () => resolve(asked?.result);
    tx.onabort = () => reject(tx.error ?? new Error('Not stored'));
  });

/** Jira GRW-798 — with what the customer's paper says, as `toSend` in `offline-bill-check.ts`: a test holds the two together. */
function toSend({ body, lines, gst, offers, totalMinor, rulesVersion, gstShown, services }) {
  if (!Array.isArray(lines) || !gst || !offers || !body.offline) return body;
  // Jira GRW-801 (FR-4) — and each line's GST as the till worked it out, with the rules' version.
  const named = lines.map((l) => ({
    name: l.name?.trim().slice(0, 300) || 'Item', ...(l.size?.trim() ? { size: l.size.trim().slice(0, 200) } : {}), ...(l.offers ? { offers: l.offers } : {}),
    ...(l.gst ? { rateBp: l.gst.rateBp, taxableMinor: l.gst.taxableMinor, taxMinor: l.gst.taxMinor } : {}),
  }));
  // Jira GRW-805 — a salon's bill says its services too, as the copy had them.
  const sold = Array.isArray(services) && services.length > 0 ? services.map((x) => ({ name: x.name?.trim().slice(0, 300) || 'Service', listMinor: x.listMinor, minutes: x.minutes })) : null;
  return {
    ...body,
    offline: {
      ...body.offline,
      bill: { totalMinor, offMinor: offers.offMinor, taxMinor: gst.onTop ? gst.taxMinor : 0, taxOnTop: gst.onTop, lines: named, ...(rulesVersion ? { rulesVersion } : {}), ...(gstShown ? { gstShown: true } : {}), ...(sold ? { services: sold } : {}) },
    },
  };
}

/** How many the server failed on: they are tried again. */
async function sendAllowed() {
  const db = await openTill();
  if (!db) return 0;
  const tabs = new BroadcastChannel('growza-till');
  try {
    if (!db.objectStoreNames.contains('sender')) return 0;
    const said = (id) => inStore(db, ['sender'], 'readonly', (s) => s('sender').get(id));
    const who = await said('background');
    if (!who) return 0;
    const hold = (await said('hold'))?.until ?? 0;
    if (hold > Date.now() && hold <= Date.now() + 3_600_000) return 1;
    const rows = await inStore(db, ['bills'], 'readonly', (s) => s('bills').getAll());
    const mine = rows
      .filter((b) => b.state === 'waiting' && b.tenantId === who.tenantId && who.bills.includes(`${b.id} ${b.write}`) && !(b.nextAt > Date.now()))
      .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    let left = 0;
    let sent = 0;
    for (const bill of mine) {
      if (await inView()) return 1;
      let kept = null;
      try {
        kept = JSON.parse(bill.json);
      } catch {
        // The page sets it aside.
      }
      if (kept?.v !== 1) continue;
      // Jira GRW-803 — its customer is closed after a sign-out: the page opens it for a login of this business, then it is sent.
      if (kept.sealed) continue;
      // Before each: they may have signed out (the page takes the record away, internet or not), or somebody else in.
      const still = await said('background');
      if (still?.userId !== who.userId || still.tenantId !== who.tenantId) return 0;
      const member = await sameSignIn(db, who, async () => Boolean(await said('background')));
      if (!member) return 0;
      if (member.locationId && member.locationId !== bill.branch) {
        // Moved to another branch since: the page says so.
        await pause();
        continue;
      }
      let answer;
      try {
        // Jira GRW-806 — a booking's payment goes to its checkout, as the page sends it (`offline-sender.ts`).
        const booking = typeof kept.body?.bookingId === 'string' ? kept.body.bookingId : null;
        const to = booking ? `/api/v1/appointments/${encodeURIComponent(booking)}/checkout` : '/api/v1/counter-sales';
        answer = await ours(to, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toSend(kept)) });
      } catch (e) {
        if (e?.name !== 'AbortError') throw e;
        left += 1; // no answer to this one in time: the others go on
        continue;
      }
      const { status, body } = answer;
      if ([401, 408, 429, 502, 503, 504].includes(status)) await notNow(db, answer);
      // No code of ours: a proxy or a web filter answered for the server.
      if (status >= 400 && status < 500 && typeof body?.error !== 'string') throw later();
      if (status >= 500) left += 1;
      if (status >= 200 && status < 300) {
        // A sign-in page of the network answers 200 too: that is not a sale.
        if (typeof body?.appointmentId !== 'string') throw later();
        const now = body.savedAs ?? body.offlineToken ?? (body.tokenNo ? `#${String(body.tokenNo).padStart(2, '0')}` : bill.token);
        await inStore(db, ['bills', 'gone', 'notices'], 'readwrite', (s) => {
          s('bills').delete(bill.id);
          s('gone').put({ id: bill.id, at: Date.now() });
          if (now !== bill.token) s('notices').put({ id: bill.id, tenantId: bill.tenantId, branch: bill.branch, was: bill.token, now, saleId: body.appointmentId, ...(body.savedAs ? { saved: true } : {}) });
        });
        tabs.postMessage({ id: bill.id, answer: body });
        sent += 1;
      }
      await pause();
    }
    if (sent > 0) tabs.postMessage('all_sent');
    return left;
  } finally {
    tabs.close();
    db.close();
  }
}
