import type { SessionInfo } from '../components/SessionProvider';
import { api, ApiError, type TillPack } from './api';
import type { AddonGroup, Me, Product, ProductCategory } from './api-types';
import { areasOf } from './areas';
import type { StoredBill } from './offline-bill-check';
import { list, readLocal, writeLocal } from './offline-bills';
import { isWritable } from './read-only';

/**
 * Jira GRW-800 — what a till keeps on the device, so it opens and sells with no internet: who signed in here (the login's own name,
 * number, role and branches), and for each of its tills the products, categories and add-ons. No customer, no cost, no token, no password.
 *
 * A database of its own: signing out empties this one, and the bills that wait (`growza-till`) stay.
 *
 * The copy belongs to one sign-in. Its id is in `localStorage` too, and a copy whose id is not there is no copy: signing out takes the
 * id away at once, whatever becomes of the rest, and a tab still open from before can write nothing more.
 */
const DB = 'growza-till-copy';
const VERSION = 1;
const SIGN_IN = 'growza.till.copy';
const CLOCK = 'growza.till.clock';
/** A product was changed from this device since the copy was made. */
const STALE = 'growza.till.copy.stale';
const STORES = ['login', 'packs', 'photos'] as const;
type Store = (typeof STORES)[number];
const LIMIT_MS = 5_000;

const HOUR_MS = 3_600_000;
/** D5 (owner, 2026-12-30): a warning after a day, and no till after a week. */
export const WARN_MS = 24 * HOUR_MS;
export const OVER_MS = 7 * 24 * HOUR_MS;
export const RENEW_MS = 15 * 60_000;
/** A till that has no products by then shows its copy, and one that sells from it asks for the server's this often (FR-9). */
export const SLOW_MS = 8_000;
export const ASK_AGAIN_MS = 15_000;
export const PHOTOS_MAX_BYTES = 50 * 1024 * 1024;

/** What the shell draws the till from: the session as the server gave it, and what the till's page and the menu are given beside it. */
export interface TillLogin {
  session: SessionInfo;
  labels: Record<string, string>;
  workBranchName: string | null;
  branchCount: number;
  whatsappDemo: boolean;
  products: boolean;
  returnWindowDays: number;
  returnBranch: string | null;
}
interface LoginRow extends TillLogin {
  id: 'now';
  signIn: string;
}
export interface BranchCopy {
  branch: string;
  /** This device's time when the server was asked: the prices are of then. */
  at: number;
  version: string;
  rows: number;
  check: number;
  products: Product[];
  categories: ProductCategory[];
  addons: { groups: AddonGroup[]; products: Record<string, string[]> };
}
interface PhotoRow {
  id: string;
  /** The picture's address without its signature: another one is another picture. */
  of: string;
  photo: string;
  at: number;
}

/* ---------------------------------------------------------------- the database */

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const ask = indexedDB.open(DB, VERSION);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore('login', { keyPath: 'id' });
      ask.result.createObjectStore('packs', { keyPath: 'branch' });
      ask.result.createObjectStore('photos', { keyPath: 'id' });
    };
    ask.onerror = () => reject(ask.error);
    ask.onsuccess = () => resolve(ask.result);
  });
}

/** One transaction on a connection of its own: all of it, or none. It waits a few seconds at most, for storage may be blocked. */
async function run<T>(mode: IDBTransactionMode, work: (store: (name: Store) => IDBObjectStore) => Promise<T>): Promise<T> {
  let late: ReturnType<typeof setTimeout>;
  const db = connect();
  const all = db.then((open) => {
    const tx = open.transaction([...STORES], mode);
    const stored = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Not stored'));
    });
    return Promise.all([work((name) => tx.objectStore(name)), stored]).then(([out]) => out);
  });
  try {
    return await Promise.race([all, new Promise<never>((_, no) => (late = setTimeout(() => no(new Error('The copy did not answer')), LIMIT_MS)))]);
  } finally {
    clearTimeout(late!);
    void db.then((open) => open.close()).catch(() => undefined);
  }
}
const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const empty = (store: (name: Store) => IDBObjectStore) => Promise.all(STORES.map((name) => done(store(name).clear())));

