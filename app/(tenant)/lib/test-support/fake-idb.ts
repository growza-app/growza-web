/**
 * Jira GRW-796 — an IndexedDB for the unit tests of `offline-bills.ts`: what that file uses of it, and switches that make it fail.
 * One write transaction at a time, in the order they were asked for; all of it stored, or none; closed by itself when nothing more is
 * asked. It proves our own logic; the real browser is proven by Playwright.
 *
 * A database of another name is a disk of its own (Jira GRW-800); `rows` and `poke` say which when it is not the bills'.
 *
 * `disk` outlives a "tab": two copies of the module on one disk are two tabs, and `crash()` is a page that goes away.
 */
type Key = string;
interface Table {
  keyPath: string | string[];
  auto: number | null;
  rows: Map<Key, unknown>;
}
type Tables = Map<string, Table>;
interface Disk {
  version: number;
  tables: Tables;
}
const BILLS = 'growza-till';

export interface Faults {
  /** `open` never answers, or throws as a browser that blocks storage does. */
  open: 'hangs' | 'blocked' | null;
  /** The store this write is refused in, or `*` for every one: the phone is full. What is taken out is still taken out. */
  put: string | null;
  /** Everything is taken, then the commit fails: how "full" often comes. */
  commit: boolean;
  /** The commit has begun and does not end: it cannot be aborted any more, and lands when this is false again. */
  stall: boolean;
  /** What is read back is not what was written: the nth read of this store on. */
  readBack: ((store: string, value: unknown) => unknown) | null;
  /** The page goes away after this many more commits: nothing after it is answered. */
  crashAfter: number | null;
}

const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));
const later = (f: () => void) => setImmediate(f);
const error = (name: string) => Object.assign(new Error(name), { name });

export class FakeIdb {
  disk: Disk = { version: 0, tables: new Map() };
  private others = new Map<string, Disk>();
  private of(name: string): Disk {
    if (name === BILLS) return this.disk;
    const had = this.others.get(name) ?? { version: 0, tables: new Map() };
    this.others.set(name, had);
    return had;
  }
  faults: Faults = { open: null, put: null, commit: false, stall: false, readBack: null, crashAfter: null };
  commits = 0;
  private queue: Tx[] = [];

  /** A new page on the same disk: what the old one had not finished never happened. */
  crash(): void {
    for (const tx of this.queue) tx.dead = true;
    this.queue = [];
    this.faults.crashAfter = null;
  }
  rows<T>(store: string, name = BILLS): T[] {
    return [...(this.of(name).tables.get(store)?.rows.values() ?? [])].map((v) => copy(v) as T);
  }
  /** Written past the app: what a damaged record is made with. */
  poke(store: string, value: Record<string, unknown>, name = BILLS): void {
    const table = this.of(name).tables.get(store)!;
    table.rows.set(keyOf(table, value), value);
  }

  open(name: string, version?: number) {
    const disk = this.of(name);
    if (this.faults.open === 'blocked') throw error('SecurityError');
    const request: Record<string, unknown> & { onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: (e: { oldVersion: number }) => void } = {};
    if (this.faults.open === 'hangs') return request;
    later(() => {
      if (version !== undefined && version < disk.version) {
        request.error = error('VersionError');
        request.onerror?.();
        return;
      }
      request.result = this.connection(disk);
      const had = disk.version;
      if (had < (version ?? 1)) {
        disk.version = version ?? 1;
        request.transaction = { abort: () => (disk.version = had) };
        request.onupgradeneeded?.({ oldVersion: had });
        if (disk.version === had) {
          request.error = error('AbortError');
          request.onerror?.();
          return;
        }
      }
      request.onsuccess?.();
    });
    return request;
  }

  private connection(disk: Disk) {
    let closed = false;
    return {
      objectStoreNames: { contains: (name: string) => disk.tables.has(name) },
      createObjectStore: (name: string, o: { keyPath: string | string[]; autoIncrement?: boolean }) =>
        void disk.tables.set(name, { keyPath: o.keyPath, auto: o.autoIncrement ? 0 : null, rows: new Map() }),
      close: () => (closed = true),
      transaction: (stores: string[], mode: string) => {
        if (closed) throw error('InvalidStateError');
        const tx = new Tx(this, disk, stores, mode);
        this.queue.push(tx);
        this.next();
        return tx;
      },
    };
  }
  next(): void {
    const first = this.queue[0];
    if (first && !first.running) first.start();
  }
  over(tx: Tx): void {
    this.queue = this.queue.filter((t) => t !== tx);
    this.next();
  }
}

