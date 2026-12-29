import { ApiError } from '../../lib/api';
import type { ReorderRow } from '../../lib/api-types';
import { saveStep } from './order-line';

/**
 * Review (4), 2026-12-29 — a number typed in To buy is remembered until the server has answered for it.
 *
 * The bottom bar and the sidebar load a new page. 417 typed, Orders tapped, and the save refused, dropped or met by a lapsed session:
 * the page that sent it was gone, and nobody was told. The number is written to this tab's `sessionStorage` before it is sent and taken
 * out when it is saved. When To buy is opened, what is still there is compared once with the list just read (`afterOpening`).
 *
 * Review (5) — a number of an EARLIER page is only ever a sentence above the list. It is never put in a field and never sent: meanwhile it
 * may have been saved and changed to 500 by somebody else, or be on an order, and a tap in and out of the field wrote 417 over that.
 *
 * Kept per business: the row, its branch, the product's name, the number, when, and what the row showed then; nothing about people.
 * Sign-out clears it (`lib/sign-out.ts`).
 */
export interface Unsaved {
  /** The row (a size, or a product with no sizes) and its branch. */
  id: string;
  branch: string;
  name: string;
  /** What was typed, and the number it asks for (null: none of theirs). */
  text: string;
  qty: number | null;
  /** When it was sent, and what the row was then: the numbers it may hold from this device alone, and what was on order. */
  at: number;
  numbers: Array<number | null>;
  onOrder: number;
  /** The server refused it or could not be reached: it is known not to have been saved. */
  failed?: true;
  /** It was said on another page (`ToBuyNotice`): not said there again. To buy says it once more, beside the row's own number. */
  told?: true;
}
export const UNSAVED_PREFIX = 'growza.toBuyUnsaved.';
type Kept = Record<string, Unsaved>;
/** Where the browser keeps nothing (blocked site data), or the business is not known: what this page knows. */
const memory = new Map<string, Kept>();

function read(business: string): Kept {
  const here = memory.get(business);
  if (here) return here;
  try {
    const raw = window.sessionStorage.getItem(UNSAVED_PREFIX + business);
    if (raw === null) return {};
    const kept = JSON.parse(raw) as Kept | null;
    const whole = (u: Unsaved | null) => typeof u?.id === 'string' && typeof u.name === 'string' && typeof u.text === 'string' && Array.isArray(u.numbers);
    return Object.fromEntries(Object.entries(kept ?? {}).filter(([, u]) => whole(u)));
  } catch {
    return {};
  }
}
/** Told to this page whenever what is kept changes: a save failed, or To buy has said it. */
export const UNSAVED_CHANGED = 'growza:to-buy-unsaved';
/**
 * What a person's numbers are kept under: the business and the person (a mark made from the number they sign in with, not the number), so
 * the next one to use this tab is never told of them. Nothing when the business is not known.
 */
