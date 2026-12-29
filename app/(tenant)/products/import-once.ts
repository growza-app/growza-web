import { ApiError } from '../lib/api';
import { keyForBody } from '../lib/request-key';

/**
 * Code review 2026-12-29, eighth pass (HIGH) — one file's import, sent once.
 *
 * The review kept its own request id. Back and Next draw the review again, so the id was gone: an import that was saved, whose
 * answer was lost, was sent again as a NEW action, and "Add to stock" added every count a second time. The id lives with the
 * FILE now (the dialog holds this), next to what was sent under it:
 *
 * - the same FILE, or the same rows, counts and choice, sent again carries the same id, and the API answers it as saved (a retry);
 * - anything different is a new action with a new id — but not straight after a lost answer: what was sent may be on the shelf,
 *   so the screen reads the shelf first (`planSend` answers `send: false`), and only then sends.
 */
export interface FileSend {
  /** The request id of what was last sent, and that body; null before the first send and after an answer. */
  key: string | null;
  body: string | null;
  /** The last send got no answer (or "still saving"): it may be saved. */
  unsure: boolean;
  /** When `key` was first sent (ms), and whether the API last said of it "still being saved". */
  since: number | null;
  saving: boolean;
  /**
   * Black-box QA 2026-12-29 — the API said "saved", and nobody closed the screen that says so. A page that is being reloaded still
   * gets its answers until the new one is drawn: an answer that came in that moment took the id away, and the same file was then
   * counted a second time. The id is kept until "Import finished" is closed; the same rows under it are answered as saved.
   */
  answered: boolean;
  /**
   * Code review 2026-12-29 — the print of the FILE, its headings and rows as they were read, whatever columns are matched. `body` is
   * the print of what was sent, and the same file makes another body once it is saved (its new product is on the shelf, and is a
   * correction): the file was not known again, and its counts were added twice.
   */
  file: string | null;
  /** The id this page wrote to the device's storage: it takes away its own, never one it only read (an import in another tab). */
  mine: string | null;
  /** The id that was put aside (`setAside`), until storage is told. */
  aside: string | null;
}

export const newFileSend = (): FileSend => ({ key: null, body: null, unsure: false, since: null, saving: false, answered: false, file: null, mine: null, aside: null });

/**
 * Black-box QA 2026-12-29 — a short print of what was sent (cyrb53): enough to know "the same rows, counts and choice", and no
 * name or number of the shop can be read back from it. `FileSend.body` holds this, never the rows: it is what is kept over a
 * reload.
 */
