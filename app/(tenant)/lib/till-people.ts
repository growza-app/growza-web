import { api, type TillPinCheck } from './api';
import { rewriteBills } from './offline-bills';
import type { KeptBill } from './offline-bill-check';

/*
 * COPY, in part — `signedText` and `pinMatches` are the API's `signedText` (growza src/modules/booking/offline-seller.ts) and `tillPinCheck`
 * (src/modules/identity/till-person.ts) at commit cbdad8f0. `till-people.test.ts` runs the API's fixed cases (test/unit/till-person-fixed-cases.test.ts):
 * if they part, it fails.
 */
/**
 * Jira GRW-803 — the people of a till, on this device: who may take it over with no internet, with what they sign their bills, and the
 * business's key that closes the customer data of bills left waiting after a sign-out.
 *
 * In IndexedDB, never in `localStorage`, and every key is a Web Crypto key that cannot be exported (FR-3, Performance & Safety): a person's
 * signing key is made here and its private half never leaves this browser; the seal key comes from the server and is gone at sign-out. A PIN
 * is never kept: only the server's check of it, bound to this person and this device (a copy on another phone checks nothing).
 */

const DB = 'growza-till-people';
const VERSION = 1;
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
  /** The private half: sign only, never exportable. */
  key: CryptoKey;
  publicKey: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  pin: TillPinCheck | null;
  /** When they last signed in here with the internet on (epoch ms). */
  onlineAt: number;
  wrong: number;
  locked: boolean;
}
/** What a screen may know of a person: never the key. */
export type PersonShown = Pick<TillPerson, 'userId' | 'name' | 'locked'> & { pinSet: boolean };
export interface TodayCustomer {
  id?: string;
  name: string | null;
  phone: string | null;
}

