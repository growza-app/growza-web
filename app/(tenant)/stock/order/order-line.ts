import type { ReorderRow } from '../../lib/api-types';
import { numberProblem, readOrderNumber, type NumberProblem } from './order-number';

/**
 * Review, 2026-12-29 — what quantity goes on the order, in one place.
 *
 * Make orders took each ticked row's number from the COPY of the row made when it was ticked. Saving a number changed the row on
 * the page and emptied "what is typed", but not that copy — so a low row ticked while its field was empty, then given 12 and
 * saved, was refused with "order at least 1" beside a field showing 12; and a row suggested 25, ticked, then changed to 10, was
 * ordered as 25. The rule is now the one the owner can see: **the order carries the number the row's Order field shows.**
 *
 *  - what is typed and has not reached the row yet (being typed, being saved, or a save that failed) is what the field shows;
 *  - otherwise the row's own number (`order`: the owner's saved number, else the suggestion, else nothing), read from the row
 *    on the page in view — the one a save has just changed;
 *  - a ticked row that is not on the page in view (another page, or a category filter left it out) has no field, and nothing
 *    typed is kept for it (`leavePage`): it carries its saved number, which is its copy — the copy is changed by a save too
 *    (`withOwnerNumber`), and refreshed whenever a page that holds it is read (`refreshTicks`).
 *
 * A field that is empty or 0 gives no quantity (null): the screen asks for one ("order at least 1") and sends nothing, so
 * there is never an order line of 0. A field the row refuses ("2.5", "99999999": `order-number.ts`) gives none either, and
 * says why (`problem`), so Make orders names the product and the real reason instead of "order at least 1".
 */
type Numbers = Pick<ReorderRow, 'suggested' | 'override' | 'order'>;

/** What a row's Order field shows: what is typed and not yet in the row, else the row's own number, else nothing. */
export function fieldText(row: Pick<ReorderRow, 'order'>, typed?: Typed): string {
  return typed?.text ?? (row.order === null ? '' : String(row.order));
}

/** The row once the owner's number has reached the server: `qty` is theirs; null clears it and the suggestion shows again. */
export function withOwnerNumber<R extends Numbers>(row: R, qty: number | null): R {
  return { ...row, override: qty, order: qty ?? row.suggested };
}

/**
 * Review (3), 2026-12-29 — the row a newly typed number is compared with: while a save is on its way, the row holds the number last
 * SENT. Compared with the row before it, 5 → 12 (on its way) → 5 → close sent nothing, and the 12 stayed.
 */
export function asSent<R extends Numbers & { id: string }>(row: R, sent: ReadonlyMap<string, number | null>): R {
  const qty = sent.get(row.id);
  return qty === undefined ? row : withOwnerNumber(row, qty);
}

/** The ticks after a row is ticked (a copy of the row as it is now) or unticked. */
export function tickRow<R extends { id: string }>(ticked: Record<string, R>, row: R, on: boolean): Record<string, R> {
  if (on) return { ...ticked, [row.id]: row };
  const { [row.id]: _gone, ...rest } = ticked;
  return rest;
}

/** The ticks after a page is read: every ticked row on it is replaced by what was just read. The same object when none is. */
export function refreshTicks<R extends { id: string }>(ticked: Record<string, R>, pageRows: readonly R[]): Record<string, R> {
  const fresh = pageRows.filter((r) => r.id in ticked);
  return fresh.length === 0 ? ticked : { ...ticked, ...Object.fromEntries(fresh.map((r) => [r.id, r])) };
}

/** The ticks after a number is saved for row `id`: its copy carries the number too. The same object when it is not ticked. */
export function saveInTicks<R extends Numbers>(ticked: Record<string, R>, id: string, qty: number | null): Record<string, R> {
  const row = ticked[id];
  return row ? { ...ticked, [id]: withOwnerNumber(row, qty) } : ticked;
}

/**
 * One line per ticked row, in the order they were ticked: the row as it is NOW (the page in view's when it is there, else the
 * copy) and the quantity its field shows — null when that is not a quantity to order (empty, 0, or refused). `problem` is why a
 * refused field is refused, null for the rest.
 */
export function orderLines<R extends Pick<ReorderRow, 'id' | 'order'>>(
  ticked: Record<string, R>,
  pageRows: readonly R[],
  typed: Record<string, Typed | undefined>,
): Array<{ row: R; qty: number | null; problem: NumberProblem | null }> {
  const onPage = new Map(pageRows.map((r) => [r.id, r] as const));
  return Object.values(ticked).map((copy) => {
    const here = onPage.get(copy.id);
    // What is typed counts only for a row on the page in view: one that is not there has no field, so its saved number goes.
    const read = readOrderNumber(here ? fieldText(here, typed[copy.id]) : fieldText(copy));
    const row = here ?? copy;
    return { row, qty: read.kind === 'number' && read.n >= 1 ? read.n : null, problem: read.kind === 'refused' ? read.why : null };
  });
}

