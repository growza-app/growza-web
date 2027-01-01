import { slipsPending, type SlipSent } from './print/offline-slips';
import { businessOf, offlineTokenOf, problemOf, readOldBills, readRow, sameBill, TOKEN_MAX, unsaid, type BillRow, type Damaged, type KeptBill, type NewBill, type StoredBill } from './offline-bill-check';

/**
 * Jira GRW-796 — the bills this device keeps while there is no internet, one record each, in IndexedDB.
 *
 * The only file that opens the store. They were one text in `localStorage`, written whole from each tab's own copy: two tabs
 * erased each other's bills, and a full phone said "kept" of a bill that was only in memory.
 *
 * A bill is kept when it was written in one transaction with its token AND read back; anything less is `write_failed`, with no
 * token used. Nothing here throws a bill's content into the console.
 *
 * What the store cannot take now (a full phone) waits in this tab and is written later (`catchUp`): the server's answers (`owed`),
 * tries that may have landed after the till said no (`unsaved`), and the old list, whose bills are shown and sent from where they are.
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
  tenantId?: string | null;
  branch: string;
  was: string;
  now: string;
  saleId: string;
  /** Jira GRW-797 (AC-8) — and changed on Orders since: "already saved as No. …, do not bill it again". */
  saved?: true;
  /** Jira GRW-798 — no number: it was removed there, by whom, and has left this device. */
  removed?: { name: string | null; owner: boolean };
}

/** `changed` — this very bill is kept already, and this one differs from it: a bill on Hold opened in two tabs. */
export type KeepResult = { ok: true; tokenNo: number; token: string } | { ok: false; why: 'write_failed' | 'invalid' | 'tokens_used' } | { ok: false; why: 'changed'; token: string };

export interface BillList {
  bills: StoredBill[];
  /** Only how many, and whose. `toGive` (Jira GRW-798): the server does not have its text yet. */
  damaged: Array<{ branch: string | null; tenantId?: string; toGive?: true }>;
  notices: RenumberedOrder[];
  problem: 'storage' | null;
  /** The old list could not be moved: its bills are listed from there, and sent. */
  unmoved: boolean;
  /** Something is still to be written: `catchUp` again. */
  again: boolean;
}

const DB = 'growza-till';
/** 2 (Jira GRW-797): `sender` — who sends now, and what the browser may send with the app closed (`public/sw.js` reads it by these names). */
const VERSION = 2;
const OLD_BILLS = 'growza.till.offline.v1';
const OLD_NOTICES = 'growza.till.renumbered.v1';
const COUNT = 'growza.till.count.';
const UNSAVED = 'growza.till.unsaved';
const LASTING = 'growza.till.lasting';
const OPEN_LIMIT_MS = 3_000;
const TX_LIMIT_MS = 5_000;
export const LOW_SPACE_BYTES = 5 * 1024 * 1024;
const DAY_MS = 86_400_000;

const DEVICE_KEY = 'growza.till.device';
/** This browser's till id. Made once; it names the till, it authorises nothing. */
export function deviceKey(): string | null {
  const had = readLocal(DEVICE_KEY);
  if (had) return had;
  const made = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
  if (!made || !writeLocal(DEVICE_KEY, made)) return null;
  return made;
}

/**
 * Jira GRW-807 (security re-probe N4) — the secret the server gave this browser, the till, once, with its letter. A key given with it is
 * made on the till itself: only such a key makes a login one of this till's own for the room. Kept beside the till's id.
 */
const DEVICE_PROOF = 'growza.till.proof';
export const deviceProof = (): string | null => readLocal(DEVICE_PROOF);
export const keepDeviceProof = (proof: string | undefined): void => {
  if (proof) writeLocal(DEVICE_PROOF, proof);
};

