import { api, ApiError, type TillKeyAnswer, type TillPinCheck } from './api';
import { deviceProof, oldestWaiting, rewriteBills, tenantsOfBills } from './offline-bills';
import type { KeptBill } from './offline-bill-check';
import { pickHolds } from './at-till';
import { releaseHeldRooms } from './room-held';

/*
 * COPY, in part — `signedText`, `contentHash`, `customerHash`, `CUSTOMER_REMOVED`, `pinMatches` and `wrapKeyOf` are the API's
 * `signedText` / `contentHash` / `customerHash` / `CUSTOMER_REMOVED` (growza src/modules/booking/offline-seller.ts), `tillPinCheck` /
 * `tillWrapKey` (src/modules/identity/till-person.ts) at commit 5f3377cf.
 * `till-people.test.ts` runs the API's fixed cases (test/unit/till-person-fixed-cases.test.ts): if they part, it fails.
 */
/**
 * Jira GRW-803 — the people of a till, on this device: who may take it over with no internet, with what they sign their bills, and this
 * device's key that closes the customer data of bills left waiting after a sign-out.
 *
 * In IndexedDB, never in `localStorage`. A person's signing key is made here and its private half never leaves this browser as plain bytes:
 * it is kept closed with a key made from their PIN (review S1 c) and opened, unexportable, only after their PIN is typed here. The one signed
 * in online has theirs open for their session only. The seal key comes from the server and is gone at sign-out. A PIN is never kept: only
 * the server's check of it, bound to this person and this device.
 */

const DB = 'growza-till-people';
/** 2 — owner decision D3 (2027-01-01): today's customers by name only. A list kept before it loses its phone numbers as it opens. */
const VERSION = 2;
/** FR-6 — who signed in online here in the last 7 days may take the till over. */
export const PERSON_DAYS = 7;
const DAY_MS = 86_400_000;
/** FR-7 — this many wrong PINs, and that person is locked on this device until the internet is back. */
export const PIN_TRIES = 5;
/** FR-8 — today's customers of this till, offered with no internet: no more. */
export const TODAY_MAX = 20;

export interface TillPerson {
  /** `${tenantId}:${userId}` */
  id: string;
  tenantId: string;
  userId: string;
  name: string | null;
  /** The private half, closed with the key made from their PIN (AES-GCM): opened only after it is typed here. Null with no PIN. */
  wrapped: { iv: string; data: string } | null;
  /** The private half, open: of the one signed in online here, until they sign out. Sign only, never exportable. */
  session?: CryptoKey;
  publicKey: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  pin: TillPinCheck | null;
  /** When they last signed in here with the internet on (epoch ms). */
  onlineAt: number;
  wrong: number;
  locked: boolean;
}
/** What a screen may know of a person: never a key. */
export type PersonShown = Pick<TillPerson, 'userId' | 'name' | 'locked'> & { pinSet: boolean };
/** Owner decision D3 — a customer of today at this till: who they are and their name. Never a phone number, not even a part of one. */
export interface TodayCustomer {
  id?: string;
  name: string;
}
/** Only the id and the name of what was kept: a row from before D3 held a phone number too. */
const nameOnly = (c: { id?: unknown; name?: unknown }): TodayCustomer | null => {
  const name = typeof c.name === 'string' ? c.name.trim() : '';
  if (!name) return null;
  return typeof c.id === 'string' && c.id ? { id: c.id, name } : { name };
};