type Store = 'people' | 'seal' | 'active' | 'today';
let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const ask = indexedDB.open(DB, VERSION);
    ask.onupgradeneeded = () => {
      const db = ask.result;
      for (const store of ['people', 'today'] as const) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      for (const store of ['seal', 'active'] as const) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'tenantId' });
    };
    ask.onerror = () => reject(ask.error);
    ask.onsuccess = () => {
      const db = ask.result;
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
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

/* ---------------------------------------------------------------- set up while online */

/**
 * The person signed in now, on this device, with the internet on: their key is made once and its public half given to the server, which
 * answers with their PIN check here and the business's seal key. Then the customers of bills this business left here are opened again.
 * Never throws: a till that cannot set up still bills, as before, under the one signed in.
 */
export async function enrolHere(who: { tenantId: string; userId: string; name: string | null }, deviceKey: string): Promise<boolean> {
  try {
    const had = await getOne<TillPerson>('people', idOf(who.tenantId, who.userId));
    let key = had?.key;
    let publicKey = had?.publicKey;
    if (!key || !publicKey) {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      key = pair.privateKey;
      publicKey = { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! };
    }
    const answer = await api.tillKey(deviceKey, publicKey);
    const seal = await crypto.subtle.importKey('raw', unb64(answer.sealKey), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    await putOne('seal', { tenantId: who.tenantId, key: seal });
    // The internet is back: nobody is locked any more (FR-7).
    await unlockAll(who.tenantId);
    await putOne('people', { id: idOf(who.tenantId, who.userId), tenantId: who.tenantId, userId: who.userId, name: answer.name ?? who.name, key, publicKey, pin: answer.pin, onlineAt: Date.now(), wrong: 0, locked: false } satisfies TillPerson);
    await openSealed(who.tenantId);
    return true;
  } catch {
    return false;
  }
}

/** The PIN set just now, online: this device can check it from now on. */
export async function keepPinCheck(tenantId: string, userId: string, pin: TillPinCheck): Promise<void> {
  const had = await getOne<TillPerson>('people', idOf(tenantId, userId)).catch(() => undefined);
  if (had) await putOne('people', { ...had, pin, wrong: 0, locked: false }).catch(() => undefined);
}

/** FR-7 — the internet is back: every person of this business may try their PIN again. */
export async function unlockAll(tenantId: string): Promise<void> {
  const people = await allOf<TillPerson>('people').catch(() => []);
  for (const p of people) if (p.tenantId === tenantId && (p.wrong > 0 || p.locked)) await putOne('people', { ...p, wrong: 0, locked: false });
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
export async function activePerson(tenantId: string): Promise<{ userId: string; name: string | null } | null> {
  const row = await getOne<{ tenantId: string; userId: string }>('active', tenantId).catch(() => undefined);
  if (!row) return null;
  const p = await getOne<TillPerson>('people', idOf(tenantId, row.userId)).catch(() => undefined);
  return p ? { userId: p.userId, name: p.name } : null;
}
export async function setActive(tenantId: string, userId: string | null): Promise<void> {
  if (userId === null) await dropOne('active', tenantId).catch(() => undefined);
  else await putOne('active', { tenantId, userId }).catch(() => undefined);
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
 * to this person and this device, against what the server gave. Five wrong and they are locked here until the internet is back.
 */
export async function checkPin(tenantId: string, userId: string, pin: string, deviceKey: string): Promise<PinAnswer> {
  const p = await getOne<TillPerson>('people', idOf(tenantId, userId)).catch(() => undefined);
  if (!p) return 'unknown';
  if (p.locked) return 'locked';
  if (!p.pin) return 'no_pin';
  const ok = /^\d{4}$/.test(pin) && (await pinMatches(p.pin, { tenantId, userId, deviceKey }, pin));
  if (ok) {
    await putOne('people', { ...p, wrong: 0 });
    return 'ok';
  }
  const wrong = p.wrong + 1;
  await putOne('people', { ...p, wrong, locked: wrong >= PIN_TRIES });
  return wrong >= PIN_TRIES ? 'locked' : 'wrong';
}

/** The server's check: HMAC-SHA256, keyed by the PIN's slow hash, of this person on this device (`till-person.ts` in the API). */
export async function pinMatches(pin: TillPinCheck, at: { tenantId: string; userId: string; deviceKey: string }, typed: string): Promise<boolean> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(typed), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(pin.salt), iterations: pin.iterations }, material, 256);
  const mac = await crypto.subtle.importKey('raw', hash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const said = await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode(['growza.till-pin.v1', at.tenantId, at.userId, at.deviceKey.toLowerCase()].join('\n')));
  return b64(said) === pin.check;
}

/* ---------------------------------------------------------------- the bill's seller */

/** What the till signs: one line each, in this order. The API's `signedText` (`offline-seller.ts`) reads the same. */
export const signedText = (at: { tenantId: string; branch: string; deviceKey: string; key: string; takenAt: string; soldBy: string; totalMinor: number }): string =>
  ['growza.bill.v1', at.tenantId, at.branch, at.deviceKey.toLowerCase(), at.key.toLowerCase(), new Date(at.takenAt).toISOString(), at.soldBy.toLowerCase(), String(at.totalMinor)].join('\n');

/** FR-1, FR-3 — the bill's seller and their signature with their key on this device; no signature when this device has no key of theirs. */
export async function signFor(at: Parameters<typeof signedText>[0]): Promise<{ soldBy: string; signature?: string }> {
  try {
    const p = await getOne<TillPerson>('people', idOf(at.tenantId, at.soldBy));
    if (!p) return { soldBy: at.soldBy };
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, p.key, new TextEncoder().encode(signedText(at)));
    return { soldBy: at.soldBy, signature: b64(sig) };
  } catch {
    return { soldBy: at.soldBy };
  }
}

/* ---------------------------------------------------------------- today's customers of this till */

/** FR-8 — a customer of a bill of this till today, newest first, at most 20. Gone at sign-out. */
export async function rememberCustomer(tenantId: string, branch: string, day: string, c: TodayCustomer): Promise<void> {
  if (!c.name?.trim() && !c.phone) return;
  const id = `${tenantId}:${branch}`;
  const had = await getOne<{ id: string; day: string; customers: TodayCustomer[] }>('today', id).catch(() => undefined);
  const before = had?.day === day ? had.customers : [];
  const same = (x: TodayCustomer) => (c.id && x.id === c.id) || (c.phone && x.phone === c.phone);
  await putOne('today', { id, day, customers: [c, ...before.filter((x) => !same(x))].slice(0, TODAY_MAX) }).catch(() => undefined);
}
export async function todayCustomers(tenantId: string, branch: string, day: string): Promise<TodayCustomer[]> {
  const had = await getOne<{ day: string; customers: TodayCustomer[] }>('today', `${tenantId}:${branch}`).catch(() => undefined);
  return had?.day === day ? had.customers : [];
}

