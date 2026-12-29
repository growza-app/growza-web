import { offlineTokenOf, problemOf, readOldBills, readRow, sameBill, TOKEN_MAX, type BillRow, type KeptBill, type NewBill, type StoredBill } from './offline-bill-check';

/**
 * Jira GRW-796 — the bills this device keeps while there is no internet, one record each, in IndexedDB.
 *
 * The only file that opens the store. They were one text in `localStorage`, written whole from each tab's own copy: two tabs
 * erased each other's bills, and a full phone said "kept" of a bill that was only in memory.
 *
 * A bill is kept when it was written in one transaction with its token AND read back; anything less is `write_failed`, with no
 * token used. Nothing here throws a bill's content into the console.
 *
 * Fix forward only: an older dashboard cannot read this store, so going back to one hides the bills that wait.
 */

/**
 * L2 (owner, 2026-11-17) — an order the till kept as "A05" that the server already had under another number: the request
 * reached the server, its answer never came back, and the till kept the order offline. The guest holds A05; the kitchen
 * and Orders say #12. The till says so until someone taps OK, with the slip to print again.
 */
export interface RenumberedOrder {
  id: string;
  branch: string;
  was: string;
  now: string;
  saleId: string;
}

/** `changed` — this very bill is kept already, and this one differs from it: a bill on Hold opened in two tabs. */
export type KeepResult = { ok: true; tokenNo: number; token: string } | { ok: false; why: 'write_failed' | 'invalid' | 'tokens_used' | 'changed' };

export interface BillList {
  bills: StoredBill[];
  /** Only how many, and whose: what they hold is for support (Jira GRW-798). */
  damaged: Array<{ branch: string | null }>;
  notices: RenumberedOrder[];
  problem: 'storage' | null;
}

const DB = 'growza-till';
const VERSION = 1;
const OLD_BILLS = 'growza.till.offline.v1';
const OLD_NOTICES = 'growza.till.renumbered.v1';
const COUNT = 'growza.till.count.';
const LASTING = 'growza.till.lasting';
const OPEN_LIMIT_MS = 3_000;
const TX_LIMIT_MS = 5_000;
const LOW_SPACE_BYTES = 5 * 1024 * 1024;
const DAY_MS = 86_400_000;

export function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeLocal(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- the database */

let opening: Promise<IDBDatabase> | null = null;

function connect(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const ask = indexedDB.open(DB, version);
    ask.onupgradeneeded = () => {
      const db = ask.result;
      db.createObjectStore('bills', { keyPath: 'id' });
      db.createObjectStore('counters', { keyPath: ['branch', 'day', 'letter'] });
      db.createObjectStore('damaged', { keyPath: 'key', autoIncrement: true });
      // The ids sent or taken off: a tab still open from before the update writes its old list again, and they must not come back.
      db.createObjectStore('gone', { keyPath: 'id' });
      db.createObjectStore('notices', { keyPath: 'id' });
    };
    ask.onerror = () => reject(ask.error);
    ask.onsuccess = () => {
      const db = ask.result;
      // A newer app wants to change the store, or the browser closed it: the next call opens it again.
      const lose = () => {
        db.close();
        opening = null;
      };
      db.onversionchange = lose;
      db.onclose = lose;
      resolve(db);
    };
  });
}

function open(): Promise<IDBDatabase> {
  // A newer app has been here: its store is opened as it is.
  opening ??= connect(VERSION).catch((e: unknown) => {
    if ((e as DOMException | null)?.name === 'VersionError') return connect();
    throw e;
  });
  return within(opening, OPEN_LIMIT_MS).catch((e: unknown) => {
    opening = null;
    throw e;
  });
}

function within<T>(work: Promise<T>, ms: number, giveUp?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      giveUp?.();
      reject(new Error('The store did not answer'));
    }, ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

type Store = 'bills' | 'counters' | 'damaged' | 'gone' | 'notices';