type Store = 'people' | 'seal' | 'active' | 'today';
let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const ask = indexedDB.open(DB, VERSION);
    // D3 — a list of today's customers kept before version 2 held phone numbers: they go before anything reads it.
    let scrub = false;
    ask.onupgradeneeded = (event) => {
      const db = ask.result;
      for (const store of ['people', 'today'] as const) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      for (const store of ['seal', 'active'] as const) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'tenantId' });
      scrub = event.oldVersion >= 1 && event.oldVersion < 2;
    };
    ask.onerror = () => reject(ask.error);
    ask.onsuccess = () => {
      const db = ask.result;
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      if (!scrub) return resolve(db);
      // Each of today's customers keeps their id and name only; a store that cannot be rewritten is emptied (they are of one day).
      const tx = db.transaction(['today'], 'readwrite');
      const store = tx.objectStore('today');
      const all = store.getAll();
      all.onsuccess = () => {
        for (const row of all.result as Array<{ id: string; day: string; customers?: Array<{ id?: unknown; name?: unknown }> }>) {
          store.put({ id: row.id, day: row.day, customers: (row.customers ?? []).map(nameOnly).filter((c): c is TodayCustomer => c !== null) });
        }
      };
      tx.oncomplete = () => resolve(db);
      tx.onabort = () => {
        const wipe = db.transaction(['today'], 'readwrite');
        wipe.objectStore('today').clear();
        wipe.oncomplete = () => resolve(db);
        wipe.onabort = () => reject(wipe.error ?? new Error('Not cleared'));
      };
    };
  }).catch((e: unknown) => {
    opening = null;
    throw e;
  });
  return opening;
}
const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
/** A store that does not answer is given up on: a sign-out or a bill never waits on this one. */
const LIMIT_MS = 3_000;
async function run<T>(store: Store, mode: IDBTransactionMode, work: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      opening = null;
      reject(new Error('The store did not answer'));
    }, LIMIT_MS);
  });
  const work_ = (async () => {
    const tx = (await open()).transaction([store], mode);
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Not stored'));
    });
    const [out] = await Promise.all([work(tx.objectStore(store)), finished]);
    return out;
  })();
  return Promise.race([work_, late]).finally(() => clearTimeout(timer));
}
const getOne = <T>(store: Store, key: string) => run(store, 'readonly', (s) => done<T | undefined>(s.get(key)));
const putOne = (store: Store, value: unknown) => run(store, 'readwrite', (s) => done(s.put(value)));
const dropOne = (store: Store, key: string) => run(store, 'readwrite', (s) => done(s.delete(key)));
const allOf = <T>(store: Store) => run(store, 'readonly', (s) => done<T[]>(s.getAll()));

const b64 = (bytes: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))));
const unb64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const idOf = (tenantId: string, userId: string) => `${tenantId}:${userId}`;

/* ---------------------------------------------------------------- the signing key, closed with the PIN */

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
/*
 * AES-GCM, not AES-KW: AES-KW wraps only a multiple of 8 bytes, and a P-256 private key as PKCS #8 is 138 (Chrome refuses it). The key that
 * wraps is the same either way: 32 bytes made from the PIN's slow hash (`tillWrapKey` in the API).
 */
async function wrapWith(wrapKey: string, key: CryptoKey): Promise<{ iv: string; data: string }> {
  const kek = await crypto.subtle.importKey('raw', unb64(wrapKey), { name: 'AES-GCM' }, false, ['wrapKey']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), data: b64(await crypto.subtle.wrapKey('pkcs8', key, kek, { name: 'AES-GCM', iv })) };
}
/** Opened, and never exportable. Throws for the key of another PIN. */
async function unwrapWith(wrapKey: string, wrapped: { iv: string; data: string }): Promise<CryptoKey> {
  const kek = await crypto.subtle.importKey('raw', unb64(wrapKey), { name: 'AES-GCM' }, false, ['unwrapKey']);
  return crypto.subtle.unwrapKey('pkcs8', unb64(wrapped.data), kek, { name: 'AES-GCM', iv: unb64(wrapped.iv) }, ECDSA, false, ['sign']);
}
/** A person with no PIN: their key cannot be closed, so it is kept for their session only. Copied once, unexportable. */
async function sessionCopy(key: CryptoKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', await crypto.subtle.exportKey('pkcs8', key), ECDSA, false, ['sign']);
}

/* ---------------------------------------------------------------- set up while online */

/**
 * The person signed in now, on this device, with the internet on. The key they had here is kept when the PIN they have now opens it; else
 * one is made, its public half given to the server, and its private half closed with the key from their PIN. Theirs stays open for this
 * session; nobody else's does. The server answers with their PIN check here and this device's seal keys; then the customers of bills this
 * business left here are opened again, of this login's branch only (S8). `fresh`: a new key (their PIN changed just now).
 * Never throws: a till that cannot set up still bills, as before, under the one signed in.
 *
 * Review round 3 (#1) — a key the server ended (a changed PIN, a lost till, a removal) is refused (`key_revoked`): a new one is made.
 * (#6) — the key kept is the one that signed the bills still waiting: with a PIN, the one their PIN opens; with none, the one open for this
 * session. A new key is made only when neither is here. And the server is told of the oldest waiting bill, so it prunes no key it needs.
 */