export function keptUnder(session: { tenantId?: string | null; phone: string | null } | null): string {
  if (!session?.tenantId) return '';
  return `${session.tenantId}.${[...(session.phone ?? '')].reduce((mark, c) => (Math.imul(mark, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
}

function write(business: string, kept: Kept): void {
  memory.set(business, kept);
  store(business, kept);
  window.dispatchEvent(new Event(UNSAVED_CHANGED));
}
function store(business: string, kept: Kept): void {
  // Never kept under no business: the next one to sign in on this tab would read it.
  if (!business) return;
  try {
    if (Object.keys(kept).length === 0) window.sessionStorage.removeItem(UNSAVED_PREFIX + business);
    else window.sessionStorage.setItem(UNSAVED_PREFIX + business, JSON.stringify(kept));
    memory.delete(business);
  } catch {
    // `memory` has it.
  }
}

/** What is not answered for yet. */
export function unsaved(business: string): Unsaved[] {
  return Object.values(read(business));
}
export function keepUnsaved(business: string, one: Unsaved): void {
  write(business, { ...read(business), [one.id]: one });
}
/** `text`: only while that is still the number kept; a newer one stays. */
export function forgetUnsaved(business: string, id: string, text?: string): void {
  const { [id]: one, ...rest } = read(business);
  if (one && (text === undefined || one.text === text)) write(business, rest);
}

/**
 * Rows whose saved number is not known: the save met a dropped line or a 5xx, so the server may hold the new number though the row
 * still shows the old one. The old one typed again (or the field emptied) is then sent, never "the row already says so".
 */
export const unknownRows = new Set<string>();

/** The numbers THIS page has sent, by row: the row itself says how they end (Try again). Not kept: a new page starts with none. */
export const sentHere = new Map<string, string>();

/** What is remembered of a number about to be sent for `row` (the row as the server is known to have it). */
export function unsavedOf(row: ReorderRow, name: string, text: string, qty: number | null): Unsaved {
  return { id: row.id, branch: row.locationId ?? '', name, text, qty, at: Date.now(), numbers: [row.override], onOrder: row.onOrder ?? 0 };
}

/**
 * One number sent, remembered from before it goes until it is saved. Answers what the server KEEPS, which is not what was sent when a
 * newer number of this device was there first: then it is `failed` here as well, until the screen has said so. An API or a proxy that
 * answers without a number is taken at its word that what was sent is saved.
 */
export async function sendNumber(business: string, one: Unsaved, qty: number | null, send: () => Promise<{ qty?: number | null } | undefined>): Promise<number | null> {
  const failed = () => {
    const kept = read(business)[one.id];
    if (kept?.text === one.text) keepUnsaved(business, { ...kept, failed: true });
  };
  // 417 not answered for, then 418: the row may hold the 417, and that is not somebody else's change.
  const before = read(business)[one.id];
  keepUnsaved(business, before ? { ...one, numbers: [...new Set([...one.numbers, ...before.numbers, before.qty])] } : one);
  sentHere.set(one.id, one.text);
  unknownRows.delete(one.id);
  try {
    const kept = (await send())?.qty;
    if (kept !== undefined && kept !== qty) {
      failed();
      return kept;
    }
    forgetUnsaved(business, one.id, one.text);
    return qty;
  } catch (e) {
    if (!(e instanceof ApiError && e.status < 500)) unknownRows.add(one.id);
    // Chrome says "Failed to fetch" for every request of a page as it goes, though the number may well arrive: that is no known failure.
    // Such a page runs no timer any more; one that is still here goes on.
    if (!(e instanceof ApiError)) await new Promise((done) => setTimeout(done));
    failed();
    throw e;
  }
}

/** How long a number sent by a page that is gone is given to arrive before it is said that it may not be saved. */
const ARRIVES_MS = 6000;
/**
 * Black-box QA, 2026-12-29 — on a slow line (3 s) To buy was read before the 40 typed over 12 had arrived: "40 may not be saved" was said
 * of a number that was. One that nobody has answered for is given time, then its row alone is read once more (`readRows`). `left`: those
 * still not answered for and not typed over meanwhile. A read that fails gives no rows: nothing more is known.
 */
export async function lookAgain(business: string, ones: readonly Unsaved[], readRows: (ids: string[]) => Promise<{ rows: ReorderRow[] }>): Promise<{ left: Unsaved[]; rows: ReorderRow[] }> {
  const open = ones.filter((one) => !one.failed);
  if (open.length > 0) await new Promise((done) => setTimeout(done, Math.max(1000, Math.min(ARRIVES_MS, Math.max(...open.map((one) => one.at)) + ARRIVES_MS - Date.now()))));
  const { rows } = await readRows(ones.map((one) => one.id)).catch(() => ({ rows: [] }));
  return { left: unsaved(business).filter((one) => ones.some((o) => o.id === one.id && o.at === one.at)), rows };
}

/** A number older than this is not worth asking about: whoever typed it has moved on. */
const YOUNG_MS = 10 * 60_000;

/** What To buy says, once, about the numbers not answered for, when a list has been read. */
export interface AfterOpening {
  /** Still on its way from this page: the row shows it as typed, "Not saved yet". */
  saving: Unsaved[];
  /** Failed in this page while another screen was open: the row says so, with the number and Try again. */
  failed: Unsaved[];
  /** Above the list: "Helmet: 417 was not saved. Type it again if you still need it." The row is as it was when 417 was typed. */
  again: Unsaved[];
  /** Above the list: "Helmet: 417 was not saved." It is known to have failed, but the row has changed, or is not on the page read. */
  plain: Unsaved[];
  /** Not known, and the row is not on the page read: kept until a page that holds it is read. Nothing is looked for. */
  later: Unsaved[];
}
/** `pending`: rows this page is still saving. Everything not in the answer is over: saved, or changed since by somebody. */
export function afterOpening(kept: readonly Unsaved[], rows: readonly ReorderRow[], pending: (id: string) => boolean, now: number = Date.now()): AfterOpening {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: AfterOpening = { saving: [], failed: [], again: [], plain: [], later: [] };
  for (const one of kept) {
    const row = byId.get(one.id);
    const here = sentHere.get(one.id) === one.text;
    if (here && pending(one.id)) {
      if (row) out.saving.push(one);
      continue;
    }
    if (row && saveStep(row, one.text).kind === 'same') continue;
    const asItWas = row !== undefined && one.numbers.includes(row.override) && (row.onOrder ?? 0) === one.onOrder;
    const young = Math.abs(now - one.at) <= YOUNG_MS;
    if (here && one.failed && asItWas) out.failed.push(one);
    // An emptied field has nothing to type again.
    else if (!here && asItWas && young && one.text.trim() !== '') out.again.push(one);
    else if (one.failed) out.plain.push(one);
    else if (!row && young) out.later.push(one);
  }
  return out;
}