/** One transaction: all of `work` is written, or none of it. `work` waits for nothing but the store. */
async function run<T>(stores: Store[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const start = async () => (await open()).transaction(stores, mode, { durability: 'strict' });
  const tx = await start().catch((e: unknown) => {
    if ((e as DOMException | null)?.name !== 'InvalidStateError') throw e;
    opening = null; // the browser closed the connection while the page slept
    return start();
  });
  const undo = () => {
    try {
      tx.abort();
    } catch {
      // Already over.
    }
  };
  // "Full" often comes with the commit, not with the write: only `oncomplete` says that it is stored.
  const stored = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Not stored'));
  });
  const both = Promise.all([
    work(tx).catch((e: unknown) => {
      undo();
      throw e;
    }),
    stored,
  ]);
  return within(both, TX_LIMIT_MS, undo).then(
    ([out]) => out,
    (e: unknown) => {
      opening = null; // a connection that failed once is not trusted with the next bill
      throw e;
    },
  );
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const get = <T>(tx: IDBTransaction, store: Store, key: IDBValidKey) => done<T | undefined>(tx.objectStore(store).get(key));
const all = <T>(tx: IDBTransaction, store: Store) => done<T[]>(tx.objectStore(store).getAll());
const put = (tx: IDBTransaction, store: Store, value: unknown) => done(tx.objectStore(store).put(value));
const drop = (tx: IDBTransaction, store: Store, key: IDBValidKey) => done(tx.objectStore(store).delete(key));

/* ---------------------------------------------------------------- every tab */

/** A bill the server has taken, told to the tab whose paid screen may still show it. */
export interface SentBill {
  id: string;
  answer: unknown;
}
const watchers = new Set<(sent: SentBill | null) => void>();
let channel: BroadcastChannel | null = null;
const tell = (sent: SentBill | null) => watchers.forEach((w) => w(sent));
function announce(sent: SentBill | null = null): void {
  tell(sent);
  try {
    channel?.postMessage(sent);
  } catch {
    // The other tabs read again when they are shown.
  }
}

/** FR-5 — called on every change, in this tab or another, and when the page is shown again. For as long as the page lives. */
export function watch(cb: (sent: SentBill | null) => void): void {
  watchers.add(cb);
  if (watchers.size > 1) return;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DB);
    channel.onmessage = (e: MessageEvent<SentBill | null>) => tell(e.data);
  }
  const again = () => void moveOldBills().then(() => tell(null));
  // A tab from before the update writes the old list again.
  window.addEventListener('storage', (e) => {
    if (e.key === OLD_BILLS && e.newValue !== null) again();
  });
  window.addEventListener('pageshow', again);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') again();
  });
}

/* ---------------------------------------------------------------- keep */

interface Counter {
  branch: string;
  day: string;
  letter: string;
  n: number;
}
const TOKENS_USED = 'tokens_used';
const oldCountKey = (branch: string, day: string) => `${COUNT}${branch}.${day}`;

/** FR-4 — the till's next count for the day, taken in the transaction that writes its bill. `floor`: what the count was before this store. */
export async function nextToken(tx: IDBTransaction, at: { branch: string; day: string; letter: string; floor: number }): Promise<number> {
  const { floor, ...key } = at;
  const had = await get<Counter>(tx, 'counters', [at.branch, at.day, at.letter]);
  const n = Math.max(had?.n ?? 0, floor) + 1;
  if (n > TOKEN_MAX) throw new Error(TOKENS_USED);
  await put(tx, 'counters', { ...key, n } satisfies Counter);
  return n;
}

/** Written by a try that could not be read back, nor taken off again: nobody was told that it is kept, so the next try may replace it. */
const unsure = new Set<string>();