/* ---------------------------------------------------------------- time */

let seen = 0;
let seenUp = 0;
/** The newest time this device has ever seen: its clock, or what has passed since, whichever is later. A clock put back makes no copy younger. */
export function newestTime(): number {
  const up = performance.now();
  const now = Math.max(Date.now(), Number(readLocal(CLOCK)) || 0, seen > 0 ? seen + (up - seenUp) : 0);
  seen = now;
  seenUp = up;
  writeLocal(CLOCK, String(Math.floor(now)));
  return now;
}
/** The server has just answered: the clock is taken as it is, or one that once stood in 2030 would keep every copy old. */
function clockIsRight(): void {
  seen = Date.now();
  seenUp = performance.now();
  writeLocal(CLOCK, String(seen));
}
export const ageOf = (copy: Pick<BranchCopy, 'at'>): number => Math.max(0, newestTime() - copy.at);

/* ---------------------------------------------------------------- whose it is */

/** The sign-in this page may write for. */
let mine: string | null = null;
/** This page's session has ended: it writes nothing more. */
let over = false;

/** Who this copy is for. Any of it different is another login, or the same one with other rights (BR-1). */
type Whose = Pick<SessionInfo, 'tenantId' | 'userId' | 'role' | 'heldTo' | 'writable' | 'reportTabs' | 'areas'>;
const whoseOf = (s: Whose) => JSON.stringify([s.tenantId, s.userId, s.role, s.heldTo ?? null, s.writable ?? true, s.reportTabs ?? null, s.areas ?? null]);
const whose = (login: TillLogin) => whoseOf(login.session);
/** The person the server says is signed in now, with the rights they have now, is the one this till was opened for. */
export const sameSignIn = (login: TillLogin, me: Me): boolean =>
  whose(login) ===
  whoseOf({
    tenantId: me.tenant?.id ?? null, userId: me.member?.userId ?? null, role: me.member?.role ?? null, heldTo: me.member?.locationId ?? null,
    writable: isWritable(me.tenant?.status), reportTabs: me.reportTabs, areas: areasOf(me),
  });

export const hasCopy = (): boolean => readLocal(SIGN_IN) !== null;

/** The login the server has just drawn a page for. Another one than before: what was kept for that one goes first. */
export async function saveLogin(login: TillLogin): Promise<void> {
  if (over) return;
  const signIn = await run('readwrite', async (store) => {
    const had = await done<LoginRow | undefined>(store('login').get('now'));
    const same = had !== undefined && had.signIn === readLocal(SIGN_IN) && whose(had) === whose(login);
    if (!same) await empty(store);
    const id = same ? had.signIn : crypto.randomUUID();
    await done(store('login').put({ ...login, id: 'now', signIn: id } satisfies LoginRow));
    return id;
  });
  // Signed out while it was written.
  if (over) return forgetCopy();
  mine = writeLocal(SIGN_IN, signIn) ? signIn : null;
}

export async function readLogin(): Promise<TillLogin | null> {
  const signIn = readLocal(SIGN_IN);
  if (!signIn) return null;
  const had = await run('readonly', (store) => done<LoginRow | undefined>(store('login').get('now')));
  if (had?.signIn !== signIn) return null;
  mine = signIn;
  return had;
}

/** BR-1 — signed out, refused, suspended or given another role. At once, internet or not. The bills that wait are not here. */
export async function forgetCopy(): Promise<void> {
  mine = null;
  times.clear();
  writeLocal(SIGN_IN, null);
  tellCopy();
  await run('readwrite', empty).catch(() => undefined);
}
/** The same, by a page whose session is over: a renewal still on its way must not put it back. */
export function endCopy(): Promise<void> {
  over = true;
  return forgetCopy();
}