export async function enrolHere(who: { tenantId: string; userId: string; name: string | null; heldTo?: string | null }, deviceKey: string, fresh = false): Promise<boolean> {
  try {
    const id = idOf(who.tenantId, who.userId);
    const had = await getOne<TillPerson>('people', id);
    let answer: TillKeyAnswer | null = null;
    let session: CryptoKey | null = null;
    let publicKey = had?.publicKey;
    let wrapped = had?.wrapped ?? null;
    const since = await waitingSince(who.tenantId);
    if (!fresh && had?.publicKey && (had.wrapped || had.session)) {
      answer = await api.tillKey(deviceKey, had.publicKey, since, deviceProof()).catch((e: unknown) => (e instanceof ApiError && e.code === 'key_revoked' ? null : Promise.reject(e)));
      if (answer && had.wrapped) session = answer.wrapKey ? await unwrapWith(answer.wrapKey, had.wrapped).catch(() => null) : null;
      // No PIN, then or now: the key open for this session is still theirs.
      else if (answer && !answer.wrapKey && had.session) session = had.session;
    }
    if (!answer || !session) {
      const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
      const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      publicKey = { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! };
      answer = await api.tillKey(deviceKey, publicKey, since, deviceProof());
      wrapped = answer.wrapKey ? await wrapWith(answer.wrapKey, pair.privateKey) : null;
      session = wrapped && answer.wrapKey ? await unwrapWith(answer.wrapKey, wrapped) : await sessionCopy(pair.privateKey);
    }
    // Round 2 (R4 b, C7) — none for this person here: what the till kept is closed with the key it has, or, with none, its names go at sign-out.
    if (answer.seal) {
      const seal = await crypto.subtle.importKey('raw', unb64(answer.seal.key), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      await putOne('seal', { tenantId: who.tenantId, id: answer.seal.id, key: seal });
    }
    // One open signing key on a device: the one signed in now.
    for (const p of await allOf<TillPerson>('people').catch(() => [])) if (p.id !== id && p.session) await putOne('people', { ...p, session: undefined });
    // The internet is back for this person (FR-7): they may try their PIN again. Nobody else is unlocked by it (S3).
    await putOne('people', {
      id, tenantId: who.tenantId, userId: who.userId, name: answer.name ?? who.name, wrapped, session, publicKey: publicKey!, pin: answer.pin, onlineAt: Date.now(), wrong: 0, locked: false,
    } satisfies TillPerson);
    await openSealed(who.tenantId, answer.openWith, who.heldTo ?? null);
    return true;
  } catch {
    return false;
  }
}

/** #6 — when the oldest bill of this business still waiting on this device was taken; null with none, or a store that does not answer in time. */
const waitingSince = (tenantId: string): Promise<string | null> =>
  Promise.race([oldestWaiting(tenantId).catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), LIMIT_MS))]);

/** The PIN set just now, online: this device can check it from now on. */
export async function keepPinCheck(tenantId: string, userId: string, pin: TillPinCheck): Promise<void> {
  const had = await getOne<TillPerson>('people', idOf(tenantId, userId)).catch(() => undefined);
  if (had) await putOne('people', { ...had, pin, wrong: 0, locked: false }).catch(() => undefined);
}

/* ---------------------------------------------------------------- who is at the till */

/** FR-6 — the people of this business who signed in online here in the last 7 days. */
export async function peopleHere(tenantId: string, now = Date.now()): Promise<PersonShown[]> {
  const people = await allOf<TillPerson>('people').catch(() => []);
  return people
    .filter((p) => p.tenantId === tenantId && now - p.onlineAt <= PERSON_DAYS * DAY_MS)
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    .map((p) => ({ userId: p.userId, name: p.name, locked: p.locked, pinSet: p.pin !== null }));
}