/* ---------------------------------------------------------------- sign-out */

interface Pii {
  customer: KeptBill['customer'];
  customerName?: unknown;
  customerPhone?: unknown;
}
async function sealKey(tenantId: string): Promise<CryptoKey | null> {
  return (await getOne<{ key: CryptoKey }>('seal', tenantId).catch(() => undefined))?.key ?? null;
}

/** The customer of one bill, closed with the seal key: what is left says nothing of who they are. Null: nothing to close. */
export async function sealOne(kept: KeptBill, key: CryptoKey): Promise<KeptBill | null> {
  const { customerName, customerPhone, ...body } = kept.body as KeptBill['body'] & { customerName?: unknown; customerPhone?: unknown };
  if (kept.sealed || (!kept.customer?.name && !kept.customer?.phone && customerName === undefined && customerPhone === undefined)) return null;
  const pii: Pii = { customer: kept.customer, ...(customerName !== undefined ? { customerName } : {}), ...(customerPhone !== undefined ? { customerPhone } : {}) };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(pii)));
  return { ...kept, customer: kept.customer?.id ? { id: kept.customer.id } : {}, body: body as KeptBill['body'], sealed: { iv: b64(iv), data: b64(data) } };
}
export async function openOne(kept: KeptBill, key: CryptoKey): Promise<KeptBill | null> {
  if (!kept.sealed) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(kept.sealed.iv) }, key, unb64(kept.sealed.data));
    const pii = JSON.parse(new TextDecoder().decode(plain)) as Pii;
    const { sealed: _sealed, ...rest } = kept;
    const body = { ...rest.body, ...(pii.customerName !== undefined ? { customerName: pii.customerName } : {}), ...(pii.customerPhone !== undefined ? { customerPhone: pii.customerPhone } : {}) };
    return { ...rest, customer: pii.customer, body };
  } catch {
    return null; // another business's key, or a record changed by hand: it stays closed
  }
}

/** Opened again by a login of the same business: they are sent with their customer, as they were taken. */
async function openSealed(tenantId: string): Promise<void> {
  const key = await sealKey(tenantId);
  if (key) await rewriteBills(tenantId, (kept) => openOne(kept, key));
}

/**
 * FR-5 — somebody signs out: the bills of each business kept here stay, with each customer's name and number closed by the seal key, and the
 * key goes. So does the list of today's customers and who is at the till. The people stay: with no sign-in nobody can bill here, and their PIN
 * check is of this device only. Never throws.
 */
export async function forgetOnSignOut(): Promise<void> {
  enrolled = null;
  const seals = await allOf<{ tenantId: string; key: CryptoKey }>('seal').catch(() => []);
  for (const { tenantId, key } of seals) {
    try {
      await rewriteBills(tenantId, (kept) => sealOne(kept, key));
    } catch {
      // The store did not answer: the bills stay as they were, and nothing else is lost.
    }
    await dropOne('seal', tenantId).catch(() => undefined);
  }
  for (const store of ['active', 'today'] as const) await run(store, 'readwrite', (s) => done(s.clear())).catch(() => undefined);
  for (const l of listeners) l();
}

/** Once a page load: this person's key is given while online (`enrolHere`), from the till or from any page of a browser that is a till. */
let enrolled: string | null = null;
export async function enrolOnce(who: { tenantId: string; userId: string; name: string | null }, device: string): Promise<void> {
  const id = `${idOf(who.tenantId, who.userId)}:${device}`;
  if (enrolled === id) return;
  enrolled = id;
  if (!(await enrolHere(who, device))) enrolled = null;
  for (const l of listeners) l();
}