/* ---------------------------------------------------------------- the products */

/** All there: as many products as the server said, and the sum of them its own. */
export const isWhole = (c: Pick<BranchCopy, 'rows' | 'check' | 'products'>): boolean =>
  Array.isArray(c.products) && c.products.length === c.rows && c.products.reduce((sum, p) => (sum ^ parseInt((p as { v?: string }).v ?? '', 16)) >>> 0, 0) === c.check;

/** The copy with what changed put in, or null when that does not come to what the server has. */
export function withChanges(had: BranchCopy | null, pack: TillPack, branch: string, at: number): BranchCopy | null {
  if (!pack.full && !had) return null;
  const rows = new Map(pack.full ? [] : had!.products.map((p) => [p.id, p]));
  for (const id of pack.removed) rows.delete(id);
  for (const p of pack.products) rows.set(p.id, p);
  const next: BranchCopy = {
    branch, at, version: pack.version, rows: pack.rows, check: pack.check,
    products: [...rows.values()],
    categories: pack.categories ?? had?.categories ?? [],
    addons: pack.addons ?? had?.addons ?? { groups: [], products: {} },
  };
  return isWhole(next) ? next : null;
}

/** Null: none for this sign-in, or one that is not whole. */
export async function readCopy(branch: string): Promise<BranchCopy | null> {
  const signIn = readLocal(SIGN_IN);
  if (!signIn) return null;
  const [login, copy] = await run('readonly', (store) =>
    Promise.all([done<LoginRow | undefined>(store('login').get('now')), done<BranchCopy | undefined>(store('packs').get(branch))]),
  );
  if (login?.signIn !== signIn || !copy || !isWhole(copy)) return null;
  times.set(branch, copy.at);
  return copy;
}

async function write(copy: BranchCopy): Promise<boolean> {
  const signIn = mine;
  return run('readwrite', async (store) => {
    const login = await done<LoginRow | undefined>(store('login').get('now'));
    if (over || !signIn || login?.signIn !== signIn || readLocal(SIGN_IN) !== signIn) return false;
    await done(store('packs').put(copy));
    return true;
  });
}

/** What this tab knows of the copies' times: the bar says it, and a copy of megabytes is not read for that. */
const times = new Map<string, number>();
export const copyTime = (branch: string): number | null => times.get(branch) ?? null;
export const markStale = (): void => void writeLocal(STALE, '1');
export const isStale = (): boolean => readLocal(STALE) !== null;

/** The tills opened in this tab and not renewed since. */
const asked = new Set<string>();
const openers = new Set<() => void>();
export const askedTills = (): Set<string> => asked;
export function tillOpened(branch: string): void {
  asked.add(branch);
  for (const l of openers) l();
}
export function onTillOpened(cb: () => void): () => void {
  openers.add(cb);
  return () => void openers.delete(cb);
}

const onTheirWay = new Map<string, Promise<void>>();
/** Asks for what changed and keeps it. Not whole: all of it is asked for, once; still not: the copy before stays. Never throws. */
export function renewCopy(branch: string): Promise<void> {
  const going = onTheirWay.get(branch);
  if (going) return going;
  const work = renew(branch)
    .catch(async (e: unknown) => {
      // BR-1, BR-3 — signed out for good (`apiFetch` has tried to renew), or this login may not bill here any more. (404: a server from before this story.)
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) await forgetCopy();
      else if (!(e instanceof ApiError) || e.status >= 500) markStale(); // asked again at the next look
    })
    .finally(() => onTheirWay.delete(branch));
  onTheirWay.set(branch, work);
  return work;
}
async function renew(branch: string): Promise<void> {
  // Before it is asked: a change made meanwhile is asked for again.
  writeLocal(STALE, null);
  const had = await readCopy(branch).catch(() => null);
  let at = Date.now();
  let next = withChanges(had, await api.tillPack(branch, had?.version), branch, at);
  if (!next && had) {
    at = Date.now();
    next = withChanges(null, await api.tillPack(branch), branch, at);
  }
  if (!next) return;
  if (!(await write(next))) return;
  times.set(branch, next.at);
  clockIsRight();
  tellCopy();
}