/** Who takes the money at this till now: the one picked with a PIN, else null (the one signed in). */
/** `at`: when they were picked (round 3, #5: an answer of the server after it gives the till back). */
export async function activePerson(tenantId: string): Promise<{ userId: string; name: string | null; at: number } | null> {
  const row = await getOne<{ tenantId: string; userId: string; at?: number }>('active', tenantId).catch(() => undefined);
  if (!row) return null;
  // Round 4 (L1) — a pick past its time (8 hours, or its day's end) is deleted when read, with the key it opened.
  if (!pickHolds(row.at)) {
    await clearActive(tenantId);
    return null;
  }
  const p = await getOne<TillPerson>('people', idOf(tenantId, row.userId)).catch(() => undefined);
  return p ? { userId: p.userId, name: p.name, at: row.at ?? 0 } : null;
}
/** The till back to the one signed in. A person is picked only by `checkPin`: their key opens with their PIN. */
export async function clearActive(tenantId: string): Promise<void> {
  const had = await getOne('active', tenantId).catch(() => undefined);
  if (!had) return;
  await dropOne('active', tenantId).catch(() => undefined);
  for (const l of listeners) l();
}
const listeners = new Set<() => void>();
export const onActive = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export type PinAnswer = 'ok' | 'wrong' | 'locked' | 'unknown' | 'no_pin';
/**
 * FR-6, FR-7 — the PIN typed for this person, checked here with no internet: the slow hash of it (PBKDF2-SHA256, as the server made it), bound
 * to this person and this device, against what the server gave. Five wrong and they are locked here until the internet is back. Right: they
 * take the till, with their signing key opened by the same PIN (S1 c).
 */
export async function checkPin(tenantId: string, userId: string, pin: string, deviceKey: string): Promise<PinAnswer> {
  const p = await getOne<TillPerson>('people', idOf(tenantId, userId)).catch(() => undefined);
  if (!p) return 'unknown';
  if (p.locked) return 'locked';
  if (!p.pin) return 'no_pin';
  const at = { tenantId, userId, deviceKey };
  const hash = /^\d{4}$/.test(pin) ? await pinHash(p.pin, pin) : null;
  if (hash && (await macOf(hash, PIN_LABEL, at)) === p.pin.check) {
    await putOne('people', { ...p, wrong: 0 });
    const key = p.wrapped ? await unwrapWith(await macOf(hash, WRAP_LABEL, at), p.wrapped).catch(() => null) : null;
    await putOne('active', { tenantId, userId, at: Date.now(), ...(key ? { key } : {}) });
    for (const l of listeners) l();
    return 'ok';
  }
  const wrong = p.wrong + 1;
  await putOne('people', { ...p, wrong, locked: wrong >= PIN_TRIES });
  return wrong >= PIN_TRIES ? 'locked' : 'wrong';
}

const PIN_LABEL = 'growza.till-pin.v1';
const WRAP_LABEL = 'growza.till-wrap.v1';
async function pinHash(pin: TillPinCheck, typed: string): Promise<ArrayBuffer> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(typed), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(pin.salt), iterations: pin.iterations }, material, 256);
}
/** HMAC-SHA256, keyed by the PIN's slow hash, of this person on this device (`till-person.ts` in the API). */
async function macOf(hash: ArrayBuffer, label: string, at: { tenantId: string; userId: string; deviceKey: string }): Promise<string> {
  const mac = await crypto.subtle.importKey('raw', hash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode([label, at.tenantId, at.userId, at.deviceKey.toLowerCase()].join('\n'))));
}
/** The server's check of a PIN (`tillPinCheck` in the API). */
export async function pinMatches(pin: TillPinCheck, at: { tenantId: string; userId: string; deviceKey: string }, typed: string): Promise<boolean> {
  return (await macOf(await pinHash(pin, typed), PIN_LABEL, at)) === pin.check;
}
/** The key a PIN opens a signing key with on this device (`tillWrapKey` in the API). */
export async function wrapKeyOf(pin: TillPinCheck, at: { tenantId: string; userId: string; deviceKey: string }, typed: string): Promise<string> {
  return macOf(await pinHash(pin, typed), WRAP_LABEL, at);
}