/** Takes off exactly what this try wrote, with its token, if it is there. */
async function takeBack(row: BillRow, letter: string): Promise<void> {
  unsure.add(row.id);
  await run(['bills', 'counters'], 'readwrite', async (tx) => {
    if ((await get<BillRow>(tx, 'bills', row.id))?.json !== row.json) return;
    await drop(tx, 'bills', row.id);
    const count = await get<Counter>(tx, 'counters', [row.branch, row.day!, letter]);
    if (count?.n === row.tokenNo) await put(tx, 'counters', { ...count, n: count!.n - 1 });
  });
  unsure.delete(row.id);
}

/**
 * Keep a bill taken with no internet. `ok` only when it was read back from the store; else it is not kept and no token is used.
 * The same bill again is the bill it was, under its token. Never throws: the till reads a TypeError as "no internet".
 */
export async function keep(bill: NewBill): Promise<KeepResult> {
  const problem = problemOf(bill);
  if (problem) {
    console.error(`offline-bill invalid: ${problem}`);
    return { ok: false, why: 'invalid' };
  }
  const { id, bodyFor, ...what } = bill;
  const { branch, day, letter } = bill;
  const count = Number(readLocal(oldCountKey(branch, day)) ?? 0);
  const floor = Number.isInteger(count) && count > 0 ? count : 0;
  const from = performance.now();
  let row: BillRow | undefined;
  let at: { tokenNo: number; token: string } | null;
  try {
    at = await run(['bills', 'counters'], 'readwrite', async (tx) => {
      const had = await get<BillRow>(tx, 'bills', id);
      if (had && sameBill(had.json, bill)) return { tokenNo: had.tokenNo ?? 0, token: had.token };
      if (had && !unsure.has(id)) return null;
      const tokenNo = had?.tokenNo ?? (await nextToken(tx, { branch, day, letter, floor }));
      const kept: KeptBill = { v: 1, app: process.env.APP_VERSION ?? 'dev', ...what, tokenNo, body: bodyFor(tokenNo) };
      row = {
        id, tenantId: bill.tenantId, branch, day, tokenNo, token: offlineTokenOf(letter, tokenNo), takenAt: bill.takenAt, totalMinor: bill.totalMinor,
        state: 'waiting', json: JSON.stringify(kept),
      };
      await put(tx, 'bills', row);
      return { tokenNo, token: row.token };
    });
    if (!at) return { ok: false, why: 'changed' };
    // FR-2 — read back, in a transaction of its own. Another tab may have sent it by now: then it is in `gone`.
    const { token } = at;
    const there = await run(['bills', 'gone'], 'readonly', async (tx) => {
      const found = await get<BillRow>(tx, 'bills', id);
      return found ? found.token === token && (row ? found.json === row.json : readRow(found) !== null) : Boolean(await get(tx, 'gone', id));
    });
    if (!there) throw new Error('Not read back');
  } catch (e) {
    if (e instanceof Error && e.message === TOKENS_USED) return { ok: false, why: 'tokens_used' };
    if (row) await takeBack(row, letter).catch(() => undefined);
    return { ok: false, why: 'write_failed' };
  }
  unsure.delete(id);
  // A tab from before the update counts on from here.
  if (row) writeLocal(oldCountKey(branch, day), String(Math.max(floor, at.tokenNo)));
  announce();
  try {
    performance.measure('offline-bill-keep', { start: from }); // under 100 ms with 200 bills waiting (Playwright reads it)
  } catch {
    // An old browser cannot measure; the bill is kept.
  }
  return { ok: true, ...at };
}

/* ---------------------------------------------------------------- read, and what becomes of a bill */