/** A bill kept after the copy was made has taken its pieces off the shelf already. */
export function lessKept(copy: BranchCopy, bills: readonly StoredBill[]): Product[] {
  const taken = new Map<string, number>();
  for (const b of bills) {
    if (b.branch !== copy.branch || Date.parse(b.takenAt) < copy.at) continue;
    for (const l of (b.body.products ?? []) as Array<{ productId: string; variantId?: string; qty: number }>) {
      const key = `${l.productId} ${l.variantId ?? ''}`;
      taken.set(key, (taken.get(key) ?? 0) + l.qty);
    }
  }
  if (taken.size === 0) return copy.products;
  const left = <T extends { stock?: number | null }>(row: T, key: string): T => {
    const off = taken.get(key);
    return off && typeof row.stock === 'number' ? { ...row, stock: Math.max(0, row.stock - off) } : row;
  };
  return copy.products.map((p) => {
    const row = left(p, `${p.id} `);
    return row.sizes ? { ...row, sizes: row.sizes.map((z) => left(z, `${p.id} ${z.id}`)) } : row;
  });
}

/** What a till sells from when the server cannot be reached. Null: no copy, or one of more than seven days. Never throws. */
export async function copyForTill(branch: string): Promise<BranchCopy | null> {
  try {
    const copy = await readCopy(branch);
    if (!copy || ageOf(copy) > OVER_MS) return null;
    return { ...copy, products: lessKept(copy, (await list()).bills) };
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- the photos (FR-8) */

export const pictureOf = (url: string): string => url.split('?')[0]!;

export async function readPhoto(id: string, url: string): Promise<string | null> {
  if (!hasCopy()) return null;
  const row = await run('readonly', (store) => done<PhotoRow | undefined>(store('photos').get(id))).catch(() => undefined);
  return row?.of === pictureOf(url) ? row.photo : null;
}
/** Which of these are not kept yet. */
export async function photosToGet(wanted: ReadonlyMap<string, string>): Promise<string[]> {
  const rows = await run('readonly', (store) => Promise.all([...wanted.keys()].map((id) => done<PhotoRow | undefined>(store('photos').get(id)))));
  const have = new Map(rows.flatMap((r) => (r ? [[r.id, r.of]] : [])));
  return [...wanted].filter(([id, url]) => have.get(id) !== pictureOf(url)).map(([id]) => id);
}
/** Kept, and the oldest put out until all of them fit. */
export async function savePhotos(photos: Record<string, string>, wanted: ReadonlyMap<string, string>, max = PHOTOS_MAX_BYTES): Promise<void> {
  const signIn = mine;
  await run('readwrite', async (store) => {
    if (over || !signIn || readLocal(SIGN_IN) !== signIn) return;
    const at = Date.now();
    for (const [id, photo] of Object.entries(photos)) {
      const url = wanted.get(id);
      if (url) await done(store('photos').put({ id, of: pictureOf(url), photo, at } satisfies PhotoRow));
    }
    const rows = (await done<PhotoRow[]>(store('photos').getAll())).sort((a, b) => a.at - b.at);
    let size = rows.reduce((n, r) => n + r.photo.length, 0);
    for (const r of rows) {
      if (size <= max) break;
      await done(store('photos').delete(r.id));
      size -= r.photo.length;
    }
  });
}

/* ---------------------------------------------------------------- who listens */

const listeners = new Set<() => void>();
const tellCopy = () => listeners.forEach((l) => l());
/** Called when a copy was renewed or taken away in this tab. */
export function onCopy(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