/* ---------------------------------------------------------------- the bill's seller */

/** Review S9 — what the signature covers beside the total: how it was paid, what was sold and to whom (`SignedContent` in the API). */
export interface SignedContent {
  customerId?: string | null;
  /** Round 2 (R5) — a walk-in's name and phone, as `customerHash`. */
  customer?: string | null;
  paymentMode?: string | null;
  payments?: ReadonlyArray<{ mode: string; amountMinor: number }> | null;
  products?: ReadonlyArray<{ productId: string; variantId?: string | null; qty: number; paidMinor: number }> | null;
  /** Jira GRW-805 — a salon's bill: its services in order and who did them. Left out with none, so a shop's text is as before. */
  services?: ReadonlyArray<{ serviceId: string; paidAmountMinor: number; offerId?: string | null }> | null;
  schedulableId?: string | null;
}
/** SHA-256, hex, of the content written field by field in this order; ids in lower case. */
export async function contentHash(c: SignedContent): Promise<string> {
  const canonical = JSON.stringify({
    customerId: c.customerId ? c.customerId.toLowerCase() : null,
    customer: c.customer ?? null,
    paymentMode: c.paymentMode ?? null,
    payments: (c.payments ?? []).map((p) => ({ mode: p.mode, amountMinor: p.amountMinor })),
    products: (c.products ?? []).map((p) => ({ productId: p.productId.toLowerCase(), variantId: p.variantId ? p.variantId.toLowerCase() : null, qty: p.qty, paidMinor: p.paidMinor })),
    ...(c.services?.length
      ? {
          services: c.services.map((x) => ({ serviceId: x.serviceId.toLowerCase(), paidAmountMinor: x.paidAmountMinor, offerId: x.offerId ? x.offerId.toLowerCase() : null })),
          schedulableId: c.schedulableId ? c.schedulableId.toLowerCase() : null,
        }
      : {}),
  });
  return sha256Hex(canonical);
}
const sha256Hex = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/**
 * Round 2 (R5) — the walk-in's name and phone as the body sends them (trimmed; empty is none), with the bill's key: SHA-256 hex, or null with
 * neither. Signed inside the content, and never kept apart from them: a phone number's hash is soon guessed (round 3, M2).
 */
/** Round 3 (M2) — the API's `CUSTOMER_REMOVED`: the customer, in the second signature of a walk-in's bill, for once they are let go of. */
export const CUSTOMER_REMOVED = 'removed';
export async function customerHash(key: string, name: unknown, phone: unknown): Promise<string | null> {
  const n = typeof name === 'string' && name.trim() ? name.trim() : null;
  const p = typeof phone === 'string' && phone.trim() ? phone.trim() : null;
  if (!n && !p) return null;
  return sha256Hex(JSON.stringify({ key: key.toLowerCase(), name: n, phone: p }));
}

export interface SignedBill {
  tenantId: string;
  branch: string;
  deviceKey: string;
  key: string;
  takenAt: string;
  soldBy: string;
  totalMinor: number;
  content: SignedContent;
}
/** What the till signs: one line each, in this order. The API's `signedText` (`offline-seller.ts`) reads the same. v2: the content's hash last. */
export const signedText = async (at: SignedBill): Promise<string> =>
  ['growza.bill.v2', at.tenantId, at.branch, at.deviceKey.toLowerCase(), at.key.toLowerCase(), new Date(at.takenAt).toISOString(), at.soldBy.toLowerCase(), String(at.totalMinor), await contentHash(at.content)].join('\n');

/**
 * FR-1, FR-3 — the bill's seller and their signature with their key on this device: of the one picked with their PIN, or of the one signed
 * in. No signature when no key of theirs is open here.
 */
/** The key `soldBy` signs with here: of the one picked with their PIN (while the pick holds), or of the one signed in. */
async function signingKeyOf(tenantId: string, soldBy: string): Promise<CryptoKey | undefined> {
  const picked = await getOne<{ userId: string; key?: CryptoKey; at?: number }>('active', tenantId);
  const p = await getOne<TillPerson>('people', idOf(tenantId, soldBy));
  // Round 4 (Medium) — a pick past its time signs nothing: the PIN is typed again (`pickHolds`). L1: and its row, with its open key, goes now.
  const holds = picked ? pickHolds(picked.at) : false;
  if (picked && !holds) await clearActive(tenantId);
  return picked?.userId === soldBy && picked.key && holds ? picked.key : p?.session;
}