const keyOf = (t: Table, v: Record<string, unknown>): Key => JSON.stringify([t.keyPath].flat().map((k) => v[k]));

class Tx {
  oncomplete?: () => void;
  onabort?: () => void;
  error: Error | null = null;
  running = false;
  dead = false;
  private finished = false;
  private committing = false;
  private asked: Array<() => void> = [];
  private work: Tables = new Map();

  constructor(
    private idb: FakeIdb,
    private disk: Disk,
    private stores: string[],
    private mode: string,
  ) {}

  start(): void {
    this.running = true;
    for (const s of this.stores) {
      const t = this.disk.tables.get(s)!;
      this.work.set(s, { ...t, rows: new Map(t.rows) });
    }
    later(() => this.step());
  }
  private step(): void {
    if (this.dead || this.finished) return;
    const ask = this.asked.shift();
    if (ask) {
      ask();
      later(() => this.step());
      return;
    }
    if (this.idb.faults.stall && this.mode === 'readwrite') {
      this.committing = true;
      return void later(() => this.step());
    }
    if (this.idb.faults.commit && this.mode === 'readwrite') return this.fail(error('QuotaExceededError'));
    this.finished = true;
    if (this.mode === 'readwrite') {
      for (const [s, t] of this.work) this.disk.tables.set(s, t);
      this.idb.commits += 1;
      if (this.idb.faults.crashAfter !== null && (this.idb.faults.crashAfter -= 1) === 0) return this.idb.crash();
    }
    this.idb.over(this);
    this.oncomplete?.();
  }
  private fail(e: Error | null): void {
    this.finished = true;
    this.error = e;
    this.idb.over(this);
    this.onabort?.();
  }
  abort(): void {
    if (this.finished || this.committing) throw error('InvalidStateError');
    this.finished = true;
    later(() => this.fail(this.error));
  }

  objectStore(name: string) {
    if (!this.stores.includes(name)) throw error('NotFoundError');
    const request = <T>(act: (t: Table) => T) => {
      if (this.finished) throw error('TransactionInactiveError');
      const r: { result?: T; error?: Error; onsuccess?: () => void; onerror?: () => void } = {};
      this.asked.push(() => {
        try {
          r.result = act(this.work.get(name)!);
        } catch (e) {
          r.error = e as Error;
          this.error = e as Error;
          r.onerror?.();
          return;
        }
        r.onsuccess?.();
      });
      return r;
    };
    const read = (v: unknown) => (this.idb.faults.readBack && this.mode === 'readonly' ? this.idb.faults.readBack(name, copy(v)) : copy(v));
    const write = () => {
      if (this.mode !== 'readwrite') throw error('ReadOnlyError');
      if ([name, '*'].includes(this.idb.faults.put ?? '')) throw error('QuotaExceededError');
    };
    return {
      get: (key: unknown) => request((t) => read(t.rows.get(JSON.stringify([key].flat())))),
      getAll: () => request((t) => [...t.rows.values()].map(read)),
      put: (value: Record<string, unknown>) =>
        request((t) => {
          write();
          const v = copy(value);
          if (t.auto !== null && v[t.keyPath as string] === undefined) v[t.keyPath as string] = t.auto += 1;
          t.rows.set(keyOf(t, v), v);
        }),
      delete: (key: unknown) =>
        request((t) => {
          if (this.mode !== 'readwrite') throw error('ReadOnlyError');
          t.rows.delete(JSON.stringify([key].flat()));
        }),
      clear: () =>
        request((t) => {
          if (this.mode !== 'readwrite') throw error('ReadOnlyError');
          t.rows.clear();
        }),
    };
  }
}

/** `localStorage`, that can be full or blocked. */
export class FakeStorage {
  private m = new Map<string, string>();
  refuses = false;
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  keys = () => [...this.m.keys()];
  getItem = (k: string) => this.m.get(k) ?? null;
  removeItem = (k: string) => void this.m.delete(k);
  setItem = (k: string, v: string) => {
    if (this.refuses) throw error('QuotaExceededError');
    this.m.set(k, v);
  };
}