/** Everything this device holds. A record that cannot be read is set aside with its text, and the rest is listed (FR-9). */
export async function list(): Promise<BillList> {
  try {
    const { rows, damaged, notices } = await run(['bills', 'damaged', 'notices'], 'readonly', async (tx) => {
      const [bills, aside, said] = await Promise.all([all<BillRow>(tx, 'bills'), all<{ branch: string | null }>(tx, 'damaged'), all<RenumberedOrder>(tx, 'notices')]);
      return { rows: bills, damaged: aside.map((d) => ({ branch: d.branch })), notices: said };
    });
    const bills: StoredBill[] = [];
    for (const row of rows) {
      const bill = readRow(row);
      if (bill) bills.push(bill);
      else {
        const branch = typeof row.branch === 'string' ? row.branch : null;
        damaged.push({ branch });
        // Counted even when it cannot be moved: it stays where it is.
        await run(['bills', 'damaged'], 'readwrite', async (tx) => {
          const found = await get(tx, 'bills', row.id);
          if (!found || readRow(found)) return; // another tab was first
          await put(tx, 'damaged', { raw: JSON.stringify(found), branch, foundAt: new Date().toISOString(), from: 'store' });
          await drop(tx, 'bills', row.id);
        }).catch(() => undefined);
      }
    }
    return { bills, damaged, notices, problem: null };
  } catch {
    return { bills: [], damaged: [], notices: [], problem: 'storage' };
  }
}

/** The server has the bill: it leaves the device (BR-1). `notice` when it goes by another number there than on the guest's slip. */
export async function markSent(id: string, answer: unknown, notice?: RenumberedOrder): Promise<void> {
  await run(['bills', 'gone', 'notices'], 'readwrite', async (tx) => {
    await put(tx, 'gone', { id, at: Date.now() });
    await drop(tx, 'bills', id);
    if (notice) await put(tx, 'notices', notice);
  });
  announce({ id, answer });
}

/** Its state, and nothing else of it. Not of a bill that is gone: another tab may have sent it. */
async function setState(id: string, state: Pick<BillRow, 'state' | 'reason' | 'code'>): Promise<void> {
  await run(['bills'], 'readwrite', async (tx) => {
    const had = await get<BillRow>(tx, 'bills', id);
    if (!had) return;
    const { reason: _reason, code: _code, ...row } = had;
    await put(tx, 'bills', { ...row, ...state });
  });
  announce();
}
export const markRefused = (id: string, reason: string, code?: string): Promise<void> => setState(id, { state: 'refused', reason, ...(code ? { code } : {}) });
/** Retry one the server refused: back in line. */
export const markWaiting = (id: string): Promise<void> => setState(id, { state: 'waiting' });

/**
 * L3 (owner, 2026-11-17) — an order the server refused for good (Retry only brings the same answer) is taken off this
 * device, so it can be billed again as it should be. Only a refused one: an order still waiting to send is never dropped.
 */
export async function removeRefused(id: string): Promise<void> {
  await run(['bills', 'gone'], 'readwrite', async (tx) => {
    if ((await get<BillRow>(tx, 'bills', id))?.state !== 'refused') return;
    await put(tx, 'gone', { id, at: Date.now() });
    await drop(tx, 'bills', id);
  });
  announce();
}

export async function dismissNotice(id: string): Promise<void> {
  await run(['notices'], 'readwrite', (tx) => drop(tx, 'notices', id));
  announce();
}

/* ---------------------------------------------------------------- the old store */

/**
 * FR-6 — the bills that waited in `localStorage` when this version came, moved. The old key goes only when every one was read
 * back here and no older tab has written it since; a crash before that and the next try finds each by its id. Never throws.
 */
