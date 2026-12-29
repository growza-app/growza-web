import { ApiError } from '../lib/api';
import { keyForBody } from '../lib/request-key';

/**
 * Code review 2026-12-29, eighth pass (HIGH) — one file's import, sent once.
 *
 * The review kept its own request id. Back and Next draw the review again, so the id was gone: an import that was saved, whose
 * answer was lost, was sent again as a NEW action, and "Add to stock" added every count a second time. The id lives with the
 * FILE now (the dialog holds this), next to what was sent under it:
 *
 * - the same rows, counts and choice sent again carry the same id, and the API answers them as saved (a plain retry);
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
  /** The id this page wrote to the device's storage, or read there: it takes away its own, never that of an import in another tab. */
  kept: string | null;
}

export const newFileSend = (): FileSend => ({ key: null, body: null, unsure: false, since: null, saving: false, answered: false, kept: null });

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
 * or the id is "still being saved".
 */
export type SendOutcome = 'saved' | 'refused' | 'noAnswer' | 'savedBefore' | 'stillSaving';

/**
 * What Import does with this body now: send it under this id, or read the shelf first (`send: false`).
 *
 * Code review 2026-12-29, eleventh pass — while an id is "still being saved", rows that are NOT what was sent under it go under
 * that same id too (`changed`), never a new one. The API then says how the first send ended: "still being saved" while it runs;
 * "already saved" when it is done (the shelf is read, the counts left); and when the first one failed, the id is free and these
 * rows are saved. Sending nothing left the screen saying "still being saved" for 10 minutes after the first import was done.
 */
export function planSend(file: FileSend, rows: string, now: number = Date.now()): { send: true; key: string; changed?: true } | { send: false } {
  const body = bodyPrint(rows);
  if (file.saving && file.key !== null) {
    // An age below zero is a device clock put back: let go as an old id is, not held for as long as the clock was moved.
    const age = now - (file.since ?? now);
    if (age < 0 || age >= STILL_SAVING_KEPT_MS) return { send: false };
    return file.body === body ? { send: true, key: file.key } : { send: true, key: file.key, changed: true };
  }
  if (file.unsure && file.body !== body) return { send: false };
  const had = file.key;
  const key = keyForBody(file, body);
  if (key !== had) file.since = now;
  file.answered = false;
  return { send: true, key };
}

/**
 * Black-box QA 2026-12-29 — these very rows, counts and choice were sent before, and nobody saw the end of it: they may be on the
 * shelf already, and are not saved a second time. The review then promises no "15 → 20".
 */
export const sentBefore = (file: FileSend, rows: () => string): boolean => file.key !== null && (file.unsure || file.answered) && file.body === bodyPrint(rows());

/** The API saved it. The id stays (see `answered`) until the person closes "Import finished": `afterSend(file, 'saved')`. */
export function savedNotSeen(file: FileSend): void {
  file.unsure = false;
  file.saving = false;
  file.answered = true;
}

/** The footer's words: what to press with Import is said only while Import can be pressed. */
export const saidWith = (error: string, next: string | null, importOff: boolean): string => (importOff || !next ? error : `${error} ${next}`);

/** A dropped answer and a server fault may have saved the file; so may "still being saved". A refusal wrote nothing. */
export function sendOutcome(err: unknown): Exclude<SendOutcome, 'saved'> {
  if (!(err instanceof ApiError) || err.status >= 500) return 'noAnswer';
  const code = (err.body as { code?: unknown } | undefined)?.code;
  return code === 'in_progress' ? 'stillSaving' : code === 'already_saved' ? 'savedBefore' : 'refused';
}

export function afterSend(file: FileSend, outcome: SendOutcome): void {
  if (outcome === 'noAnswer' || outcome === 'stillSaving') {
    file.unsure = true;
    // Ninth and tenth pass — "still being saved": the id is kept for `STILL_SAVING_KEPT_MS` from its first send (the same rows
    // again get the saved answer when it is done), then let go: a save the API never closed answers that for ever.
    if (outcome === 'stillSaving') file.saving = true;
    return;
  }
  file.key = null;
  file.body = null;
  file.since = null;
  file.saving = false;
  file.answered = false;
  // "Already saved with other numbers": whatever goes next is not what was saved, so the shelf is read first.
  file.unsure = outcome === 'savedBefore';
}

/* ---------------------------------------------------------------- over a reload */

/**
 * Black-box QA 2026-12-29 — the answer was lost, the page was RELOADED, the same file was sent again with "Add to stock": counted
 * twice, because the file's id lived in memory only. The slot is kept in the device's storage for as long as an id is held
 * (`STILL_SAVING_KEPT_MS` from its first send): the same rows after a reload go under the same id and get the saved answer, and
 * other rows read the shelf first. What is kept: the id, the print of what was sent, three flags and a time — nothing of the shop.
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

/** The id that is in storage for this branch, or null. */
function keyInStorage(storage: KeptStorage | undefined, branchId: string): string | null {
  try {
    return (JSON.parse(storage?.getItem(FILE_SEND_PREFIX + branchId) ?? 'null') as Partial<FileSend> | null)?.key ?? null;
  } catch {
    return null;
  }
}

export function keepFileSend(storage: KeptStorage | undefined, branchId: string, file: FileSend): void {
  try {
    if (file.key === null || file.since === null) {
      const there = keyInStorage(storage, branchId);
      if (there === null || there === file.kept) storage?.removeItem(FILE_SEND_PREFIX + branchId);
      file.kept = null;
      return;
    }
    storage?.setItem(FILE_SEND_PREFIX + branchId, JSON.stringify({ key: file.key, body: file.body, unsure: file.unsure, saving: file.saving, answered: file.answered, since: file.since }));
    file.kept = file.key;
  } catch {
    // Storage can be shut or full; the id is still held in memory for this page.
  }
}

export function readFileSend(storage: KeptStorage | undefined, branchId: string, now: number = Date.now()): FileSend {
  try {
    const raw = storage?.getItem(FILE_SEND_PREFIX + branchId);
    if (!raw) return newFileSend();
    const kept = JSON.parse(raw) as Partial<FileSend> | null;
    const age = typeof kept?.since === 'number' ? now - kept.since : -1;
    const whole = !!kept && typeof kept.key === 'string' && typeof kept.body === 'string' && typeof kept.unsure === 'boolean' && typeof kept.saving === 'boolean';
    if (!whole || age < 0 || age >= STILL_SAVING_KEPT_MS) {
      storage?.removeItem(FILE_SEND_PREFIX + branchId);
      return newFileSend();
    }
    // Code review 2026-12-29, twelfth pass — the id is kept BEFORE the send, so one that is still here never got an answer this
    // page showed (a reload, or the dialog closed, while Import ran). It is "not sure" whatever the flag said when it was kept:
    // rows that are not what was sent read the shelf first, and never go under a new id.
    // One the API answered as saved is sure (`answered`): the same rows get that answer again, other rows are a new import.
    const answered = kept.answered === true;
    return { key: kept.key!, body: kept.body!, unsure: !answered, saving: !answered && kept.saving!, since: kept.since!, answered, kept: kept.key! };
  } catch {
    return newFileSend();
  }
}