export function bodyPrint(body: string): string {
  let h1 = 0xdeadbeef ^ body.length;
  let h2 = 0x41c6ce57 ^ body.length;
  for (let i = 0; i < body.length; i++) {
    const ch = body.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${body.length}:${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Code review 2026-12-29, tenth pass — how long an id that was answered "still being saved" is kept, from its first send. In that
 * time the first request may still be running (the shelf still shows the old counts), so nothing goes under another id. After
 * it, a save that never ended (the API stopped in the middle) is let go.
 */
export const STILL_SAVING_KEPT_MS = 10 * 60_000;

/**
 * What the API said to a send: it saved it, it refused it (nothing written), no answer came, the id was saved with another body,
 * or the id is "still being saved". `turnedAway`: the request was not looked at (signed out, too many requests), so
 * nothing is said of an earlier send under its id.
 */
export type SendOutcome = 'saved' | 'refused' | 'turnedAway' | 'noAnswer' | 'savedBefore' | 'stillSaving';

/**
 * What Import does with this body now: send it under this id, or read the shelf first (`send: false`).
 *
 * Code review 2026-12-29, eleventh pass — while an id is "still being saved", rows that are NOT what was sent under it go under
 * that same id too (`changed`), never a new one. The API then says how the first send ended: "still being saved" while it runs;
 * "already saved" when it is done (the shelf is read, the counts left); and when the first one failed, the id is free and these
 * rows are saved. Sending nothing left the screen saying "still being saved" for 10 minutes after the first import was done.
 *
 * Code review 2026-12-29 — the same for the same FILE (`fileId`, the print of its headings and rows) after a send nobody saw the end of,
 * whatever its items are by now: its id is the only thing that can tell whether it was saved.
 */
export function planSend(file: FileSend, rows: string, now: number = Date.now(), fileId: string = bodyPrint(rows)): { send: true; key: string; changed?: true } | { send: false } {
  const body = bodyPrint(rows);
  if (file.saving && file.key !== null) {
    // An age below zero is a device clock put back: let go as an old id is, not held for as long as the clock was moved.
    const age = now - (file.since ?? now);
    if (age < 0 || age >= STILL_SAVING_KEPT_MS) return { send: false };
    return file.body === body ? { send: true, key: file.key } : { send: true, key: file.key, changed: true };
  }
  if (sentBefore(file, fileId)) {
    file.unsure = true;
    file.answered = false;
    return file.body === body ? { send: true, key: file.key! } : { send: true, key: file.key!, changed: true };
  }
  if (file.unsure && file.body !== body) return { send: false };
  const had = file.key;
  const key = keyForBody(file, body);
  if (key !== had) file.since = now;
  file.answered = false;
  file.file = fileId;
  return { send: true, key };
}

/**
 * Black-box QA 2026-12-29 — this very file was sent before, and nobody saw the end of it: it may be on the shelf already, and is not
 * saved a second time. The review then promises no "15 → 20".
 */
export const sentBefore = (file: FileSend, fileId: string): boolean => file.key !== null && (file.unsure || file.answered) && file.file === fileId;

/**
 * The API saved it. The id stays (see `answered`) until the person closes "Import finished": `afterSend(file, 'saved')`. It is the id
 * of what was saved: other rows may have gone under it than the first time (`changed`).
 */
export function savedNotSeen(file: FileSend, rows: string, fileId: string = bodyPrint(rows)): void {
  file.body = bodyPrint(rows);
  file.file = fileId;
  file.unsure = false;
  file.saving = false;
  file.answered = true;
}

/** The footer's words: what to press with Import is said only while Import can be pressed. */
export const saidWith = (error: string, next: string | null, importOff: boolean): string => (importOff || !next ? error : `${error} ${next}`);

/** Signed out, not allowed, timed out, too large, too many requests: answered before the import was looked at. */
const TURNED_AWAY: ReadonlySet<number> = new Set([401, 403, 408, 413, 429]);

/** A dropped answer and a server fault may have saved the file; so may "still being saved". A refusal wrote nothing. */
export function sendOutcome(err: unknown): Exclude<SendOutcome, 'saved'> {
  if (!(err instanceof ApiError) || err.status >= 500) return 'noAnswer';
  const code = (err.body as { code?: unknown } | undefined)?.code;
  return code === 'in_progress' ? 'stillSaving' : code === 'already_saved' ? 'savedBefore' : TURNED_AWAY.has(err.status) ? 'turnedAway' : 'refused';
}

export function afterSend(file: FileSend, outcome: SendOutcome): void {
  if (outcome === 'noAnswer' || outcome === 'stillSaving') {
    file.unsure = true;
    // Ninth and tenth pass — "still being saved": the id is kept for `STILL_SAVING_KEPT_MS` from its first send (the same rows
    // again get the saved answer when it is done), then let go: a save the API never closed answers that for ever.
    if (outcome === 'stillSaving') file.saving = true;
    return;
  }
  // Code review 2026-12-29 — the first send was saved and its answer lost, the second was "too many requests": the id was dropped, and
  // the third counted the file twice. What is not sure stays not sure.
  if (outcome === 'turnedAway' && file.unsure) return;
  // Code review 2026-12-29 — "already saved": the id was let go before the shelf was read. That read failed, the dialog was closed, and
  // the same file went in under a new id. It is let go (`refused`) once the shelf was read and the person is told.
  if (outcome === 'savedBefore') {
    file.unsure = true;
    file.saving = false;
    return;
  }
  file.key = null;
  file.body = null;
  file.file = null;
  file.since = null;
  file.saving = false;
  file.answered = false;
  file.unsure = false;
}

/** The shelf was read and the person told that an earlier import may be saved: what they send next is a new one. */
export function setAside(file: FileSend): void {
  const { key } = file;
  afterSend(file, 'refused');
  file.aside = key;
  file.mine = null;
}

/* ---------------------------------------------------------------- over a reload */

/**
 * Black-box QA 2026-12-29 — the answer was lost, the page was RELOADED, the same file was sent again with "Add to stock": counted
 * twice, because the file's id lived in memory only. The slot is kept in the device's storage for as long as an id is held
 * (`STILL_SAVING_KEPT_MS` from its first send): the same rows after a reload go under the same id and get the saved answer, and
 * other rows read the shelf first. What is kept: the id, the prints of the file and of what was sent, the flags, a time and the id of who sent it — nothing of the shop.
 * It goes when "Import finished" is closed, when it is too old, and at sign-out (`lib/sign-out.ts`, by this prefix).
 *
 * The DEVICE's storage (localStorage), not the tab's: a tab closed while Import ran took the id with it, and the same file in a new
 * tab was counted twice. Another person on this device does not get this one's answer: the API ties an id to who sent it.
 */
export const FILE_SEND_PREFIX = 'growza.importSent.';

type KeptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The device's storage, or none (a private window, blocked site data): the import works without it. */
export function deviceStorage(): KeptStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** One import as it is kept on the device: the id, two prints, the flags and the time of its first send. */
interface KeptSend {
  key: string;
  body: string;
  file: string;
  unsure: boolean;
  saving: boolean;
  answered: boolean;
  since: number;
  /** Security review 2026-12-29 — whose it is: the id of the person signed in; null when the page could not learn it. */
  person: string | null;
  /** The person was told "it may be saved" when they brought ANOTHER file: not said again. The same file is still known by it. */
  told?: true;
}

const isKept = (k: Partial<KeptSend> | null): k is KeptSend =>
  !!k && typeof k.key === 'string' && typeof k.body === 'string' && typeof k.file === 'string' && typeof k.unsure === 'boolean' && typeof k.saving === 'boolean' && typeof k.since === 'number';

const isYoung = (k: KeptSend, now: number): boolean => now >= k.since && now - k.since < STILL_SAVING_KEPT_MS;

/** The branch's imports that are kept, in the order they were first sent. */
function keptSends(storage: KeptStorage | undefined, branchId: string): KeptSend[] {
  try {
    const list = JSON.parse(storage?.getItem(FILE_SEND_PREFIX + branchId) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter(isKept) : [];
  } catch {
    return [];
  }
}

function writeSends(storage: KeptStorage | undefined, branchId: string, list: readonly KeptSend[]): void {
  if (list.length === 0) storage?.removeItem(FILE_SEND_PREFIX + branchId);
  else storage?.setItem(FILE_SEND_PREFIX + branchId, JSON.stringify(list));
}

/**
 * Keeps what this page sent, or takes it away when it is over. Code review 2026-12-29 — a list by id, not one slot for the branch: a
 * tab that had only READ an id took away, or wrote over, the id of an import that was running in another tab.
 */
export function keepFileSend(storage: KeptStorage | undefined, branchId: string, file: FileSend, who: string | null = null): void {
  try {
    const list = keptSends(storage, branchId);
    if (file.key === null || file.body === null || file.file === null || file.since === null) {
      if (file.aside !== null) writeSends(storage, branchId, list.map((k) => (k.key === file.aside ? { ...k, told: true as const } : k)));
      else if (file.mine !== null) writeSends(storage, branchId, list.filter((k) => k.key !== file.mine));
      file.aside = null;
      file.mine = null;
      return;
    }
    const kept: KeptSend = { key: file.key, body: file.body, file: file.file, unsure: file.unsure, saving: file.saving, answered: file.answered, since: file.since, person: who };
    writeSends(storage, branchId, list.some((k) => k.key === kept.key) ? list.map((k) => (k.key === kept.key ? kept : k)) : [...list, kept]);
    file.mine = file.key;
  } catch {
    // Storage can be shut or full; the id is still held in memory for this page.
  }
}

/** Takes away what is too old and what is another person's, of every branch. Not known who is signed in: nobody's is taken. */
function tidySends(storage: KeptStorage | undefined, who: string | null, now: number): void {
  for (const at of Object.keys(storage ?? {})) {
    if (!at.startsWith(FILE_SEND_PREFIX)) continue;
    const branch = at.slice(FILE_SEND_PREFIX.length);
    writeSends(storage, branch, keptSends(storage, branch).filter((k) => isYoung(k, now) && (who === null || k.person === who)));
  }
}

/** What is kept of THIS file (`fileId`), else the newest import that nobody saw the end of; an empty one when there is neither. */
export function readFileSend(storage: KeptStorage | undefined, branchId: string, now: number = Date.now(), fileId?: string, who: string | null = null): FileSend {
  try {
    tidySends(storage, who, now);
    const newest = keptSends(storage, branchId).filter((k) => isYoung(k, now) && k.person === who).reverse();
    const kept = newest.find((k) => k.file === fileId) ?? newest.find((k) => !k.answered && !k.told);
    if (!kept) return newFileSend();
    // Code review 2026-12-29, twelfth pass — the id is kept BEFORE the send, so one that is still here never got an answer this
    // page showed (a reload, or the dialog closed, while Import ran). It is "not sure" whatever the flag said when it was kept:
    // rows that are not what was sent read the shelf first, and never go under a new id.
    // One the API answered as saved is sure (`answered`): the same file goes under its id again, another file is a new import.
    return { ...newFileSend(), key: kept.key, body: kept.body, file: kept.file, unsure: !kept.answered, saving: !kept.answered && kept.saving, since: kept.since, answered: kept.answered === true };
  } catch {
    return newFileSend();
  }
}

/** A file is brought to the review: what is kept of it takes the place of what the dialog holds. With storage shut, the dialog's own stays. */
export function openFileSend(file: FileSend, storage: KeptStorage | undefined, branchId: string, fileId: string, who: string | null = null, now: number = Date.now()): void {
  const kept = readFileSend(storage, branchId, now, fileId, who);
  if (kept.key !== null) Object.assign(file, kept, { mine: kept.key === file.mine ? file.mine : null });
}