export async function moveOldBills(): Promise<void> {
  await moveOldNotices().catch(() => undefined);
  for (let tries = 0; tries < 3; tries += 1) {
    const raw = readLocal(OLD_BILLS);
    if (!raw) return;
    const { rows, damaged } = readOldBills(raw);
    try {
      const added = await run(['bills', 'gone', 'damaged'], 'readwrite', async (tx) => {
        const texts = new Set((await all<{ raw: string }>(tx, 'damaged')).map((d) => d.raw));
        for (const d of damaged) {
          if (!texts.has(d.raw)) await put(tx, 'damaged', { ...d, foundAt: new Date().toISOString(), from: OLD_BILLS });
          texts.add(d.raw);
        }
        const mine = new Map<string, string>();
        for (const row of rows) {
          if ((await get(tx, 'bills', row.id)) || (await get(tx, 'gone', row.id))) continue;
          await put(tx, 'bills', row);
          mine.set(row.id, row.json);
        }
        return mine;
      });
      const there = await run(['bills', 'gone', 'damaged'], 'readonly', async (tx) => {
        const texts = new Set((await all<{ raw: string }>(tx, 'damaged')).map((d) => d.raw));
        if (!damaged.every((d) => texts.has(d.raw))) return false;
        for (const { id } of rows) {
          if (await get(tx, 'gone', id)) continue;
          const found = await get<BillRow>(tx, 'bills', id);
          if (!found || (added.has(id) && found.json !== added.get(id))) return false;
        }
        return true;
      });
      if (added.size > 0 || damaged.length > 0) announce();
      if (!there) return;
      if (readLocal(OLD_BILLS) === raw) {
        writeLocal(OLD_BILLS, null);
        return;
      }
    } catch {
      return; // the old key is as it was
    }
  }
}

async function moveOldNotices(): Promise<void> {
  const raw = readLocal(OLD_NOTICES);
  if (raw === null) return;
  let old: unknown = null;
  try {
    old = JSON.parse(raw);
  } catch {
    // Only words on the bar: the order itself is on the server.
  }
  const notices = (Array.isArray(old) ? (old as RenumberedOrder[]) : []).filter((r) => r && typeof r.id === 'string' && typeof r.now === 'string');
  await run(['notices'], 'readwrite', async (tx) => {
    for (const n of notices) await put(tx, 'notices', n);
  });
  if (readLocal(OLD_NOTICES) === raw) writeLocal(OLD_NOTICES, null);
}

/* ---------------------------------------------------------------- the device */

/** BR-4 — day counters older than 8 days, in both places, and the ids an old tab could bring back, after 30. A day whose bill still waits stays. */
export async function tidy(now: Date = new Date()): Promise<void> {
  const oldest = new Intl.DateTimeFormat('en-CA').format(new Date(now.getTime() - 8 * DAY_MS));
  await run(['bills', 'counters', 'gone'], 'readwrite', async (tx) => {
    const waits = new Set((await all<BillRow>(tx, 'bills')).map((b) => `${b.branch}.${b.day}`));
    for (const c of await all<Counter>(tx, 'counters')) {
      if (c.day < oldest && !waits.has(`${c.branch}.${c.day}`)) await drop(tx, 'counters', [c.branch, c.day, c.letter]);
    }
    for (const g of await all<{ id: string; at: number }>(tx, 'gone')) if (now.getTime() - g.at > 30 * DAY_MS) await drop(tx, 'gone', g.id);
  }).catch(() => undefined);
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? '');
    for (const key of keys) if (key.startsWith(COUNT) && key.slice(-10) < oldest) window.localStorage.removeItem(key);
  } catch {
    // Storage is blocked: there is nothing to tidy.
  }
}

let asked = false;
/** FR-7 — ask the browser not to clear what this till keeps, once it has its letter, and remember its answer. */
export async function askToLast(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    const lasts = (await navigator.storage.persisted()) || (await navigator.storage.persist());
    writeLocal(LASTING, lasts ? 'yes' : 'no');
  } catch {
    // A browser that cannot be asked.
  }
}

const installed = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** FR-8 — under 5 MB free; and whether the browser said that it may clear what waits (never of the app on the home screen). */
export async function health(): Promise<{ lowSpace: boolean; mayClear: boolean }> {
  let lowSpace = false;
  try {
    const { quota, usage } = await navigator.storage.estimate();
    lowSpace = quota !== undefined && quota - (usage ?? 0) < LOW_SPACE_BYTES;
  } catch {
    // Unknown is not low.
  }
  return { lowSpace, mayClear: readLocal(LASTING) === 'no' && !installed() };
}