/**
 * Blind QA, 2026-12-29 — what leaving a row's Order field does. A refused text ("2.5", "-1", "99999999") saves nothing. Else
 * what is kept: nothing when the field is emptied or says what the suggestion says; a number only when it differs from it.
 * Leaving a field as it was (the number already shown) changes nothing — it must not clear an owner's number whose suggestion
 * has since moved to meet it. `same`: the row already holds that, so nothing is sent.
 */
export type SaveStep = { kind: 'refused'; why: NumberProblem } | { kind: 'same' } | { kind: 'save'; qty: number | null };
/** `known` false (review (4), 2026-12-29): what the server holds is not known after a save that was never answered, so nothing is `same`. */
export function saveStep(row: Numbers, text: string, known = true): SaveStep {
  const read = readOrderNumber(text);
  if (read.kind === 'refused') return read;
  const typed = read.kind === 'empty' ? null : read.n;
  const qty = typed === null ? null : typed === row.order ? row.override : typed === row.suggested ? null : typed;
  return known && qty === row.override ? { kind: 'same' } : { kind: 'save', qty };
}

/**
 * The rule (review, 2026-12-29): **what is typed lives only while its row is on screen.**
 *
 * Text was kept by the row's id after the page, the category or the branch changed, so the total, Export and Make orders had to
 * reason about fields nobody could see. They do not any more. When a page is read (a page turn, a category, a branch, the days,
 * a reload), what is typed for a row that is not on that page is dropped, and the screen says so once, naming the product and
 * what was typed (`lost`): the row's field shows its saved number again. A valid number is not dropped: it is saved as the
 * field is left, before the page is read (`readAfterSaves`); only a text the row refuses, or a save that failed, comes here.
 * A row whose save is still on its way (`busy`) is left to that save, which says so itself if it fails.
 *
 * So the total is the server's less the refused fields on the page in view, Export is stopped only by a field on screen, and
 * a tick on a row that left the page carries its saved number.
 */
export type Typed = { text: string; status?: string; name?: string; branch?: string | undefined };
/** `branch`: the row's branch, kept only in a shop with more than one — the same product can be at two of them. */
export type Lost = { name: string; branch?: string | undefined; text: string };

export function leavePage<E extends Typed>(typed: Record<string, E>, onPage: ReadonlySet<string>, busy: ReadonlySet<string>): { kept: Record<string, E>; lost: Lost[] } {
  const kept: Record<string, E> = {};
  const lost: Lost[] = [];
  for (const [id, e] of Object.entries(typed)) {
    if (onPage.has(id) || busy.has(id)) kept[id] = e;
    else lost.push({ name: e.name ?? '', branch: e.branch, text: e.text });
  }
  return lost.length === 0 ? { kept: typed, lost } : { kept, lost };
}

/** How many of the numbers dropped together are named before "and 2 more". */
const LOST_NAMED = 3;
type LostKey = 'lostSave' | 'lostClear' | 'lostSaveAt' | 'lostClearAt' | 'lostItem' | 'lostItemAt' | 'lostItemClear' | 'lostItemClearAt' | 'lostMore' | 'lostMany';

/**
 * The one message for what was dropped. One number has its own sentence. Blind QA (2), 2026-12-29 — of two, only the first was
 * named ("1 more number was not saved"): several are now one sentence that names up to three, each with what was typed, then
 * how many more. `t` is the screen's own (`products.reorder`).
 */
export function lostWords(lost: readonly Lost[], t: (key: LostKey, values: Record<string, string | number>) => string): string {
  const [first] = lost;
  if (!first) return '';
  const say = ({ name, branch, text }: Lost, one: boolean): string => {
    const typed = text.trim();
    if (branch) return typed === '' ? t(one ? 'lostClearAt' : 'lostItemClearAt', { name, branch }) : t(one ? 'lostSaveAt' : 'lostItemAt', { name, branch, typed });
    return typed === '' ? t(one ? 'lostClear' : 'lostItemClear', { name }) : t(one ? 'lostSave' : 'lostItem', { name, typed });
  };
  if (lost.length === 1) return say(first, true);
  const said = lost.slice(0, LOST_NAMED).map((l) => say(l, false));
  if (lost.length > LOST_NAMED) said.push(t('lostMore', { more: lost.length - LOST_NAMED }));
  return t('lostMany', { list: said.slice(0, -1).join(', '), last: said.at(-1)! });
}

/**
 * Review (2), 2026-12-29 — on an iPhone a tap on a button does not always take the focus out of a number field, so a page turn,
 * a category, a branch, the days, Export or Make orders can come while a field was never left. These are those fields: each is
 * put through the same save as leaving it (a valid number is saved, "2.5" is refused beside the field) BEFORE the list changes,
 * so a valid number is never dropped with the alert. What is being saved, has failed or was refused is already past that.
 */
export function stillTyped(typed: Record<string, Typed | undefined>): Array<[id: string, text: string]> {
  return Object.entries(typed).flatMap(([id, e]) => (e?.status === 'typing' ? [[id, e.text] as [string, string]] : []));
}