/** Jira GRW-807 (security re-probe N1) — a table change's own text (`tableChangeText`), signed as a bill is. Null: no key of theirs here. */
export async function signTextFor(tenantId: string, soldBy: string, text: string): Promise<string | null> {
  try {
    const key = await signingKeyOf(tenantId, soldBy);
    return key ? b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(text))) : null;
  } catch {
    return null;
  }
}

export async function signFor(at: SignedBill): Promise<{ soldBy: string; signature?: string; bareSignature?: string }> {
  try {
    const key = await signingKeyOf(at.tenantId, at.soldBy);
    if (!key) return { soldBy: at.soldBy };
    const signOf = async (bill: SignedBill) => b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(await signedText(bill))));
    const signature = await signOf(at);
    // Round 3 (M2) — a walk-in's bill is signed a second time with the customer removed, for once their name and phone are let go of.
    if (!at.content.customer) return { soldBy: at.soldBy, signature };
    return { soldBy: at.soldBy, signature, bareSignature: await signOf({ ...at, content: { ...at.content, customer: CUSTOMER_REMOVED } }) };
  } catch {
    return { soldBy: at.soldBy };
  }
}

/* ---------------------------------------------------------------- today's customers of this till */

/**
 * FR-8 — a customer of a bill of this till today, newest first, at most 20. Gone at sign-out. Owner decision D3 — by name only: whatever
 * else is handed in (a phone number) is not kept, and somebody with no name is not kept at all.
 */
export async function rememberCustomer(tenantId: string, branch: string, day: string, given: { id?: string | null; name?: string | null; phone?: unknown }): Promise<void> {
  const c = nameOnly({ id: given.id ?? undefined, name: given.name });
  if (!c) return;
  const id = `${tenantId}:${branch}`;
  const had = await getOne<{ id: string; day: string; customers: TodayCustomer[] }>('today', id).catch(() => undefined);
  const before = had?.day === day ? had.customers.map(nameOnly).filter((x): x is TodayCustomer => x !== null) : [];
  const same = (x: TodayCustomer) => (c.id ? x.id === c.id : !x.id && x.name.toLowerCase() === c.name.toLowerCase());
  await putOne('today', { id, day, customers: [c, ...before.filter((x) => !same(x))].slice(0, TODAY_MAX) }).catch(() => undefined);
}
export async function todayCustomers(tenantId: string, branch: string, day: string): Promise<TodayCustomer[]> {
  const had = await getOne<{ day: string; customers: Array<{ id?: unknown; name?: unknown }> }>('today', `${tenantId}:${branch}`).catch(() => undefined);
  return had?.day === day ? had.customers.map(nameOnly).filter((c): c is TodayCustomer => c !== null) : [];
}

/* ---------------------------------------------------------------- sign-out */

interface Pii {
  customer: KeptBill['customer'];
  customerName?: unknown;
  customerPhone?: unknown;
  /** Round 3 (M2) — the signature that names the customer, closed with them: back on the bill when they are. */
  signature?: string;
}
/**
 * Round 3 (M2) — the bill as it goes without its customer: no name, no phone and nothing made from them. Its signature is the sale's second
 * one (customer removed), said so (`customerRemoved`), and it still proves who took the money. A bill signed before that second signature
 * existed keeps the one it has, which then proves nothing: the money is never refused for it.
 */
