import type { SessionInfo } from '../components/SessionProvider';
import type { TillMoneyRules } from './money';
import { api, ApiError, type TillPack } from './api';
import type { AddonGroup, ExpiredOnShelf, Me, Product, ProductCategory, TillBatch } from './api-types';
import type { ReceiptHead, TillBookingLeg, TillBookings, TillKitchenCopy, TillSalon } from './tills';
import { areasOf } from './areas';
import type { StoredBill } from './offline-bill-check';
import { dropBranchNames, list, madeDeviceKey, readLocal, sentSince, writeLocal } from './offline-bills';
import { isWritable } from './read-only';
import { signOutOwed } from './sign-out-owed';
import { HELD_BILLS_MAX, HELD_BILLS_TTL_MS } from './held-bills';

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
/**
 * Jira GRW-804 (FR-7) — 2: the bills on hold, beside the copy, so a phone restarted with no internet still has them. Review C3 — 3: one row per bill.
 * Jira GRW-806 — 4: today's bookings of each till, emptied with the rest at sign-out.
 */
const VERSION = 4;
const SIGN_IN = 'growza.till.copy';
const CLOCK = 'growza.till.clock';
/** A product was changed from this device since the copy was made. */
const STALE = 'growza.till.copy.stale';
const STORES = ['login', 'packs', 'photos', 'held', 'heldBills', 'bookings'] as const;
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
  /** When its newest copy was made: the service worker reads this one small row, not the products (`public/sw.js`). */
  newest?: number;
}
export interface BranchCopy {
  branch: string;
  /** When the server was asked (`madeAt`): the prices are of then. */
  at: number;
  version: string;
  rows: number;
  check: number;
  products: Product[];
  categories: ProductCategory[];
  addons: { groups: AddonGroup[]; products: Record<string, string[]> };
  /** Jira GRW-801 (FR-2) — GST, offers and coupons, for a bill worked out with no internet. Absent: a copy from a server before 801 (FR-9). */
  money?: TillMoneyRules;
  /** Jira GRW-802 (FR-1) — what heads the receipt printed with no internet. Absent: a copy from a server before 802. */
  paper?: ReceiptHead;
  /** Jira GRW-804 (review C2) — when the server read its counts, by the server's clock (ms). Absent: a server from before it said. */
  stockAt?: number;
  /** Jira GRW-805 (FR-1) — a salon's services, packages and staff. Absent: a business that sells none, or a copy from before 805. */
  salon?: TillSalon;
  /** Jira GRW-808 (FR-1) — the kitchen's stations, for one slip per station with no internet. Absent: no kitchen, or a copy from before 808. */
  kitchen?: TillKitchenCopy;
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
    ask.onupgradeneeded = (e) => {
      // A copy of version 1 keeps what it has: only what is new is made.
      if (e.oldVersion < 1) {
        ask.result.createObjectStore('login', { keyPath: 'id' });
        ask.result.createObjectStore('packs', { keyPath: 'branch' });
        ask.result.createObjectStore('photos', { keyPath: 'id' });
      }
      if (e.oldVersion < 2) ask.result.createObjectStore('held', { keyPath: 'key' });
      // Review C3 — one row per held bill; `held` (one list per key) is read once more, by `heldKept`, and emptied.
      if (e.oldVersion < 3) ask.result.createObjectStore('heldBills', { keyPath: 'id' });
      if (e.oldVersion < 4) ask.result.createObjectStore('bookings', { keyPath: 'branch' });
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
/** The server has just answered: this is the time, or a clock that once stood in 2030 would keep every copy old. */
function clockIsRight(at: number): void {
  seen = at;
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
type Whose = Pick<SessionInfo, 'tenantId' | 'userId' | 'role' | 'heldTo' | 'writable' | 'reportTabs' | 'areas' | 'rights'>;
/** By the server's mark of the rights, which its answers carry too (`isOf`): two pages then never disagree on whose a copy is. Without one, by each. */
const whoseOf = (s: Whose) => JSON.stringify(s.rights ? [s.tenantId, s.userId, s.role, s.rights] : [s.tenantId, s.userId, s.role, s.heldTo ?? null, s.writable ?? true, s.reportTabs ?? null, s.areas ?? null]);
const whose = (login: TillLogin) => whoseOf(login.session);
/** The person the server says is signed in now, with the rights they have now, is the one this till was opened for. */
export const sameSignIn = (login: TillLogin, me: Me): boolean =>
  whose(login) ===
  whoseOf({
    tenantId: me.tenant?.id ?? null, userId: me.member?.userId ?? null, role: me.member?.role ?? null, heldTo: me.member?.locationId ?? null,
    writable: isWritable(me.tenant?.status), reportTabs: me.reportTabs, areas: areasOf(me), rights: me.rights,
  });

export const hasCopy = (): boolean => readLocal(SIGN_IN) !== null;

async function storedLogin(): Promise<LoginRow | null> {
  const signIn = readLocal(SIGN_IN);
  if (!signIn) return null;
  const had = await run('readonly', (store) => done<LoginRow | undefined>(store('login').get('now')));
  return had?.signIn === signIn ? had : null;
}
/** For the page the till opens with no internet: from here on it is this login's. */
export async function readLogin(): Promise<TillLogin | null> {
  const had = await storedLogin();
  mine = had?.signIn ?? null;
  return had;
}

/** BR-1 — signed out, refused, suspended or given another role. At once, internet or not. The bills that wait are not here. */
export async function forgetCopy(): Promise<void> {
  mine = null;
  times.clear();
  renewed.clear();
  writeLocal(SIGN_IN, null);
  tellCopy();
  await run('readwrite', empty)
    .then(() => writeLocal(OPEN_KEPT, null))
    .catch(() => undefined);
}
/** The same, by a page whose session is over: a renewal still on its way must not put it back. */
export async function endCopy(): Promise<void> {
  over = true;
  await Promise.all([forgetCopy(), list().then(dropBranchNames)]);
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
    ...((pack.money ?? had?.money) ? { money: pack.money ?? had!.money } : {}),
    ...((pack.paper ?? had?.paper) ? { paper: pack.paper ?? had!.paper } : {}),
    // A whole copy says all there is: a business that stopped selling services has none left here.
    ...((pack.salon ?? (pack.full ? undefined : had?.salon)) ? { salon: pack.salon ?? had!.salon } : {}),
    // Jira GRW-808 — as the salon's: a whole copy says all there is.
    ...((pack.kitchen ?? (pack.full ? undefined : had?.kitchen)) ? { kitchen: pack.kitchen ?? had!.kitchen } : {}),
    ...(Number.isFinite(Date.parse(pack.stockAt ?? '')) ? { stockAt: Date.parse(pack.stockAt!) } : {}),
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
  times.set(branch, { at: copy.at, signIn });
  return copy;
}

/**
 * The copy, and who it is for, in one go. Not when the sign-in on this device is another one than when the server was asked (`before`):
 * somebody signed out, or in, meanwhile.
 */
async function write(login: TillLogin, copy: BranchCopy | null, before: string | null): Promise<boolean> {
  const signIn = await run('readwrite', async (store) => {
    if (over || readLocal(SIGN_IN) !== before) return null;
    const had = await done<LoginRow | undefined>(store('login').get('now'));
    const same = had !== undefined && had.signIn === before && whose(had) === whose(login);
    const id = same ? had.signIn : crypto.randomUUID();
    if (!same) {
      // Code review — what goes over to the new sign-in instead of being emptied: every mark of a bill taken off hold (no names in it; a tab
      // still showing a resumed bill cannot put it back), this person's bills held with no copy (`OPEN`, under a key of their number), and,
      // for the same person with other rights or role, their own held bills. Anybody else's held bills are emptied, as at sign-out.
      const samePerson = had !== undefined && login.session.userId != null && had.session.tenantId === login.session.tenantId && had.session.userId === login.session.userId;
      const moved = (await done<HeldRow[]>(store('heldBills').getAll())).filter(
        (r) => r.gone !== undefined || (r.signIn === OPEN && isKeyOf(r.key, login.session.phone)) || (samePerson && r.signIn === had.signIn),
      );
      await empty(store);
      for (const r of moved) await done(store('heldBills').put({ ...r, signIn: id } satisfies HeldRow));
    }
    const newest = copy?.at ?? (same ? had.newest : undefined);
    await done(store('login').put({ ...login, id: 'now', signIn: id, ...(newest ? { newest } : {}) } satisfies LoginRow));
    if (copy) await done(store('packs').put(copy));
    return id;
  });
  if (signIn === null) return false;
  // Signed out, or somebody else in, while it was written.
  if (over || readLocal(SIGN_IN) !== before) return false;
  mine = writeLocal(SIGN_IN, signIn) ? signIn : null;
  return mine !== null;
}

/** What this tab knows of the copies' times: the bar says it, and a copy of megabytes is not read for that. */
const times = new Map<string, { at: number; signIn: string }>();
export const copyTime = (branch: string): number | null => {
  const known = times.get(branch);
  return known && known.signIn === readLocal(SIGN_IN) ? known.at : null;
};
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
/**
 * Jira GRW-801 (FR-2) — the tills on screen in this tab now, with or without a letter for offline tokens (a desk has none): each is asked for
 * at once and renewed as it falls due while it stays open. The returned function says it closed.
 */
const open = new Map<string, number>();
export const openTills = (): ReadonlySet<string> => new Set(open.keys());
export function tillOpen(branch: string): () => void {
  open.set(branch, (open.get(branch) ?? 0) + 1);
  tillOpened(branch);
  return () => {
    const left = (open.get(branch) ?? 1) - 1;
    if (left > 0) open.set(branch, left);
    else open.delete(branch);
  };
}

/** When this tab last renewed each, by this device's clock. */
const renewed = new Map<string, number>();
/** Is it time to ask? Also when the copy is gone or another person's: another tab signed out, or in. */
export async function copyIsDue(branch: string, login?: TillLogin): Promise<boolean> {
  const stored = await storedLogin();
  if (!stored || (login && whose(stored) !== whose(login))) return true;
  mine = stored.signIn;
  const at = renewed.get(branch);
  if (at !== undefined) return Math.abs(Date.now() - at) >= RENEW_MS;
  const copy = await readCopy(branch);
  return !copy || ageOf(copy) >= RENEW_MS;
}

/** `notOurs`: the server refused, or answered for another sign-in than this page's. This page keeps nothing more. */
export type Renewed = 'kept' | 'later' | 'notOurs';
const onTheirWay = new Map<string, Promise<Renewed>>();
/**
 * Asks for what changed and keeps it. Not whole: all of it is asked for, once; still not: the copy before stays. Never throws.
 *
 * `login`: who the page was drawn for. It is kept only when the server says that this is whose session asked: the cookie is of whoever
 * signed in last, in any tab. Absent in the page the till opens with no internet: the login that is kept.
 */
export function renewCopy(branch: string, login?: TillLogin): Promise<Renewed> {
  const key = `${branch} ${login ? whose(login) : ''}`;
  const going = onTheirWay.get(key);
  if (going) return going;
  const work = renew(branch, login)
    .catch((): Renewed => 'later') // storage is blocked or full: the till works as it did, online
    .finally(() => onTheirWay.delete(key));
  onTheirWay.set(key, work);
  return work;
}
async function renew(branch: string, page?: TillLogin): Promise<Renewed> {
  if (over || signOutOwed()) return 'notOurs';
  const before = readLocal(SIGN_IN);
  const stored = await storedLogin();
  const login = page ?? stored;
  if (!login) return 'notOurs';
  const ours = stored !== null && whose(stored) === whose(login);
  if (ours) mine = stored.signIn;
  // Before it is asked: a change made meanwhile is asked for again.
  writeLocal(STALE, null);
  try {
    const had = ours ? await readCopy(branch) : null;
    let asked = Date.now();
    let pack = await api.tillPack(branch, had?.version);
    if (!isOf(pack, login, branch)) return 'notOurs';
    let next = withChanges(had, pack, branch, madeAt(pack, asked));
    if (!next && had) {
      asked = Date.now();
      pack = await api.tillPack(branch);
      if (!isOf(pack, login, branch)) return 'notOurs';
      next = withChanges(null, pack, branch, madeAt(pack, asked));
    }
    if (!(await write(login, next, before))) return over ? 'notOurs' : 'later';
    if (!next) return 'later';
    times.set(branch, { at: next.at, signIn: mine! });
    renewed.set(branch, Date.now());
    clockIsRight(next.at);
    tellCopy();
    return 'kept';
  } catch (e) {
    // BR-1, BR-3 — signed out for good (`apiFetch` has tried to renew), or this login may not bill here any more. Only its own copy goes:
    // the refusal may be of the next person's session, whose copy this is not.
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      if (ours && readLocal(SIGN_IN) === before) await forgetCopy();
      return 'notOurs';
    }
    // Asked again at the next look. (404: a server from before this story.)
    if (!(e instanceof ApiError) || e.status >= 500) markStale();
    return 'later';
  }
}
const isOf = ({ of }: TillPack, { session: s }: TillLogin, branch: string): boolean => 
  of !== undefined && of.user === s.userId && of.tenant === s.tenantId && of.branch === branch && of.rights === s.rights && (of.role === undefined || of.role === s.role);
/** By the server's clock, or this device's where that says earlier: neither one that is wrong now makes the copy younger once it is right. */
const madeAt = (pack: TillPack, asked: number): number => Math.min(asked, Number(/^(\d{13})\./.exec(pack.version)?.[1] ?? asked));

/** The shelf after these pieces are gone from it. */
export function lessSold(products: Product[], sold: ReadonlyArray<{ productId: string; variantId?: string | null; qty: number }>): Product[] {
  const taken = new Map<string, number>();
  for (const l of sold) {
    const key = `${l.productId} ${l.variantId ?? ''}`;
    taken.set(key, (taken.get(key) ?? 0) + l.qty);
  }
  if (taken.size === 0) return products;
  const left = <T extends { stock?: number | null; expired?: ExpiredOnShelf }>(row: T, key: string): T => {
    const off = taken.get(key);
    if (!off || typeof row.stock !== 'number') return row;
    const stock = Math.max(0, row.stock - off);
    // Jira GRW-804 (FR-1) — never more past their date than are left on the shelf.
    return { ...row, stock, ...(row.expired ? { expired: { ...row.expired, qty: Math.min(row.expired.qty, stock) } } : {}) };
  };
  return products.map((p) => {
    const row = left(p, `${p.id} `);
    return row.sizes ? { ...row, sizes: row.sizes.map((z) => left(z, `${p.id} ${z.id}`)) } : row;
  });
}
/** A bill this device still has is not in the server's count, however old it is. */
export const lessKept = (branch: string, products: Product[], bills: readonly StoredBill[]): Product[] =>
  lessSold(products, bills.flatMap((b) => (b.branch === branch ? ((b.body.products ?? []) as Array<{ productId: string; variantId?: string; qty: number }>) : [])));

/** The server's shelf, less the bills it has not got yet. Never throws. */
export async function lessWaiting(branch: string, products: Product[]): Promise<Product[]> {
  try {
    return lessKept(branch, products, (await list()).bills);
  } catch {
    return products;
  }
}

/**
 * What a till sells from when the server cannot be reached. Null: no copy, or one of more than seven days. Never throws.
 * Jira GRW-804 (FR-1, FR-9) — the copy's counts less the bills that wait here, and less the bills sent from here since it was made.
 */
export async function copyForTill(branch: string): Promise<BranchCopy | null> {
  try {
    const copy = await readCopy(branch);
    if (!copy || ageOf(copy) > OVER_MS) return null;
    const [{ bills }, sent] = await Promise.all([list(), sentSince(branch, copy.stockAt ?? null)]);
    return { ...copy, products: lessSold(lessKept(branch, copy.products, bills), sent) };
  } catch {
    return null;
  }
}

/**
 * Jira GRW-804 (FR-3) — "expired" by the day of the sale (D7), from the batches the copy carries: a batch good on the 28th is past its date
 * on the 30th with no internet in between. `day`: YYYY-MM-DD in the shop's zone. A product with no batches keeps what the server said.
 * As the server's rule: a date before the day, or a batch on hold; never more than are left.
 */
export function expiredOnDay(products: readonly Product[], day: string): Product[] {
  const judge = <T extends { stock: number; expired?: ExpiredOnShelf; batches?: TillBatch[] }>(row: T): T => {
    if (!row.batches) return row;
    const off = row.batches.filter((b) => b.on < day || b.held);
    const qty = Math.min(Math.max(0, row.stock), off.reduce((n, b) => n + b.qty, 0));
    const { expired: _was, ...rest } = row;
    if (qty === 0) return rest as T;
    const dated = off.filter((b) => !b.held).map((b) => b.on).sort();
    const held = off.filter((b) => b.held).reduce((n, b) => n + b.qty, 0);
    return { ...rest, expired: { qty, on: dated.at(-1) ?? null, since: dated[0] ?? null, ...(held > 0 ? { held: Math.min(held, qty) } : {}) } } as T;
  };
  return products.map((p) => {
    const row = judge(p);
    return row.sizes ? { ...row, sizes: row.sizes.map(judge) } : row;
  });
}

/* ---------------------------------------------------------------- the bills on hold */

/**
 * Jira GRW-804 (FR-7) — the bills on hold, kept beside the copy (the tab's own list is gone when the phone restarts): 24 hours, at most 20,
 * as the tab's. Under this sign-in's copy, and gone with it at sign-out (`forgetCopy` empties every store). Never throws.
 *
 * Review C3 — one row per bill, by its id, so two tabs never write over each other's list: a bill is added, or taken away, by itself. Taken
 * away (resumed or discarded) it leaves a mark of its id (`gone`), so a tab that still shows it neither resumes it (`claimHeldBill`) nor
 * keeps it. Review S5 — rows over 24 hours old are dropped on every write and when the till opens.
 *
 * Blind QA (F1) — a session with no copy (no sign-in key here: off production, a session with no member) keeps its held bills here too,
 * under `OPEN` and the tab's key (branch and person), so a new tab of the till still has them. Sign-out empties them with the rest
 * (`endCopy`), and nothing is written after it (`over`).
 */
const OPEN = 'open';
/** A held-bills key of this person: `growza.heldBills.<branch>.<number>` (a shop's) or `….<number>.services` (a salon's form). */
const isKeyOf = (key: string, phone: string | null | undefined): boolean => !!phone && key.startsWith('growza.heldBills.') && (key.endsWith(`.${phone}`) || key.endsWith(`.${phone}.services`));
/** Code review — a bill was kept under `OPEN` on this device: a page of a session that ended (`ForgetTillCopy`) empties the store for it. */
const OPEN_KEPT = 'growza.till.held.open';
export const keptOpenHeld = (): boolean => readLocal(OPEN_KEPT) !== null;
interface HeldRow {
  id: string;
  key: string;
  signIn: string;
  heldAt: number;
  bill?: unknown;
  /** Taken off hold then: resumed in some tab, or discarded. */
  gone?: number;
}
const isOld = (r: HeldRow, now: number) => now - (r.gone ?? r.heldAt) > HELD_BILLS_TTL_MS;
/** This sign-in's, from inside a transaction: null when it is not the copy's any more. */
async function heldSignIn(store: (name: Store) => IDBObjectStore): Promise<string | null> {
  const signIn = readLocal(SIGN_IN);
  if (!signIn) return over ? null : OPEN;
  const login = await done<LoginRow | undefined>(store('login').get('now'));
  return login?.signIn === signIn && readLocal(SIGN_IN) === signIn ? signIn : null;
}
async function dropOld(store: (name: Store) => IDBObjectStore, now: number): Promise<HeldRow[]> {
  const rows = await done<HeldRow[]>(store('heldBills').getAll());
  for (const r of rows) if (isOld(r, now)) await done(store('heldBills').delete(r.id));
  return rows.filter((r) => !isOld(r, now));
}

/** A bill put on hold, by itself. Not over the mark of one taken off hold already. */
export async function keepHeldBill(key: string, bill: { id: string; heldAt: number }): Promise<void> {
  if (over) return;
  await run('readwrite', async (store) => {
    const signIn = await heldSignIn(store);
    if (!signIn) return;
    const rows = await dropOld(store, Date.now());
    const had = rows.find((r) => r.id === bill.id);
    if (had?.gone !== undefined || rows.filter((r) => r.key === key && r.bill !== undefined && r.id !== bill.id).length >= HELD_BILLS_MAX) return;
    await done(store('heldBills').put({ id: bill.id, key, signIn, heldAt: bill.heldAt, bill } satisfies HeldRow));
    if (signIn === OPEN) writeLocal(OPEN_KEPT, '1');
  }).catch(() => undefined);
}
/** A bill taken off hold here (discarded, or resumed): its mark stays, so no other tab brings it back. */
export async function dropHeldBill(key: string, id: string): Promise<void> {
  if (over) return;
  await run('readwrite', async (store) => {
    const signIn = await heldSignIn(store);
    if (!signIn) return;
    const now = Date.now();
    await dropOld(store, now);
    await done(store('heldBills').put({ id, key, signIn, heldAt: now, gone: now } satisfies HeldRow));
  }).catch(() => undefined);
}
/**
 * Review C3 — a bill to resume is taken off hold in one go, here: `claimed`, it is this tab's; `gone`, another tab resumed or discarded it
 * first; `unknown`, the store does not have it or cannot be read (a write that failed), and the tab's own list decides, as before.
 */
export async function claimHeldBill(id: string): Promise<'claimed' | 'gone' | 'unknown'> {
  if (over) return 'unknown';
  try {
    return await run('readwrite', async (store) => {
      const signIn = await heldSignIn(store);
      if (!signIn) return 'unknown';
      const row = await done<HeldRow | undefined>(store('heldBills').get(id));
      if (!row || row.signIn !== signIn) return 'unknown';
      if (row.gone !== undefined) return 'gone';
      const now = Date.now();
      await done(store('heldBills').put({ id, key: row.key, signIn, heldAt: now, gone: now } satisfies HeldRow));
      return 'claimed';
    });
  } catch {
    return 'unknown';
  }
}
/**
 * The bills kept on hold under this key for this sign-in, newest first, and the ids taken off hold (`gone`). A list of the first version of
 * this store (one row per key) is moved into rows of their own. Null when the store cannot be read.
 */
export async function heldKept<T>(key: string): Promise<{ bills: T[]; gone: Set<string> } | null> {
  if (over) return null;
  try {
    return await run('readwrite', async (store) => {
      const signIn = await heldSignIn(store);
      if (!signIn) return null;
      const now = Date.now();
      let rows = (await dropOld(store, now)).filter((r) => r.key === key && r.signIn === signIn);
      const old = await done<{ key: string; signIn: string; bills: Array<{ id: string; heldAt: number }> } | undefined>(store('held').get(key));
      if (old) {
        for (const b of old.signIn === signIn && Array.isArray(old.bills) ? old.bills : []) {
          if (!b || typeof b.id !== 'string' || typeof b.heldAt !== 'number' || now - b.heldAt > HELD_BILLS_TTL_MS || rows.some((r) => r.id === b.id)) continue;
          const row: HeldRow = { id: b.id, key, signIn, heldAt: b.heldAt, bill: b };
          await done(store('heldBills').put(row));
          rows = [...rows, row];
        }
        await done(store('held').delete(key));
      }
      const bills = rows.filter((r) => r.gone === undefined && r.bill !== undefined).sort((a, b) => b.heldAt - a.heldAt).slice(0, HELD_BILLS_MAX);
      return { bills: bills.map((r) => r.bill as T), gone: new Set(rows.filter((r) => r.gone !== undefined).map((r) => r.id)) };
    });
  } catch {
    return null;
  }
}
/**
 * Jira GRW-801 — the money rules of a branch's copy, to work a bill out with: null when there is none, or the copy is over seven days old
 * (D5). Never throws.
 */
export async function moneyRulesFor(branch: string): Promise<TillMoneyRules | null> {
  try {
    const copy = await readCopy(branch);
    return copy && ageOf(copy) <= OVER_MS ? (copy.money ?? null) : null;
  } catch {
    return null;
  }
}
/** The server has just given the products on the screen, which may be after the copy was made. */
const shown = new Map<string, number>();
export const pricesRead = (branch: string): void => void shown.set(branch, Date.now());
/**
 * D5, for a till that stayed open: how many days old its prices are when that is too many to bill with, or null. Never throws.
 */
export async function daysOver(branch: string): Promise<number | null> {
  const read = shown.get(branch) ?? null;
  if (read !== null && ageOf({ at: read }) <= OVER_MS) return null;
  const known = copyTime(branch);
  const at = known !== null && ageOf({ at: known }) <= OVER_MS ? known : ((await readCopy(branch).catch(() => null))?.at ?? known);
  // No copy: storage is blocked, or it went. The prices on the screen are as old as they are.
  const newest = at === null ? read : Math.max(at, read ?? 0);
  const age = newest === null ? 0 : ageOf({ at: newest });
  return age > OVER_MS ? Math.floor(age / (24 * HOUR_MS)) : null;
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

/* ---------------------------------------------------------------- today's bookings (Jira GRW-806) */

/** FR-2 — renewed this often while the till is online. */
export const BOOKINGS_RENEW_MS = 5 * 60_000;
/** One till's bookings of its day, as the server said them at `at`. Gone at sign-out (`empty`) and once `endsAt` has passed (BR-5). */
export interface BookingsCopy {
  branch: string;
  day: string;
  endsAt: number;
  /** Review R2 — the branch's zone, as the server said it. */
  zone?: string;
  at: number;
  bookings: TillBookingLeg[];
}
interface BookingsRow extends BookingsCopy {
  signIn: string;
}
const bookingsAsked = new Map<string, number>();
export const bookingsDue = (branch: string): boolean => Math.abs(Date.now() - (bookingsAsked.get(branch) ?? 0)) >= BOOKINGS_RENEW_MS;

/** The day's list for this sign-in, or null: none kept, another person's, or its day is over (then it is taken away). */
export async function readBookings(branch: string): Promise<BookingsCopy | null> {
  const signIn = readLocal(SIGN_IN);
  if (!signIn) return null;
  const row = await run('readonly', (store) => done<BookingsRow | undefined>(store('bookings').get(branch)));
  if (!row || row.signIn !== signIn) return null;
  if (Math.max(Date.now(), newestTime()) >= row.endsAt) {
    void run('readwrite', (store) => done(store('bookings').delete(branch))).catch(() => undefined);
    return null;
  }
  const { signIn: _s, ...copy } = row;
  return copy;
}

/**
 * Security review S6 — the lists that are nobody's to read any more go: a day that is over, a branch this login no longer has, another
 * sign-in's. Run as the till starts and at every renewal, not only when a list is read: a branch never opened again keeps nothing.
 */
export async function sweepBookings(): Promise<void> {
  const signIn = readLocal(SIGN_IN);
  const at = Math.max(Date.now(), newestTime());
  await run('readwrite', async (store) => {
    const login = await done<LoginRow | undefined>(store('login').get('now'));
    const s = login?.signIn === signIn ? login?.session : undefined;
    // Only a branch it knows is not this login's goes: with its branches unknown (an older session), a list of the same sign-in stays.
    const mine = s?.branches ? new Set([...s.branches.map((b) => b.id), ...(s.heldTo ? [s.heldTo] : [])]) : null;
    const rows = await done<BookingsRow[]>(store('bookings').getAll());
    for (const r of rows) if (!signIn || r.signIn !== signIn || r.endsAt <= at || (mine && !mine.has(r.branch))) await done(store('bookings').delete(r.branch));
  }).catch(() => undefined);
}

/**
 * Asks for the day's bookings and keeps them, for the sign-in whose copy this is. A login the server does not show them to keeps none.
 * Never throws: with no answer the list before stays, with its own time.
 */
export async function renewBookings(branch: string): Promise<'kept' | 'none' | 'later'> {
  if (over || signOutOwed()) return 'later';
  const before = readLocal(SIGN_IN);
  if (!before) return 'later';
  bookingsAsked.set(branch, Date.now());
  await sweepBookings();
  let list: TillBookings;
  try {
    // Security S2 — which till read it: a booking closed before this read is not reopened by a payment this till takes after it.
    list = await api.tillBookings(branch, madeDeviceKey() ?? undefined);
  } catch {
    return 'later';
  }
  try {
    return await run('readwrite', async (store) => {
      if (over || readLocal(SIGN_IN) !== before) return 'later' as const;
      const login = await done<LoginRow | undefined>(store('login').get('now'));
      const s = login?.session;
      const ours = login?.signIn === before && list.of !== undefined && list.of.user === s?.userId && list.of.tenant === s?.tenantId && list.of.branch === branch && list.of.rights === s?.rights;
      if (!ours || !list.shown || !list.day || !list.endsAt) {
        await done(store('bookings').delete(branch));
        return 'none' as const;
      }
      await done(store('bookings').put({ branch, day: list.day, endsAt: Date.parse(list.endsAt), ...(list.zone ? { zone: list.zone } : {}), at: Date.parse(list.at), bookings: list.bookings, signIn: before } satisfies BookingsRow));
      return 'kept' as const;
    });
  } catch {
    return 'later';
  }
}