/** Jira GRW-799 — the id of a browser that is a till already, or null. A page that is no till must not make one: a copied session would share it. */
export const madeDeviceKey = (): string | null => readLocal(DEVICE_KEY);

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
    ask.onupgradeneeded = (e) => {
      const db = ask.result;
      if (e.oldVersion < 1) {
        db.createObjectStore('bills', { keyPath: 'id' });
        db.createObjectStore('counters', { keyPath: ['branch', 'day', 'letter'] });
        db.createObjectStore('damaged', { keyPath: 'key', autoIncrement: true });
        // The ids sent or taken off: a tab still open from before the update writes its old list again, and they must not come back.
        db.createObjectStore('gone', { keyPath: 'id' });
        db.createObjectStore('notices', { keyPath: 'id' });
      }
      if (e.oldVersion < 2) db.createObjectStore('sender', { keyPath: 'id' });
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

type Store = 'bills' | 'counters' | 'damaged' | 'gone' | 'notices' | 'sender';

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
/** `all_sent` (Jira GRW-797, FR-10) — a round of sending is over and nothing is left to send now: the open pages read their figures once. */
/** `signed_out` — another tab ended this device's session: this one does not hand its bills to the service worker again. */
export type Told = SentBill | 'all_sent' | 'signed_out' | null;
const watchers = new Set<(told: Told) => void>();
let channel: BroadcastChannel | null = null;
const tell = (sent: Told) => watchers.forEach((w) => w(sent));
export function announce(sent: Told = null): void {
  tell(sent);
  try {
    channel?.postMessage(sent);
  } catch {
    // The other tabs read again when they are shown.
  }
}

/** FR-5 — called on every change, in this tab or another, and when the page is shown again. For as long as the page lives. */
export function watch(cb: (told: Told) => void): void {
  watchers.add(cb);
  if (watchers.size > 1) return;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DB);
    channel.onmessage = (e: MessageEvent<Told>) => {
      if (e.data === 'signed_out') signedOut = true;
      tell(e.data);
    };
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

/**
 * Writes that failed and may still land: the till said "could not save", so they are taken off before anything is sent, and are never
 * listed. Each is one WRITE, by its own id, not one bill: tapped again the bill is written anew, and no tab's older mark fits it.
 * In `localStorage` too, for a reload.
 */
const unsaved = new Set<string>();
const tryOf = (b: { id: string; write?: string }) => `${b.id} ${b.write}`;
function readUnsaved(): Set<string> {
  return new Set([...unsaved, ...(readLocal(UNSAVED) ?? '').split('\n').filter(Boolean)]);
}
function setUnsaved(change: (tries: Set<string>) => void): void {
  const tries = readUnsaved();
  change(tries);
  unsaved.clear();
  for (const t of tries) unsaved.add(t);
  writeLocal(UNSAVED, tries.size > 0 ? [...tries].join('\n') : null);
}

/** Takes off what a failed try wrote, with its token, if it is there. */
async function takeBack(): Promise<void> {
  const tries = [...readUnsaved()];
  if (tries.length === 0) return;
  await run(['bills', 'counters'], 'readwrite', async (tx) => {
    for (const t of tries) {
      const had = await get<BillRow>(tx, 'bills', t.slice(0, t.lastIndexOf(' ')));
      if (!had || tryOf(had) !== t) continue;
      await drop(tx, 'bills', had.id);
      const count = await get<Counter>(tx, 'counters', [had.branch, had.day ?? '', had.token.replace(/\d+$/, '')]);
      if (count && count.n === had.tokenNo) await put(tx, 'counters', { ...count, n: count.n - 1 });
    }
  });
  setUnsaved((all) => tries.forEach((t) => all.delete(t)));
}

/**
 * Keep a bill taken with no internet. `ok` only when it was read back from the store; else it is not kept and no token is used.
 * The same bill again is the bill it was, under its token. Never throws: the till reads a TypeError as "no internet".
 */
/**
 * `hold.slipsMs` (Jira GRW-808 review #4): its kitchen slips are printing — it is not sent for that long, or until `noteSlips` has every
 * slip's outcome, whichever is first. Both senders (this page and the service worker) wait for a bill's `nextAt`.
 */
export async function keep(bill: NewBill, hold: { slipsMs?: number } = {}): Promise<KeepResult> {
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
  const failed = readUnsaved();
  owed.delete(id);
  /** Kept before, as far as this tab knows: then a failure now takes nothing off. */
  let before = false;
  let row: BillRow | undefined;
  let at: { tokenNo: number; token: string; changed: boolean };
  try {
    at = await run(['bills', 'counters'], 'readwrite', async (tx) => {
      const had = await get<BillRow>(tx, 'bills', id);
      const same = had !== undefined && sameBill(had.json, bill);
      before = had !== undefined && !failed.has(tryOf(had));
      if (had && (same || before)) {
        // As it was, by a write of its own: another tab may hold the last one as failed, and would take it off.
        row = { ...had, write: crypto.randomUUID() };
        await put(tx, 'bills', row);
        return { tokenNo: had.tokenNo ?? 0, token: had.token, changed: !same };
      }
      const tokenNo = had?.tokenNo ?? (await nextToken(tx, { branch, day, letter, floor }));
      const kept: KeptBill = { v: 1, app: process.env.APP_VERSION ?? 'dev', ...what, tokenNo, body: bodyFor(tokenNo) };
      row = {
        id, tenantId: bill.tenantId, branch, day, tokenNo, token: offlineTokenOf(letter, tokenNo), takenAt: bill.takenAt, totalMinor: bill.totalMinor,
        state: 'waiting', write: crypto.randomUUID(), json: JSON.stringify(kept),
        ...(hold.slipsMs ? { nextAt: Date.now() + hold.slipsMs } : {}),
      };
      await put(tx, 'bills', row);
      return { tokenNo, token: row.token, changed: false };
    });
    // FR-2 — read back, in a transaction of its own. Another tab may have sent it by now: then it is in `gone`.
    const { token } = at;
    const there = await run(['bills', 'gone'], 'readonly', async (tx) => {
      const found = await get<BillRow>(tx, 'bills', id);
      return found ? found.token === token && found.json === row?.json : Boolean(await get(tx, 'gone', id));
    });
    if (!there) throw new Error('Not read back');
  } catch (e) {
    if (row && !before) {
      const mine = tryOf(row);
      setUnsaved((all) => all.add(mine));
    }
    if (e instanceof Error && e.message === TOKENS_USED) return { ok: false, why: 'tokens_used' };
    await takeBack().catch(() => undefined);
    return { ok: false, why: 'write_failed' };
  }
  // A tab from before the update counts on from here.
  if (row?.day === day) writeLocal(oldCountKey(branch, day), String(Math.max(floor, at.tokenNo)));
  announce();
  try {
    performance.measure('offline-bill-keep', { start: from }); // under 100 ms with 200 bills waiting (Playwright reads it)
  } catch {
    // An old browser cannot measure; the bill is kept.
  }
  return at.changed ? { ok: false, why: 'changed', token: at.token } : { ok: true, tokenNo: at.tokenNo, token: at.token };
}

/**
 * Jira GRW-808 (FR-4, FR-5) — what became of the bill's kitchen slips, put in its body before it is sent (`offline.slips`): printed and
 * when, or the kitchen did not get it. Outside the signature and outside `sameBill` (both leave `offline` out). A bill already sent keeps
 * what the server was told: its lines went to the kitchen's screen as not printed. Never throws; false when not written.
 */
export async function noteSlips(id: string, slips: readonly SlipSent[]): Promise<boolean> {
  try {
    return await run(['bills'], 'readwrite', async (tx) => {
      const had = await get<BillRow>(tx, 'bills', id);
      if (!had || had.state !== 'waiting') return false;
      const kept = JSON.parse(had.json) as KeptBill;
      if (!kept.body.offline) return false;
      const json = JSON.stringify({ ...kept, body: { ...kept.body, offline: { ...kept.body.offline, slips } } });
      // Review #4 — every slip told: the wait for them ends (a bill that failed to send keeps its own next try).
      const { nextAt: _held, ...free } = had;
      await put(tx, 'bills', slipsPending(slips) || had.tries ? { ...had, json } : { ...free, json });
      return true;
    }).then((written) => {
      if (written && !slipsPending(slips)) announce();
      return written;
    });
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- read, and what becomes of a bill */

/** `key`: the store has it. `given`: and so has the server. */
type DamagedRow = Damaged & { key?: number; sendAs?: string; given?: true; tries?: number; nextAt?: number };

/** The store as it was last read: shown on when it cannot be read now. */
let last = { bills: [] as StoredBill[], damaged: [] as DamagedRow[], notices: [] as RenumberedOrder[], gone: new Set<string>() };

async function readStore(): Promise<typeof last> {
  const [rows, damaged, notices, gone] = await run(['bills', 'damaged', 'notices', 'gone'], 'readonly', (tx) =>
    Promise.all([all<BillRow>(tx, 'bills'), all<DamagedRow>(tx, 'damaged'), all<RenumberedOrder>(tx, 'notices'), all<{ id: string }>(tx, 'gone')]),
  );
  const bills: StoredBill[] = [];
  for (const row of rows) {
    const bill = readRow(row);
    if (bill) bills.push(bill);
    else {
      const aside = { raw: JSON.stringify(row), branch: typeof row.branch === 'string' ? row.branch : null };
      damaged.push(aside);
      // Counted even when it cannot be moved: it stays where it is.
      await run(['bills', 'damaged'], 'readwrite', async (tx) => {
        const found = await get(tx, 'bills', row.id);
        if (!found || readRow(found)) return; // another tab was first
        await put(tx, 'damaged', { ...aside, foundAt: new Date().toISOString(), from: 'store' });
        await drop(tx, 'bills', row.id);
      }).catch(() => undefined);
    }
  }
  return { bills, damaged, notices, gone: new Set(gone.map((g) => g.id)) };
}

const oldRow = (id: string): BillRow | undefined => readOldBills(readLocal(OLD_BILLS) ?? '[]').rows.find((r) => r.id === id);

/** Everything this device holds. A record that cannot be read is set aside with its text, and the rest is listed (FR-9). */
export async function list(): Promise<BillList> {
  let problem: BillList['problem'] = null;
  try {
    last = await readStore();
  } catch {
    problem = 'storage';
  }
  const raw = readLocal(OLD_BILLS);
  const old = raw ? readOldBills(raw) : { rows: [], damaged: [] };
  const stored = new Set([...last.bills.map((b) => b.id), ...last.gone]);
  const aside = new Set(last.damaged.map((d) => d.raw));
  const tries = readUnsaved();
  const all = [...last.bills, ...old.rows.filter((r) => !stored.has(r.id)).map((r) => readRow(r)!)];
  const said = [...owed.values()].flatMap((m) => (m.state === 'sent' && m.notice ? [m.notice] : []));
  return {
    bills: all.flatMap((b) => (tries.has(tryOf(b)) ? [] : (asAnswered(b) ?? []))),
    damaged: [...last.damaged, ...old.damaged.filter((d) => !aside.has(d.raw))].map((d: DamagedRow) => {
      const tenantId = businessOf(d);
      return { branch: d.branch, ...(tenantId ? { tenantId } : {}), ...(!d.given && d.branch && last.damaged.includes(d) ? { toGive: true as const } : {}) };
    }),
    notices: [...last.notices.filter((n) => !said.some((s) => s.id === n.id)), ...said],
    problem,
    unmoved: Boolean(raw) && moveFailed,
    again: problem !== null || Boolean(raw) || owed.size > 0 || tries.size > 0,
  };
}

const BRANCH_NAME = 'growza.till.branch.';
/**
 * FR-7 — the name of a branch whose bills wait here: a login of another branch is told whose they are. QA, 30 Dec 2026 — "Main Road" stayed on
 * the phone after signing out, so it is here only as long as one of them is.
 */
export const branchName = (branch: string): string | null => readLocal(BRANCH_NAME + branch);
export const keepBranchName = (branch: string, name: string): boolean => writeLocal(BRANCH_NAME + branch, name);
export function dropBranchNames({ bills, problem }: Pick<BillList, 'bills' | 'problem'>): void {
  if (problem) return; // nobody knows what waits
  const waiting = new Set(bills.map((b) => BRANCH_NAME + b.branch));
  try {
    const { localStorage: kept } = window;
    const keys = Array.from({ length: kept.length }, (_, i) => kept.key(i)!);
    for (const key of keys) if (key.startsWith(BRANCH_NAME) && !waiting.has(key)) kept.removeItem(key);
  } catch {
    // Storage is blocked: no name was kept.
  }
}

/** The bill as it is now, read just before it is sent: another tab may have sent or removed it. Null: not to be sent. */
export async function stillWaiting(id: string): Promise<StoredBill | null> {
  let row: BillRow | undefined;
  try {
    row = await run(['bills', 'gone'], 'readonly', async (tx) => (await get<BillRow>(tx, 'bills', id)) ?? ((await get(tx, 'gone', id)) ? undefined : oldRow(id)));
  } catch {
    row = oldRow(id); // the store cannot be read; a bill of the old list is sent from there
  }
  const bill = row ? readRow(row) : null;
  if (!bill || readUnsaved().has(tryOf(bill))) return null;
  const now = asAnswered(bill);
  return now?.state === 'waiting' && !now.newer ? now : null;
}

/** What the server, or the cashier, said of a bill. `owed` until the store has it: this tab goes by it, and does not send the bill again. */
type Mark = { state: 'sent'; answer: unknown; notice?: RenumberedOrder } | { state: 'refused'; reason: string; code?: string; savedAs?: string; givenBy?: string } | { state: 'waiting'; tries?: number; nextAt?: number; reason?: string };
const owed = new Map<string, Mark>();

/** The bill with what is owed to it; null when it is sent. */
function asAnswered(bill: StoredBill): StoredBill | null {
  const m = owed.get(bill.id);
  if (!m) return bill;
  if (m.state === 'sent') return null;
  return { ...unsaid(bill), ...m } as StoredBill;
}

/** Changes, or with null takes out, one bill of the old list. The other entries stay as they are, also those that cannot be read. */
function changeOld(id: string, change: ((entry: Record<string, unknown>) => Record<string, unknown>) | null): boolean {
  if (!oldRow(id)) return true;
  const entries = JSON.parse(readLocal(OLD_BILLS)!) as Array<Record<string, unknown> | null>;
  const next = change ? entries.map((e) => (e?.id === id ? change(e) : e)) : entries.filter((e) => e?.id !== id);
  return writeLocal(OLD_BILLS, next.length > 0 ? JSON.stringify(next) : null);
}

async function write(id: string, m: Mark): Promise<void> {
  if (m.state === 'sent') {
    changeOld(id, null);
    await run(['bills', 'gone', 'notices'], 'readwrite', async (tx) => {
      const had = await get<BillRow>(tx, 'bills', id);
      if (owed.get(id) !== m) return; // kept again meanwhile
      await drop(tx, 'bills', id);
      // Jira GRW-804 (FR-9) — what it took off the shelf, until the till's copy is made after it: no number jumps back up. Review C2 — with
      // when the server saved it, by the server's clock: the copy's counts are of the server's clock too, and a phone's may be wrong.
      const savedAt = savedAtOf(m.answer);
      await put(tx, 'gone', { id, at: Date.now(), ...(had ? piecesOf(had) : {}), ...(savedAt !== null ? { savedAt } : {}) });
      if (m.notice) await put(tx, 'notices', m.notice);
    }).catch(async (e: unknown) => {
      // A full phone takes nothing new, and may still let go of the bill: that frees the space. The rest is owed.
      await run(['bills'], 'readwrite', async (tx) => {
        await get(tx, 'bills', id);
        if (owed.get(id) === m) await drop(tx, 'bills', id);
      }).catch(() => undefined);
      throw e;
    });
    last.bills = last.bills.filter((b) => b.id !== id);
    return;
  }
  // Its state, and nothing else of it. Not of a bill that is gone: another tab may have sent it.
  const there = await run(['bills'], 'readwrite', async (tx) => {
    const had = await get<BillRow>(tx, 'bills', id);
    if (!had || owed.get(id) !== m) return Boolean(had);
    await put(tx, 'bills', { ...unsaid(had), ...m });
    return true;
  }).catch((e: unknown) => {
    if (oldRow(id)) return false;
    throw e;
  });
  if (there) return;
  const kept = changeOld(id, (entry) => ({ ...unsaid(entry), ...m, state: m.state === 'refused' ? 'failed' : 'waiting' }));
  if (!kept) throw new Error('Not stored');
}

const settle = (id: string, m: Mark): Promise<void> =>
  write(id, m).then(
    () => {
      if (owed.get(id) === m) owed.delete(id);
    },
    () => undefined,
  );
/** Never throws: what the store does not take is owed, and this tab goes by it already. */
async function mark(id: string, m: Mark): Promise<void> {
  owed.set(id, m);
  await settle(id, m);
  announce(m.state === 'sent' ? { id, answer: m.answer } : null);
}

/** What could not be written before, again: before each round of sending, and every few seconds while something is left. Never throws. */
export async function catchUp(): Promise<void> {
  await takeBack().catch(() => undefined);
  await Promise.all([...owed].map(([id, m]) => settle(id, m)));
  await moveOldBills();
}

/** The server has the bill: it leaves the device (BR-1). `notice` when it goes by another number there than on the guest's slip. */
export const markSent = (id: string, answer: unknown, notice?: RenumberedOrder): Promise<void> => mark(id, { state: 'sent', answer, ...(notice ? { notice } : {}) });
export const markRefused = (id: string, reason: string, code?: string, savedAs?: string, givenBy?: string): Promise<void> =>
  mark(id, { state: 'refused', reason, ...(code ? { code } : {}), ...(savedAs ? { savedAs } : {}), ...(givenBy ? { givenBy } : {}) });
/** Retry one the server refused: back in line. `next` (Jira GRW-797): the server failed on it, and it is sent again then. */
export const markWaiting = (id: string, next?: { tries: number; nextAt: number; reason?: string; code?: string }): Promise<void> => mark(id, { state: 'waiting', ...next });

/**
 * L3 (owner, 2026-11-17) — an order the server refused for good (Retry only brings the same answer) is taken off this
 * device, so it can be billed again as it should be. Only a refused one: an order still waiting to send is never dropped.
 * False when the store did not take it: the order is still here, and may not be billed again yet. `notice`: somebody else took it off.
 */
export async function removeRefused(id: string, notice?: RenumberedOrder): Promise<boolean> {
  try {
    await run(['bills', 'gone', 'notices'], 'readwrite', async (tx) => {
      const had = (await get<BillRow>(tx, 'bills', id)) ?? oldRow(id);
      if (!had || (owed.get(id)?.state ?? had.state) !== 'refused') return;
      await drop(tx, 'bills', id);
      await put(tx, 'gone', { id, at: Date.now() });
      if (notice) await put(tx, 'notices', notice);
    });
  } catch {
    return false;
  }
  if ((owed.get(id)?.state ?? oldRow(id)?.state) === 'refused') changeOld(id, null);
  if (owed.get(id)?.state === 'refused') owed.delete(id);
  announce();
  return true;
}

/**
 * Jira GRW-798 (FR-7) — the damaged records the server does not have yet, each under an id of its own that is stored first: given twice, it is
 * one there. One that does not say its branch stays here: nobody can say whose it is. `due`: not one that waits for its next try.
 * `given`: those the server has, to ask whether somebody removed them.
 */
export async function damagedToGive(ofThem: (d: { tenantId: string | null; branch: string }) => boolean, due: (nextAt?: number) => boolean, given = false): Promise<Array<{ key: number; sendAs: string; raw: string; branch: string; tries: number }>> {
  return run(['damaged'], 'readwrite', async (tx) => {
    const out: Array<{ key: number; sendAs: string; raw: string; branch: string; tries: number }> = [];
    for (const d of await all<DamagedRow & { key: number }>(tx, 'damaged')) {
      if (Boolean(d.given) !== given || !d.branch || !due(d.nextAt) || !ofThem({ tenantId: businessOf(d), branch: d.branch })) continue;
      const sendAs = d.sendAs ?? crypto.randomUUID();
      if (!d.sendAs) await put(tx, 'damaged', { ...d, sendAs });
      out.push({ key: d.key, sendAs, raw: d.raw, branch: d.branch, tries: d.tries ?? 0 });
    }
    return out;
  }).catch(() => []);
}
/** The server has it; or, with `next`, does not yet. */
export async function markGiven(key: number, next?: { tries: number; nextAt: number }): Promise<void> {
  await run(['damaged'], 'readwrite', async (tx) => {
    const had = await get<DamagedRow>(tx, 'damaged', key);
    if (had) await put(tx, 'damaged', { ...had, ...(next ?? { given: true as const }) });
  }).catch(() => undefined);
  announce();
}

/** The owner or a manager removed it from the list: nothing of it stays here. */
export async function letGoDamaged(key: number): Promise<void> {
  await run(['damaged'], 'readwrite', (tx) => drop(tx, 'damaged', key)).catch(() => undefined);
  announce();
}

export async function dismissNotice(id: string): Promise<void> {
  const m = owed.get(id);
  if (m?.state === 'sent') delete m.notice;
  await run(['notices'], 'readwrite', (tx) => drop(tx, 'notices', id)).catch(() => undefined);
  announce();
}

/* ---------------------------------------------------------------- one sender (Jira GRW-797) */

export const LEASE_MS = 30_000;
/**
 * FR-2 — where the browser has no Web Locks: one tab holds the sending for 30 s, and says so again before each bill. A tab that died
 * lets go by itself; a lease further ahead than that is of a clock that was wrong. False: another tab sends now. A store that takes
 * nothing cannot say who sends: then each tab may, and the server keeps it one sale (BR-1).
 */
export async function holdLease(owner: string): Promise<boolean> {
  return run(['sender'], 'readwrite', async (tx) => {
    const now = Date.now();
    const had = await get<{ owner: string; until: number }>(tx, 'sender', 'lease');
    if (had && had.owner !== owner && had.until > now && had.until <= now + LEASE_MS) return false;
    await put(tx, 'sender', { id: 'lease', owner, until: now + LEASE_MS });
    return true;
  }).catch(() => true);
}
export async function letGoLease(owner: string): Promise<void> {
  await run(['sender'], 'readwrite', async (tx) => {
    if ((await get<{ owner: string }>(tx, 'sender', 'lease'))?.owner === owner) await drop(tx, 'sender', 'lease');
  }).catch(() => undefined);
}

/**
 * FR-1 — what the service worker may send with the app closed: these bills, by the write that kept them, under this very sign-in. It
 * cannot see what this page knows of a write that failed, so it is told which bills are kept and sends no other. Never throws.
 */
export async function allowBackground(who: { userId: string; tenantId: string }, bills: readonly StoredBill[]): Promise<void> {
  if (signedOut) return;
  await run(['sender'], 'readwrite', (tx) => put(tx, 'sender', { id: 'background', ...who, bills: bills.map(tryOf) })).catch(() => undefined);
}

/** This page's session was ended: only a page loaded anew hands bills to the service worker. */
let signedOut = false;
/**
 * Security, 2026-12-29 — before a sign-out, for with no internet the cookies stay: the worker may send nothing more, and stops a round it is
 * in. The browser cannot take back a sync it was asked for: it finds nothing to do. The bills stay. Never throws.
 */
export async function forgetBackground(): Promise<void> {
  signedOut = true;
  announce('signed_out');
  await run(['sender'], 'readwrite', (tx) => drop(tx, 'sender', 'background')).catch(() => undefined);
}

/** FR-4 — the server said how long to wait: for every tab and the worker, and after a reload. Never throws. */
export async function holdUntil(until: number): Promise<void> {
  await run(['sender'], 'readwrite', (tx) => put(tx, 'sender', { id: 'hold', until })).catch(() => undefined);
}
/** 0: nothing to wait for. More than an hour ahead is of a clock that was wrong. */
export async function heldUntil(): Promise<number> {
  const until = await run(['sender'], 'readonly', async (tx) => (await get<{ until: number }>(tx, 'sender', 'hold'))?.until ?? 0).catch(() => 0);
  return until > Date.now() && until <= Date.now() + 3_600_000 ? until : 0;
}

/* ---------------------------------------------------------------- the old store */

/**
 * FR-6 — the bills that waited in `localStorage` when this version came, moved. The old key goes only when every one was read
 * back here and no older tab has written it since; until then `list` reads its bills from there. A crash before that and the next try finds each by its id. Never throws.
 */
let moveFailed = false;
export async function moveOldBills(): Promise<void> {
  await moveOldNotices().catch(() => undefined);
  for (let tries = 0; tries < 3; tries += 1) {
    const raw = readLocal(OLD_BILLS);
    if (!raw) return;
    const { rows: found, damaged } = readOldBills(raw);
    const rows = found.filter((r) => owed.get(r.id)?.state !== 'sent'); // sent from there, and an older tab wrote it again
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
          const now = await get<BillRow>(tx, 'bills', id);
          if (!now || (added.has(id) && now.json !== added.get(id))) return false;
        }
        return true;
      });
      if (added.size > 0 || damaged.length > 0) announce();
      moveFailed = !there;
      if (!there) return;
      if (readLocal(OLD_BILLS) === raw) {
        writeLocal(OLD_BILLS, null);
        return;
      }
    } catch {
      moveFailed = true; // the old key is as it was
      return;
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

/* ---------------------------------------------------------------- the pieces a sent bill took */

/** Which products, sizes and how many: nothing of the customer, the money or the names. */
type Pieces = Array<{ productId: string; variantId?: string; qty: number }>;
function piecesOf(row: BillRow): { branch: string; pieces: Pieces } | Record<string, never> {
  try {
    // As `lessKept` reads a bill that waits: what was sent, `body.products`.
    const products = (JSON.parse(row.json) as { body?: { products?: unknown } }).body?.products;
    if (!Array.isArray(products)) return {};
    const pieces = products.flatMap((p: { productId?: unknown; variantId?: unknown; qty?: unknown } | null) =>
      p && typeof p.productId === 'string' && typeof p.qty === 'number' ? [{ productId: p.productId, ...(typeof p.variantId === 'string' ? { variantId: p.variantId } : {}), qty: p.qty }] : [],
    );
    return { branch: row.branch, pieces };
  } catch {
    return {};
  }
}

/** When the server saved a bill, by its clock (ms), from its answer. Null: a server from before it said. */
function savedAtOf(answer: unknown): number | null {
  const at = (answer as { savedAt?: unknown } | null)?.savedAt;
  const ms = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Jira GRW-804 (FR-9) — the pieces of this branch's bills sent from here that the server saved after `stockAt` (the server's clock, when the
 * copy's counts were read): a copy made before then does not know they are gone. Review C2 — both times are the server's, so a phone's clock
 * that is fast, or an answer that came late, takes nothing off twice. With either time unknown, nothing: a bill the copy may hold already is
 * never taken off it again (the copy may then show one more than there is, which the server flags as short). Empty when the store cannot be read.
 */
export async function sentSince(branch: string, stockAt: number | null): Promise<Pieces> {
  if (stockAt === null) return [];
  try {
    const gone = await run(['gone'], 'readonly', (tx) => all<{ id: string; at: number; savedAt?: number; branch?: string; pieces?: Pieces }>(tx, 'gone'));
    return gone.flatMap((g) => (g.branch === branch && typeof g.savedAt === 'number' && g.savedAt > stockAt && Array.isArray(g.pieces) ? g.pieces : []));
  } catch {
    return [];
  }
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

export async function freeSpace(): Promise<number | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined ? null : Math.max(0, quota - (usage ?? 0));
  } catch {
    return null;
  }
}
/**
 * Jira GRW-799 — the last number this till gave on each day, by its letter. Null when nobody can say: the store does not answer, or a
 * write that failed may still have to give its number back.
 */
export async function lastTokens(branch: string, letter: string): Promise<Array<{ day: string; given: number }> | null> {
  if (readUnsaved().size > 0) return null;
  return run(['counters'], 'readonly', async (tx) =>
    (await all<Counter>(tx, 'counters')).filter((c) => c.branch === branch && c.letter === letter && c.n > 0).map((c) => ({ day: c.day, given: c.n })),
  ).catch(() => null);
}

/** FR-8 — under 5 MB free; and whether the browser said that it may clear what waits (never of the app on the home screen). */
export async function health(): Promise<{ lowSpace: boolean; mayClear: boolean }> {
  const free = await freeSpace();
  // Unknown is not low.
  return { lowSpace: free !== null && free < LOW_SPACE_BYTES, mayClear: readLocal(LASTING) === 'no' && !installed() };
}

/* ---------------------------------------------------------------- Jira GRW-803 */

/** Review of GRW-803 (S6) — the businesses whose bills are kept here (null: a bill kept with no business named). */
/** Jira GRW-803 round 3 (#6) — when the oldest bill of this business still waiting here was taken; null with none. Reads, never writes. */
export async function oldestWaiting(tenantId: string): Promise<string | null> {
  const rows = await run(['bills'], 'readonly', (tx) => all<BillRow>(tx, 'bills'));
  const times = rows.filter((r) => r.state === 'waiting' && r.tenantId === tenantId && typeof r.takenAt === 'string').map((r) => r.takenAt).sort();
  return times[0] ?? null;
}

export async function tenantsOfBills(): Promise<Array<string | null>> {
  const rows = await run(['bills'], 'readonly', (tx) => all<BillRow>(tx, 'bills'));
  return [...new Set(rows.map((r) => r.tenantId ?? null))];
}

/**
 * FR-5 — each bill of this business that waits here, changed by `change` (its customer closed at a sign-out, or opened again at a sign-in).
 * Read in one transaction, worked on outside it (the crypto is not the store's), and written back only where the row is still as it was
 * read: a bill sent meanwhile is not brought back. Returns how many were written.
 */
export async function rewriteBills(tenantId: string | null, change: (kept: KeptBill) => Promise<KeptBill | null>): Promise<number> {
  const rows = await run(['bills'], 'readonly', (tx) => all<BillRow>(tx, 'bills'));
  const next: Array<{ was: string; row: BillRow }> = [];
  for (const row of rows) {
    if ((row.tenantId ?? null) !== tenantId) continue;
    let kept: KeptBill;
    try {
      kept = JSON.parse(row.json) as KeptBill;
    } catch {
      continue;
    }
    const changed = await change(kept);
    if (changed) next.push({ was: row.json, row: { ...row, json: JSON.stringify(changed) } });
  }
  if (next.length === 0) return 0;
  const written = await run(['bills'], 'readwrite', async (tx) => {
    let n = 0;
    for (const { was, row } of next) {
      const now = await get<BillRow>(tx, 'bills', row.id);
      if (now?.json !== was) continue;
      await put(tx, 'bills', row);
      n += 1;
    }
    return n;
  });
  announce();
  return written;
}