const piiOf = (kept: KeptBill) => {
  const { customerName, customerPhone, ...rest } = kept.body as KeptBill['body'] & { customerName?: unknown; customerPhone?: unknown };
  const none = !kept.customer?.name && !kept.customer?.phone && customerName === undefined && customerPhone === undefined;
  const { bareSignature, signature, ...offline } = (rest.offline ?? {}) as KeptBill['body']['offline'] & { bareSignature?: string };
  const swap = Boolean(rest.offline && bareSignature && (customerName !== undefined || customerPhone !== undefined));
  const body = (rest.offline ? { ...rest, offline: swap ? { ...offline, signature: bareSignature, customerRemoved: true } : { ...offline, ...(signature ? { signature } : {}) } } : rest) as KeptBill['body'];
  return {
    none,
    body,
    pii: { customer: kept.customer, ...(customerName !== undefined ? { customerName } : {}), ...(customerPhone !== undefined ? { customerPhone } : {}), ...(swap && signature ? { signature } : {}) } as Pii,
  };
};

/** The customer of one bill, closed with the seal key: what is left says nothing of who they are. Null: nothing to close. */
export async function sealOne(kept: KeptBill, key: CryptoKey, keyId?: string): Promise<KeptBill | null> {
  const { none, body, pii } = piiOf(kept);
  if (kept.sealed || none) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(pii)));
  return { ...kept, customer: kept.customer?.id ? { id: kept.customer.id } : {}, body, sealed: { iv: b64(iv), data: b64(data), ...(keyId ? { keyId } : {}) } };
}
/** S6 — no seal key here: the customer's name and number go, the bill and its money stay (a customer on file keeps their id). */
export async function stripOne(kept: KeptBill): Promise<KeptBill | null> {
  const { none, body } = piiOf(kept);
  if (kept.sealed || none) return null;
  return { ...kept, customer: kept.customer?.id ? { id: kept.customer.id } : {}, body };
}
/**
 * Round 2 (C1) — a sealed bill no key of this business opens any more (its key retired more than 30 days ago, or lost with the server's):
 * it goes as `stripOne` sends a bill, with no name or phone and its money as taken. Kept closed, its sale would never reach the server.
 */
const unsealed = (kept: KeptBill): KeptBill => {
  const { sealed: _sealed, ...rest } = kept;
  return { ...rest, customer: kept.customer?.id ? { id: kept.customer.id } : {} };
};
export async function openOne(kept: KeptBill, key: CryptoKey): Promise<KeptBill | null> {
  if (!kept.sealed) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(kept.sealed.iv) }, key, unb64(kept.sealed.data));
    const pii = JSON.parse(new TextDecoder().decode(plain)) as Pii;
    const { sealed: _sealed, ...rest } = kept;
    // M2 — with the customer back, the signature that names them; the second one is kept for a next sign-out.
    const { customerRemoved: _removed, ...offline } = (rest.body.offline ?? {}) as KeptBill['body']['offline'] & { customerRemoved?: true };
    const signed = pii.signature && rest.body.offline ? { offline: { ...offline, bareSignature: rest.body.offline.signature, signature: pii.signature } } : {};
    const body = { ...rest.body, ...signed, ...(pii.customerName !== undefined ? { customerName: pii.customerName } : {}), ...(pii.customerPhone !== undefined ? { customerPhone: pii.customerPhone } : {}) };
    return { ...rest, customer: pii.customer, body };
  } catch {
    return null; // another business's key, or a record changed by hand: it stays closed
  }
}

/**
 * Opened again by a login of the same business, with the key that closed each (this device's, or one a removal retired lately): they are
 * sent with their customer, as they were taken. S8 — a login held to one branch opens that branch's bills only.
 *
 * Round 2 (C1) — the server gives every key that may still open them. One that none of them opens never will: it is sent without its
 * customer (`unsealed`), so its sale is never lost. Chosen over keeping retired keys for as long as sealed bills use them: the server
 * cannot know what a phone still holds, and a phone away for months would keep a key alive for ever.
 */
async function openSealed(tenantId: string, keys: TillKeyAnswer['openWith'], heldTo: string | null): Promise<void> {
  const opened = new Map<string, CryptoKey>();
  for (const k of keys) opened.set(k.id, await crypto.subtle.importKey('raw', unb64(k.key), { name: 'AES-GCM' }, false, ['decrypt']));
  await rewriteBills(tenantId, async (kept) => {
    if (!kept.sealed || (heldTo && kept.branch !== heldTo)) return null;
    const named = kept.sealed.keyId ? opened.get(kept.sealed.keyId) : undefined;
    for (const key of named ? [named] : [...opened.values()]) {
      const open = await openOne(kept, key);
      if (open) return open;
    }
    return unsealed(kept);
  });
}