/**
 * Blind QA (2), 2026-12-29 — To buy ITSELF is left with the focus still in the field (another Stock tab, the bottom bar, Back): the
 * valid number was lost without a word. `save` runs on the way out: when the screen is taken down (what is returned is the
 * effect's clean-up), and when the browser closes the page and takes nothing down (`closing`). No question is asked.
 *
 * Blind QA (3), 2026-12-29 — closing is told by two events. `beforeunload` comes first, while the page can still send (Safari on a Mac
 * sends nothing from the `pagehide` of a closed tab); an iPhone tells only `pagehide`. What the first has sent the second does not send
 * again (`asSent`). And after the screen is taken down they are still listened to until its saves are answered (`pending`): a number
 * waiting behind one on its way was lost if the page was closed then.
 */
const CLOSING = ['beforeunload', 'pagehide'] as const;
export function whenLeaving(
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  save: (closing: boolean) => void,
  pending: () => Promise<unknown>,
): () => void {
  const closing = () => save(true);
  for (const event of CLOSING) win.addEventListener(event, closing);
  return () => {
    save(false);
    void pending().then(() => {
      for (const event of CLOSING) win.removeEventListener(event, closing);
    });
  };
}

/**
 * "To order" while a field is refused (blind QA, 2026-12-29). The list's total is the server's: it still holds the number the
 * row had before "99999999" was typed over it. A refused field counts for nothing until it is put right: the number of each
 * row on the page in view whose field is refused is left out. Only those: nothing typed is kept for a row of another page, so
 * once the page is turned the total is the server's on every page.
 */
export function countedTotal(toOrder: number, pageRows: ReadonlyArray<Pick<ReorderRow, 'id' | 'order'>>, typed: Record<string, Typed | undefined>): number {
  const refused = pageRows.filter((r) => typed[r.id] !== undefined && numberProblem(typed[r.id]!.text) !== null);
  return Math.max(0, toOrder - refused.reduce((sum, r) => sum + (r.order ?? 0), 0));
}

/** Export is stopped only by a field ON SCREEN that is held back: its text is refused, or its number could not be saved. */
export function heldOnPage(typed: Record<string, Typed | undefined>, pageRows: ReadonlyArray<Pick<ReorderRow, 'id'>>): boolean {
  return pageRows.some((r) => {
    const e = typed[r.id];
    return e !== undefined && (e.status === 'failed' || e.status === 'invalid' || numberProblem(e.text) !== null);
  });
}

/**
 * A page is read only after the numbers on their way are saved, so the page and its total hold them: the saves in flight are
 * waited for, then the page is read; if a save was still going, or one landed, while it was read, it is read again (at most
 * `turns` reads). `landed` counts the saves that reached the server.
 *
 * Review (4), 2026-12-29 — waited for at most `waitMs` in all: on a line that hangs the list stayed a skeleton for ever. The page is
 * then read as it is, and what is still on its way is shown as typed and not saved yet. Review (5) — a save that lands while the page is
 * read is waited for no longer, but the page is read once more: the older one hid the number, and Make orders took the number before it.
 */
export async function readAfterSaves<T>(saves: ReadonlySet<Promise<unknown>>, landed: { current: number }, read: () => Promise<T>, turns = 3, waitMs = 4000): Promise<T> {
  const until = Date.now() + waitMs;
  let waited = false; // The timer says the wait is over, not the clock: a timer can ring a millisecond before `until`, and the page was read twice.
  for (let turn = 1; ; turn += 1) {
    if (saves.size > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.allSettled([...saves]), new Promise<void>((done) => (timer = setTimeout(() => ((waited = true), done()), Math.max(0, until - Date.now()))))]);
      clearTimeout(timer);
    }
    const mark = landed.current;
    const res = await read();
    if (turn >= turns || (landed.current === mark && (saves.size === 0 || waited))) return res;
  }
}

/**
 * Blind QA, 2026-12-29 — a shop with no sizes read "3 sizes have run out" and "0 to order across 5 sizes". The list's rows are
 * called what they are: `sizes` only when every row is a size of a style, `products` when none is, `items` for a list of both.
 * `totals.sized` is the API's count of size rows over the whole list; an older API does not send it, and then the page in view
 * tells only when it holds the whole list.
 */
export type ListNoun = 'sizes' | 'products' | 'items';
export function listNoun(totals: { sizes: number; sized?: number }, pageRows: ReadonlyArray<Pick<ReorderRow, 'sizeLabel'>>): ListNoun {
  const sized = totals.sized ?? (pageRows.length >= totals.sizes ? pageRows.filter((r) => r.sizeLabel !== null).length : null);
  if (sized === null) return 'items';
  return sized <= 0 ? 'products' : sized >= totals.sizes ? 'sizes' : 'items';
}

/** One run at a time: a second call while the first is still going does nothing (a double tap on Make orders). */
export async function oneAtATime(busy: { current: boolean }, work: () => Promise<void>): Promise<void> {
  if (busy.current) return;
  busy.current = true;
  try {
    await work();
  } finally {
    busy.current = false;
  }
}