/**
 * FR-5 — somebody signs out, or the session ended by itself (review S6: a 401 that goes to the sign-in page, a start with no session): the
 * bills of each business kept here stay, with each customer's name and number closed by this device's seal key. The key goes only once they
 * are closed; with no key here, the name and number go and the bill stays. So do the list of today's customers, who is at the till and the
 * open signing key. The people stay: with no sign-in nobody can bill here, and their keys open only with their PIN. Never throws.
 */
export async function forgetOnSignOut(): Promise<void> {
  enrolled = null;
  failed = null;
  const seals = await allOf<{ tenantId: string; id?: string; key: CryptoKey }>('seal').catch(() => []);
  const tenants = new Set<string | null>([...(await tenantsOfBills().catch(() => [])), ...seals.map((s) => s.tenantId)]);
  for (const tenantId of tenants) {
    const seal = seals.find((s) => s.tenantId === tenantId);
    try {
      await rewriteBills(tenantId, (kept) => (seal ? sealOne(kept, seal.key, seal.id) : stripOne(kept)));
      if (seal) await dropOne('seal', seal.tenantId);
    } catch {
      // The store did not answer: the key stays for the next try (the sign-in page tries again), and nothing is lost.
    }
  }
  for (const store of ['active', 'today'] as const) await run(store, 'readwrite', (s) => done(s.clear())).catch(() => undefined);
  for (const p of await allOf<TillPerson>('people').catch(() => [])) if (p.session) await putOne('people', { ...p, session: undefined }).catch(() => undefined);
  for (const l of listeners) l();
}

/** Once a page load: this person's key is given while online (`enrolHere`), from the till or from any page of a browser that is a till. */
let enrolled: string | null = null;
/** The last that could not be given (S10 a: the till had no letter yet), tried again when it has one (`enrolAgain`). */
let failed: { who: Parameters<typeof enrolHere>[0]; device: string } | null = null;
/** The one being given now, if any. */
let giving: Promise<void> | null = null;
/** The last person and till given (or tried), for a key given again with the till's secret (C1). */
let lastGiven: { who: Parameters<typeof enrolHere>[0]; device: string } | null = null;
export async function enrolOnce(who: Parameters<typeof enrolHere>[0], device: string): Promise<void> {
  const id = `${idOf(who.tenantId, who.userId)}:${device}`;
  lastGiven = { who, device };
  if (enrolled === id) return;
  enrolled = id;
  failed = null;
  const run = (async () => {
    if (!(await enrolHere(who, device))) {
      enrolled = null;
      failed = { who, device };
    } else releaseHeldRooms(); // D1 — this person's key is on the server now: changes held for them are tried again at once.
  })();
  giving = run;
  await run;
  if (giving === run) giving = null;
  for (const l of listeners) l();
}
/**
 * The server gives a key only for a till it knows: once this till has its letter, the one that failed goes again.
 * Spec 76 flake (round 4) — a till opened for the first time asks for its letter and gives the key at once: the key could reach the server
 * first (409 `not_a_till`) while the letter's answer came back before it failed, and nothing went again until the next page load. The one
 * still being given is waited for first.
 */
export async function enrolAgain(opts: { proofNew?: boolean } = {}): Promise<void> {
  if (giving) await giving;
  /*
   * Re-review 2 (C1) — the till was given its secret just now (GRW-807 N4): the key given before it (a first load after the deploy, the
   * key's answer first) went without it, and would make this person none of this till's until a later sign-in. It goes again, with it.
   */
  if (opts.proofNew && !failed && lastGiven) {
    enrolled = null;
    failed = lastGiven;
  }
  if (failed) await enrolOnce(failed.who, failed.device);
}
/**
 * Round 2 (R4 a) — the internet is back: the next `enrolOnce` asks the server again, so a seal key a removal retired while this till was
 * away is replaced before the next sign-out closes anything with it, and a PIN changed elsewhere reaches this till.
 */
export function enrolOnBack(): void {
  enrolled = null;
}
