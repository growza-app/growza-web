'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { MAX_PAGE_SIZE } from '@growza-app/shared';
import { api, ApiError } from '../../lib/api';
import type { ProductCategory, ReorderPage, ReorderRow, ReorderRule } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import AppLink from '../../../shared/AppLink';
import { Pagination } from '../../components/Pagination';
import { useBranch } from '../../components/BranchProvider';
import { useAreas, useMayOpen, useSeesCost, useSession, useWritable } from '../../components/SessionProvider';
import { isStockRepeat, keyForBody } from '../../lib/request-key';
import { MakeOrdersSheet } from './MakeOrdersSheet';
import { shelfDaysLeft } from './days-left';
import { lowLineBelow, lowReason, reasonKey } from './low-reason';
import { asSent, countedTotal, fieldText, heldOnPage, leavePage, listNoun, lostWords, oneAtATime, orderLines, readAfterSaves, refreshTicks, saveInTicks, saveStep, stillTyped, tickRow, whenLeaving, withOwnerNumber, type ListNoun, type Lost, type Typed } from './order-line';
import { forgetDevice, orderSaves, stampTyped, type Answered } from './order-saves';
import { afterOpening, forgetUnsaved, keptUnder, lookAgain, sendNumber, sentHere, unknownRows, unsaved, unsavedOf, type Unsaved } from './order-unsaved';
import { COVER_DAYS, LEAD_DAYS, MAX_ORDER_NUMBER, numberProblem, readDays, type DaysRange, type NumberProblem } from './order-number';
import { mayWriteOrders } from '../orders/receipt-words';

const PAGE_SIZE = 20;
/**
 * A row's own state: what is typed, and whether it has reached the server. `invalid`: the field was left with a text the row
 * refuses ("2.5", "99999999") and nothing was sent; why is read from the text itself (`numberProblem`), not kept here.
 * `name`: the product, to say which one when its row leaves the screen with this still unsaved (`leavePage`).
 */
type Edit = Typed & { status: 'typing' | 'saving' | 'failed' | 'invalid'; message?: string };

/**
 * Jira GRW-633 — what to order before the season, as a worklist.
 *
 * One row per size: the suggestion as a number the owner can type over, and the two numbers it came from in small text beneath ("Sold 48
 * in the same days last year, 11 on the shelf"). Where the shop sold nothing in those days the row says there is nothing to compare and
 * the field is empty — no number is invented. What the owner types is saved as they leave the field and is what the file carries; a
 * number that has not reached the server says so, with a retry, and is never silently reverted. A size that sold out last year is marked,
 * since its sales understate what was wanted. The days a category's order has to cover are the owner's (lead time and days to cover),
 * set under "How far ahead".
 *
 * Owner, 2026-12-29 — a product at or under its own "Warn me at" count is on the list too (the Stock list calls it Low and Home sends
 * the owner here for it), with the reason and an empty field when there are no sales to work a number from (`low-reason.ts`).
 * Make orders asks for a number on such a row ("order at least 1") before it makes anything: there is never an order line of 0.
 *
 * Blind QA, 2026-12-29 — the Order field keeps what is typed, character for character. It dropped everything but digits, so "2.5"
 * was saved as 25 and "-1" as 1. What is not a whole number, or is past what an order can ask for, is refused beside the field in
 * the product sheet's words ("Type a whole number, like 2 or 3"), is not saved, is left out of the total, and stops Make orders
 * (with the product's name) and the file (`order-number.ts`, `order-line.ts`). The rows are called sizes only when they are sizes.
 *
 * Review, 2026-12-29 — what is typed lives only while its row is on screen (`leavePage`): a page turn, a category, a branch or a
 * reload drops what is not saved for a row that left, and one message says which product and what was typed. Leaving To buy itself
 * saves a valid number too (`whenLeaving`); a refused one goes without a message there, since its screen is gone.
 *
 * Laid out at 344px: two lines a row, the number field 44px, and a bottom bar with the total and Export.
 */
export function OrderClient() {
  const t = useTranslations('products.reorder');
  const locale = useLocale();
  const session = useSession();
  const writable = useWritable();
  const branches = session?.branches ?? [];
  const branchContext = useBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const ready = branchContext.ready || branches.length <= 1;

  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  // The branch the page number and the category were chosen under: a change of branch starts them over in the SAME render, so there is one read.
  const [scope, setScope] = useState(branch);
  const stale = scope !== branch;
  const livePage = stale ? 1 : page;
  const liveCategory = stale ? '' : categoryId;
  const [data, setData] = useState<ReorderPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // Review, 2026-12-29 — what was typed and is gone unsaved because its row left the screen (`leavePage`), until the owner taps OK.
  // Kept apart from the Export message: a branch change clears that one, and must not clear this before it is read.
  const [lost, setLost] = useState<Lost[]>([]);
  // Review (5), 2026-12-29 — what an earlier page could not save, said once above the list when To buy is opened, until OK (`afterOpening`).
  const [earlier, setEarlier] = useState<{ again: Lost[]; plain: Lost[] } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Ids whose "Saved" flag is showing: a brief confirmation, never a number kept in the field.
  const [justSaved, setJustSaved] = useState<Record<string, true>>({});
  // Black-box QA, 2026-12-29 — rows whose field was emptied: a suggestion came back at once, with no word of where the number was from.
  const [emptied, setEmptied] = useState<Record<string, true>>({});
  const seq = useRef(0);
  const exportBusy = useRef(false);
  // Jira GRW-778 — the rows ticked for Make orders (kept across pages, refreshed as each page is read), and the action's request id.
  const router = useRouter();
  const areas = useAreas();
  const mayOpen = useMayOpen();
  const canOrder = areas.buying === true && mayOpen('/stock/orders') && writable;
  // QA fix pass 2 (#4) — the ticks and Make orders only for a viewer who is sent the cost; the Orders link stays (reading is open).
  const canMake = mayWriteOrders(canOrder, useSeesCost());
  const [ticked, setTicked] = useState<Record<string, ReorderRow>>({});
  const [making, setMaking] = useState(false);
  const [makeError, setMakeError] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReorderRow[] | null>(null);
  // The row Make orders was stopped by: its message goes once that row's number is put right.
  const stoppedBy = useRef<string | null>(null);
  const makeKey = useRef<{ key: string | null; body: string | null }>({ key: null, body: null });
  // Blind QA, 2026-12-29 — a double tap: `making` is drawn only after the saves in flight are waited for, so two taps both got past it.
  const makeBusy = useRef(false);
  // One save per row at a time: what is typed while one is in flight is queued and sent when it lands, from the row as it is THEN.
  // Blind QA (3), 2026-12-29 — kept for the page, not for this screen (`order-saves.ts`): they go on after it is left.
  const inFlight = useRef(orderSaves.inFlight);
  const queued = useRef(orderSaves.queued);
  const sent = useRef(orderSaves.sent);
  const saves = useRef(orderSaves.all);
  const dataRef = useRef<ReorderPage | null>(null);
  dataRef.current = data;
  const editsRef = useRef(edits);
  editsRef.current = edits;
  // Review, 2026-12-29 — Make orders reads the ticks, the page and what is typed as ONE render left them (see `make`).
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  // Review, 2026-12-29 — the rule's own facts, written the moment they change (state is a render behind): which rows are on screen,
  // each row as it is NOW (a save reads it there, also once the row has left the page), and the branch.
  const onPage = useRef<ReadonlySet<string>>(new Set());
  const rowNow = useRef(orderSaves.rowNow);
  const branchRef = useRef(branch);
  branchRef.current = branch;
  // Blind QA (3), 2026-12-29 — false once To buy itself was left: what could not be saved is said the next time it is opened.
  const onScreen = useRef(true);
  // Review (4), 2026-12-29 — the numbers the server has not answered for (`order-unsaved.ts`) are kept under the business. They are looked
  // at after a read; those of this page only after the first one (`opened`).
  const business = keptUnder(session);
  const opened = useRef(false);
  // Review (5), 2026-12-29 — the next read is the screen's own (the page or the category asked for is not there any more), not the person's.
  const byItself = useRef(false);
  /** What is typed for a row that is not on screen any more is dropped, and said (`leavePage`); a save still on its way is left to it. */
  const dropOffScreen = (ids: ReadonlySet<string>) => {
    onPage.current = ids;
    const left = leavePage(editsRef.current, ids, inFlight.current);
    if (left.lost.length === 0) return;
    for (const id of Object.keys(editsRef.current)) if (!(id in left.kept)) forgetUnsaved(business, id);
    setEdits((cur) => leavePage(cur, ids, inFlight.current).kept);
    setLost((cur) => [...cur, ...left.lost]);
    // Review (2) — the fields those messages were about are gone with the text: nothing is left on screen to put right.
    setExportError(null);
    setMakeError(null);
  };
  // Review (2), 2026-12-29 — a field nobody left (an iPhone tap on a button does not always take the focus out of it): what is typed
  // in it is saved as leaving it saves it, before the list changes and before Export and Make orders (`stillTyped`).
  const saveRef = useRef<(id: string, text: string) => Promise<void>>(() => Promise.resolve());
  const saveTyped = useCallback(() => stillTyped(editsRef.current).forEach(([id, text]) => void saveRef.current(id, text)), []);
  // Blind QA (2), 2026-12-29 — and before To buy itself is left (`whenLeaving`). The request lives past the screen (`keepalive`).
  useEffect(() => {
    onScreen.current = true;
    return whenLeaving(
      window,
      (closing) => {
        // A page the browser closes runs nothing after this: a number queued behind a save on its way is sent now, not after it.
        // The two may land in either order: the API keeps the one typed last (`stampTyped`).
        if (closing) inFlight.current.clear();
        // Review (6) — a screen that was left has no fields: what it still holds as typed was sent then, and may be older than the row now.
        // Only what waits behind a save goes.
        if (onScreen.current) saveTyped();
        else
          for (const [id, text] of queued.current) {
            queued.current.delete(id);
            void saveRef.current(id, text);
          }
        // This screen is gone: a save that fails from here on is said when To buy is opened again (`afterOpening`).
        if (!closing) onScreen.current = false;
      },
      () => Promise.allSettled([...saves.current]),
    );
  }, [saveTyped]);

  const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);
  const day = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

  const openedRef = useRef<(rows: ReorderRow[]) => void>(() => {});
  const load = useCallback(async () => {
    // A page, a category, the days, a branch and a reload all come through here: what is still typed is sent first. Not by a read nobody
    // asked for: a number half typed is not sent.
    if (!byItself.current) saveTyped();
    byItself.current = false;
    if (!ready) return;
    const mine = ++seq.current;
    setFailed(false);
    try {
      // Review, 2026-12-29 — the numbers on their way are saved first, so the page and its total hold them (`readAfterSaves`).
      const res = await readAfterSaves(saves.current, orderSaves.landed, () => api.reorder({ location: branch || undefined, categoryId: liveCategory || undefined, page: livePage, pageSize: PAGE_SIZE }));
      if (mine !== seq.current) return;
      if (res.rows.length === 0 && res.totals.sizes > 0 && livePage > 1) {
        const last = Math.max(1, Math.ceil(res.totals.sizes / PAGE_SIZE));
        byItself.current = last !== livePage;
        setPage(last);
      } else {
        for (const r of res.rows) rowNow.current.set(r.id, r);
        setData(res);
        setTicked((cur) => refreshTicks(cur, res.rows));
        dropOffScreen(new Set(res.rows.map((r) => r.id)));
        if (onScreen.current) openedRef.current(res.rows);
      }
    } catch (e) {
      if (mine !== seq.current) return;
      if (e instanceof ApiError && e.field === 'categoryId') {
        byItself.current = liveCategory !== '';
        setCategoryId('');
      } else setFailed(true);
    }
  }, [ready, branch, liveCategory, livePage, saveTyped]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (scope === branch) return;
    setScope(branch);
    // Fix pass — ticks are one branch's rows: Make orders must never order what is no longer on screen.
    setTicked({});
    // Review, 2026-12-29 — and so is what is typed: no row of the branch that was left is on screen (`leavePage`).
    dropOffScreen(new Set());
    // And the messages about that branch's file and orders.
    setExportError(null);
    setMakeError(null);
    makeKey.current = { key: null, body: null };
    setPage(1);
    setCategoryId('');
    setCategories([]);
    setData(null);
  }, [scope, branch]);

  // Categories belong to a branch: they are offered when exactly one branch is in view (the only one, or the one chosen).
  const oneBranch = branch || (branches.length === 1 ? (branches[0]?.id ?? '') : '');
  useEffect(() => {
    if (!oneBranch) {
      setCategories([]);
      return;
    }
    let live = true;
    api
      .productCategories(oneBranch)
      .then((rows) => live && setCategories(rows))
      .catch(() => live && setCategories([]));
    return () => {
      live = false;
    };
  }, [oneBranch]);

  const shown = (r: ReorderRow): string => fieldText(r, edits[r.id]);

  const lostOf = (one: Unsaved): Lost => ({ name: one.name, branch: branches.length > 1 ? branches.find((b) => b.id === one.branch)?.name : undefined, text: one.text });
  /**
   * A list was read: what is known of the numbers not answered for is said, once (`afterOpening`). A number of an earlier page is a line
   * above the list, never in a field; one sent by this page is in its row, with how it stands, when To buy is opened again.
   */
  openedRef.current = (rows) => {
    const first = !opened.current;
    opened.current = true;
    const pending = (id: string) => inFlight.current.has(id) || sent.current.has(id);
    const kept = unsaved(business).filter((one) => first || sentHere.get(one.id) !== one.text);
    const { saving, failed: unkept, again, plain, later } = afterOpening(kept, rows, pending);
    // Nobody has answered for it: it may be on its way still. Its row is read once more before anything is said.
    const unsure = again.filter((one) => !one.failed);
    for (const one of kept) if (!pending(one.id) && ![...unkept, ...later, ...unsure].includes(one)) forgetUnsaved(business, one.id);
    // A newer number waits behind the one on its way: that one is what was typed.
    for (const one of saving) mark(one.id, { ...lostOf(one), text: queued.current.get(one.id) ?? one.text, status: 'saving' });
    for (const one of unkept) mark(one.id, { ...lostOf(one), status: 'failed', message: lostWords([lostOf(one)], t) });
    say(again.filter((one) => one.failed), plain);
    if (unsure.length > 0) void checkAgain(unsure);
  };
  const say = (again: Unsaved[], plain: Unsaved[]) => {
    if (again.length + plain.length > 0) setEarlier((cur) => ({ again: [...(cur?.again ?? []), ...again.map(lostOf)], plain: [...(cur?.plain ?? []), ...plain.map(lostOf)] }));
  };
  /** Arrived meanwhile: the row shows it. Not: it is said. No field is touched, and nothing is sent. */
  const checkAgain = async (unsure: Unsaved[]) => {
    const { left, rows } = await lookAgain(business, unsure, (ids) => api.reorder({ ids, page: 1, pageSize: MAX_PAGE_SIZE }));
    // To buy was left: it stays kept, and is said on the page in view (`ToBuyNotice`).
    if (!onScreen.current) return;
    const { again, plain, later } = afterOpening(left, rows, () => false);
    for (const one of left) {
      forgetUnsaved(business, one.id);
      const row = rows.find((r) => r.id === one.id);
      if (!row || saveStep(row, one.text).kind !== 'same') continue;
      rowNow.current.set(row.id, row);
      saved({ id: row.id, name: one.name, branch: undefined, text: one.text, asked: row.override }, row.override);
    }
    say([...again, ...later], plain);
  };

  /**
   * Keep what the owner typed: a number is saved, an empty field clears theirs and brings the suggestion back. Reads the row as it is NOW
   * (not as the render that started it saw it), sends one save per row at a time, and never writes over what has been typed since.
   */
  const save = (id: string, text: string): Promise<void> => {
    if (inFlight.current.has(id)) {
      queued.current.set(id, text);
      return Promise.resolve();
    }
    const work = (async () => {
      let next: string | undefined = text;
      let waited = false;
      while (next !== undefined) {
        const typedText: string = next;
        next = undefined;
        inFlight.current.add(id);
        try {
          await (orderSaves.screen?.saveOnce ?? saveOnce)(id, typedText, waited);
        } finally {
          inFlight.current.delete(id);
        }
        next = queued.current.get(id);
        queued.current.delete(id);
        waited = true;
      }
    })();
    saves.current.add(work);
    void work.finally(() => saves.current.delete(work));
    return work;
  };

  saveRef.current = save;

  const clearEdit = (id: string, onlyIfText?: string) =>
    setEdits((e) => {
      if (!(id in e) || (onlyIfText !== undefined && e[id]!.text !== onlyIfText)) return e;
      const { [id]: _gone, ...rest } = e;
      return rest;
    });

  /** What a save has come to, unless something newer has been typed in the field since: that is never written over. */
  const mark = (id: string, edit: Edit) => setEdits((e) => (e[id] && e[id].text !== edit.text ? e : { ...e, [id]: edit }));
  /** Said above the bar, once: it is not kept to be said again. The first list is not read yet: it stays kept, and is said then. */
  const tell = ({ id, name, branch, text }: Omit<Answered, 'asked'>) => {
    clearEdit(id, text);
    if (!opened.current) return;
    forgetUnsaved(business, id, text);
    setLost((cur) => [...cur, { name, branch, text }]);
  };

  const saveOnce = async (id: string, text: string, waited = false) => {
    // The row as it is NOW: a number typed while another was on its way is saved from here, also once the row has left the page.
    const now = rowNow.current.get(id);
    if (!now) return;
    const r = asSent(now, sent.current);
    const one = { id, name: nameOf(r), branch: branchOf(r), text };
    const typed = { name: one.name, branch: one.branch, text };
    // Blind QA, 2026-12-29 — what is kept is `saveStep`'s to say. A text the row refuses ("2.5", "-1", "99999999") stays in the field
    // as typed, with why beside it, and nothing is sent. Its row has left the screen: it is said, not kept (`leavePage`).
    // Review (4) — a field somebody typed in, on a row whose saved number is not known, is always sent.
    // Review (6) — and so is one that waited behind a save: it was typed, maybe in a To buy that is gone.
    const edited = waited || id in editsRef.current;
    const step = saveStep(r, text, !(edited && unknownRows.has(id)));
    if (step.kind === 'refused') {
      if (!onScreen.current) return;
      if (onPage.current.has(id)) mark(id, { ...typed, status: 'invalid' });
      else tell(one);
      return;
    }
    if (step.kind === 'same') {
      // Back to the number the server holds: an earlier one that was not saved is not wanted any more. (One just sent is not answered yet.)
      if (edited && !sent.current.has(id)) forgetUnsaved(business, id);
      if (edited) settled(id, text);
      clearEdit(id, text);
      return;
    }
    const asked = step.qty;
    mark(id, { ...typed, status: 'saving' });
    sent.current.set(id, asked);
    try {
      // Review (4) — `qty` is what the API KEEPS: another number, when a newer one of this device was there first.
      const qty = await sendNumber(business, unsavedOf(now, one.name, text, asked), asked, () =>
        api.setReorderOverride({ keyId: id, from: r.from, to: r.to, qty: asked, typed: stampTyped() }),
      );
      orderSaves.landed.current += 1;
      // A newer number was sent beside this one (the page was closing, and is still here): that one says what the row holds.
      if (sent.current.get(id) !== asked) return;
      rowNow.current.set(id, withOwnerNumber(rowNow.current.get(id) ?? r, qty));
      // Never "Saved" for a number that was not kept. The next one is typed on a device with a new id, so it is not refused too.
      if (qty !== asked) forgetDevice();
      orderSaves.screen?.saved({ ...one, asked }, qty);
    } catch (e) {
      // A newer number was sent beside this one, or waits behind it: that one is the row's, and says so itself if it fails.
      if (sent.current.get(id) !== asked || queued.current.has(id)) return;
      // To buy was left: it stays kept, and is said when it is opened again.
      orderSaves.screen?.failed({ ...one, asked }, e instanceof ApiError && e.status < 500 ? e.message : t('saveFailed'));
    } finally {
      // Unless a newer number has been sent meanwhile (the page was closing).
      if (sent.current.get(id) === asked) sent.current.delete(id);
    }
  };

  /** The row holds a good number again, or none: what Make orders said of it goes, and an emptied field says what came back. */
  const settled = (id: string, text: string) => {
    if (stoppedBy.current === id) setMakeError(null);
    if (text.trim() === '') setEmptied((cur) => ({ ...cur, [id]: true }));
  };

  const saved = (one: Answered, qty: number | null) => {
    const { id, text, asked } = one;
    // The change in what goes on the order is worked out from the row as it is when the answer lands, so two quick saves cannot count the same
    // old number twice.
    setData((d) => {
      if (!d) return d;
      let delta = 0;
      let edited = d.totals.edited;
      const rows = d.rows.map((x) => {
        if (x.id !== id) return x;
        const order = qty ?? x.suggested;
        delta = (order ?? 0) - (x.order ?? 0);
        edited += (qty !== null ? 1 : 0) - (x.override !== null ? 1 : 0);
        return withOwnerNumber(x, qty);
      });
      return { ...d, rows, totals: { ...d.totals, toOrder: d.totals.toOrder + delta, edited } };
    });
    // Review, 2026-12-29 — a ticked row's copy carries the number too: it is what Make orders sends when the row is not on the page in view.
    setTicked((cur) => saveInTicks(cur, id, qty));
    // The number now lives in the row; the field shows it from there. What was typed is dropped only if nothing newer has been typed.
    clearEdit(id, text);
    if (qty !== asked) return tell(one);
    settled(id, text);
    setJustSaved((j) => ({ ...j, [id]: true }));
    setTimeout(() => setJustSaved(({ [id]: _gone, ...rest }) => rest), 2000);
  };

  // Review, 2026-12-29 — the row left the screen while this was on its way: it is said, not kept (`leavePage`).
  const notSaved = (one: Answered, message: string) => {
    if (onPage.current.has(one.id)) mark(one.id, { name: one.name, branch: one.branch, text: one.text, status: 'failed', message });
    else tell(one);
  };

  // The screen in view is told how a save ended, and saves what waits behind it, also when a To buy that is gone sent it.
  useEffect(() => {
    const mine = { saveOnce, saved, failed: notSaved };
    orderSaves.screen = mine;
    return () => {
      if (orderSaves.screen === mine) orderSaves.screen = null;
    };
  });

  const exportFile = async () => {
    if (exportBusy.current) return;
    exportBusy.current = true;
    setExporting(true);
    setExportError(null);
    const at = branchRef.current;
    try {
      // The file carries what the owner has typed, so what is still on its way is waited for first — and a number that could not be saved is said
      // so, rather than left out of the file without a word.
      saveTyped();
      await Promise.allSettled([...saves.current]);
      // Review, 2026-12-29 — the branch was changed while this waited: no message and no file for the branch that was left.
      if (branchRef.current !== at) return;
      // Only a field ON SCREEN stops the file: nothing typed is kept for a row that is not (`leavePage`).
      if (heldOnPage(editsRef.current, dataRef.current?.rows ?? [])) {
        setExportError(t('fixBeforeExport'));
        return;
      }
      const csv = await api.reorderCsv({ location: branch || undefined, categoryId: liveCategory || undefined });
      if (branchRef.current !== at) return;
      const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'what-to-order.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      if (branchRef.current !== at) return;
      setExportError(e instanceof ApiError && e.status < 500 ? e.message : t('exportFailed'));
    } finally {
      exportBusy.current = false;
      setExporting(false);
    }
  };

  /**
   * Jira GRW-778 FR-01 — Make orders: each ticked row's number (what is typed, else what the row says), grouped by the API into one
   * draft per supplier. Rows with no supplier are asked about first ("Who do you buy this from?", AC-02). The numbers still being
   * saved are waited for, as the file's are.
   *
   * Review, 2026-12-29 — the number is the one the row's Order field SHOWS (`order-line.ts`). It was read from the copy of the row
   * made at the tick, which a later save never changed: tick, type 12, "Saved", Make orders → "order at least 1" beside a 12; or an
   * order for the suggestion the owner had just typed over. The ticks, the page and what is typed are read from the refs AFTER the
   * wait, never from this render's own `ticked`: one render writes all three, so they agree — either the save has not been drawn
   * yet (what is typed is still there, and is used) or it has (the row and the copy carry the number).
   */
  const make = (picks: Record<string, string> = {}) => oneAtATime(makeBusy, () => makeNow(picks));
  const makeNow = async (picks: Record<string, string>) => {
    setMakeError(null);
    const at = branchRef.current;
    saveTyped();
    await Promise.allSettled([...saves.current]);
    // Review, 2026-12-29 — the branch was changed while this waited: no order and no message for the branch that was left.
    if (branchRef.current !== at) return;
    const now = orderLines(tickedRef.current, dataRef.current?.rows ?? [], editsRef.current);
    const rows = now.map((l) => l.row);
    stoppedBy.current = null;
    const lines: Array<{ keyId: string; qty: number; supplierId?: string }> = [];
    for (const { row: r, qty, problem } of now) {
      // Blind QA, 2026-12-29 — a field the row refuses ("2.5", "99999999"): say which product and the real reason, and make nothing.
      if (problem || qty === null) stoppedBy.current = r.id;
      if (problem) return setMakeError(t('rowWhy', { name: nameOf(r), why: numberWords(problem) }));
      // No number in the field (or a 0): ask for one. Nothing is sent, so there is never an order line of 0.
      if (qty === null) return setMakeError(t('needQty', { name: nameOf(r) }));
      lines.push({ keyId: r.id, qty, ...(picks[r.id] ? { supplierId: picks[r.id] } : {}) });
    }
    const unknown = rows.filter((r) => !r.supplierId && !picks[r.id]);
    if (unknown.length > 0) return setAsking(unknown);
    // Fix pass — the same ticks and numbers keep their id across a retry; changed ones are a new action.
    const idempotencyKey = keyForBody(makeKey.current, JSON.stringify(lines));
    setMaking(true);
    try {
      const { orders } = await api.makeSupplierOrders({ lines, idempotencyKey });
      // Ordered as typed: a number whose save had failed is not said to be missing afterwards.
      for (const line of lines) forgetUnsaved(business, line.keyId);
      makeKey.current = { key: null, body: null };
      setTicked({});
      setAsking(null);
      router.push(orders.length === 1 ? `/stock/orders/${orders[0]!.id}` : `/stock/orders?made=${orders.length}`);
    } catch (e) {
      // A dropped answer already made the orders: not an error — go to them.
      if (isStockRepeat(e)) {
        makeKey.current = { key: null, body: null };
        setTicked({});
        setAsking(null);
        router.push('/stock/orders');
        return;
      }
      const body = e instanceof ApiError ? (e.body as { error?: string; keys?: string[] } | undefined) : undefined;
      if (e instanceof ApiError && e.status < 500) makeKey.current = { key: null, body: null };
      // Review, 2026-12-29 — refused after the branch was changed: no message here about the branch that was left.
      if (branchRef.current !== at) return;
      // A supplier archived since the list was read: ask for those rows again.
      if (body?.error === 'supplier_needed' && body.keys) {
        setAsking(rows.filter((r) => body.keys!.includes(r.id)));
        return;
      }
      setMakeError(e instanceof ApiError && e.status < 500 ? e.message : t('makeFailed'));
    } finally {
      setMaking(false);
    }
  };
  const tickedCount = Object.keys(ticked).length;

  const nameOf = (r: ReorderRow) => (r.sizeLabel ? t('sizeOf', { name: r.name, size: r.sizeLabel }) : r.name);
  // Review (2) — the same product can be at two branches: its branch is named when the shop has more than one.
  const branchOf = (r: ReorderRow) => (branches.length > 1 ? r.branchName : undefined);
  // Blind QA, 2026-12-29 — why a typed text is refused, in the product sheet's words; the limit is said as a number.
  const numberWords = (why: NumberProblem) => (why === 'notWhole' ? t('wholeOnly') : t('tooLarge', { max: count(MAX_ORDER_NUMBER) }));
  // Owner, 2026-12-29 — "Low: 2 left, you asked to be warned at 2": why a row with no sales to go on is on the list.
  const lowWords = (low: { stock: number; at: number }) => t('lowReason', { stock: low.stock, at: count(low.at) });
  const reason = (r: ReorderRow): string => {
    // Owner, 2026-11-28 — where last year has nothing to compare, the number is from the shop's last 30 days, and the row says so.
    if (r.basis === 'recent') return t('recentBasis', { sold: count(r.soldRecent ?? 0), stock: count(r.stock) });
    const key = reasonKey(r);
    if (key === 'lowReason') return lowWords(lowReason(r)!);
    if (key === 'noBasisLeft' || key === 'typedReason') return t(key, { stock: count(r.stock) });
    return r.soldLastYear === null
      ? t('noBasis', { stock: count(r.stock) })
      : t('basis', { sold: count(r.soldLastYear), from: day(r.lastYearFrom), to: day(r.lastYearTo), stock: count(r.stock) });
  };
  // Blind QA, 2026-12-29 — a shop with no sizes read "3 sizes have run out": the rows are named for what the list holds.
  const noun = data ? listNoun(data.totals, data.rows) : 'items';
  const outWords = (n: number) => (noun === 'sizes' ? t('withoutBasis', { count: n }) : noun === 'products' ? t('withoutBasisProducts', { count: n }) : t('withoutBasisItems', { count: n }));
  const totalWords = (said: { units: string; sizes: number }) => (noun === 'sizes' ? t('total', said) : noun === 'products' ? t('totalProducts', said) : t('totalItems', said));
  const nounWords = noun === 'sizes' ? t('nounSizes') : noun === 'products' ? t('nounProducts') : t('nounItems');
  const runsOut = (r: ReorderRow) => {
    const out = shelfDaysLeft(r);
    return out === null ? null : out === 'out' ? { text: t('outOfStock'), out: true } : { text: t('runsOut', { days: out }), out: false };
  };

  // Review, 2026-12-29 — ONE message for what was typed and is gone unsaved: up to three products, each with what
  // was typed, and how many more (`lostWords`). Said where the Export message is; and under the list's place when the branch in view has no list (no bar).
  const listDrawn = !failed && data !== null && !stale && data.totals.sizes > 0;
  const lostNote = lost.length > 0 ? (
    <p className="srp-error" role="alert">
      {lostWords(lost, t)}{' '}
      <button type="button" className="ro-retry" onClick={() => setLost([])}>
        {t('lostOk')}
      </button>
    </p>
  ) : null;

  return (
    <div className="srp ro">
      {/* Owner's review 2026-11-13 — on "All branches" with the categories still loading this was an empty card. */}
      {oneBranch || categories.length > 0 ? (
        <div className="srp-toolbar">
          {oneBranch ? (
          <button type="button" className="btn btn-ghost srp-export" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((o) => !o)}>
            {t('howFarAhead')}
          </button>
        ) : null}

        {categories.length > 0 ? (
          <select
            className="input srp-select"
            aria-label={t('categoryLabel')}
            value={liveCategory}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('allCategories')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
        </div>
      ) : null}
      {settingsOpen && oneBranch ? <Rules branchId={oneBranch} writable={writable} noun={noun} onChanged={() => void load()} /> : null}

      {earlier ? (
        <p className="srp-error" role="alert">
          {[earlier.again.length > 0 ? `${lostWords(earlier.again, t)} ${t('lostAgain', { count: earlier.again.length })}` : '', lostWords(earlier.plain, t)].filter(Boolean).join(' ')}{' '}
          <button type="button" className="ro-retry" onClick={() => setEarlier(null)}>
            {t('lostOk')}
          </button>
        </p>
      ) : null}

      {failed ? (
        <div className="ord-state" role="alert">
          <p>{t('loadError')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : data === null || stale ? (
        <ul className="srp-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="srp-card srp-skeleton" />
          ))}
        </ul>
      ) : data.totals.sizes === 0 ? (
        <div className="srp-empty" role="status">
          <p className="srp-empty-title">{t('nothing')}</p>
          <p className="srp-hint">{t('nothingHint')}</p>
        </div>
      ) : (
        <>
          {/* Owner's review 2026-11-13 — the explanation (`model`) is the header's ⓘ now; the warning is one line. */}
          {/* One plain line saying where the numbers came from, only when it is not last year. */}
          {(data.totals.fromRecent ?? 0) > 0 ? <p className="srp-hint ro-warn">{t('fromRecent')}</p> : null}
          {data.totals.withoutBasis > 0 ? <p className="srp-warn ro-warn">{outWords(data.totals.withoutBasis)}</p> : null}
          <ul className="srp-list">
            {data.rows.map((r) => {
              const edit = edits[r.id];
              const why = runsOut(r);
              const low = lowLineBelow(r);
              // Read from the text itself: it shows as soon as the text is refused, and goes as soon as it is put right.
              const problem = edit ? numberProblem(edit.text) : null;
              return (
                <li key={r.id} className="srp-card ro-row">
                  {canMake ? (
                    <label className="sor-tick">
                      <input
                        type="checkbox"
                        aria-label={t('tick', { name: nameOf(r) })}
                        checked={r.id in ticked}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setTicked((cur) => tickRow(cur, r, on));
                        }}
                      />
                    </label>
                  ) : null}
                  <div className="ro-main">
                    <h2 className="srp-name">
                      {nameOf(r)}
                      {/* "All branches" of a business with several: each branch reorders its own shelf (sports-shop QA). */}
                      {branchContext.ready && branchContext.multi && branchContext.choice === null && r.branchName ? (
                        <span className="srp-branch"> · {r.branchName}</span>
                      ) : null}
                    </h2>
                    <p className="srp-hint">{reason(r)}</p>
                    {/* Owner, 2026-12-27 — why order with 50 on the shelf: how long the shelf lasts at the last 30 days' pace. */}
                    {why ? <p className={`ro-runs${why.out ? ' is-out' : ''}`}>{why.text}</p> : null}
                    {/* Owner, 2026-12-29 — a row with a number from its sales that is also at its "Warn me at" count says so. */}
                    {low ? <p className="srp-warn">{lowWords(low)}</p> : null}
                    {/* Jira GRW-778 AC-03 — already asked for on an open order; the suggestion is already lowered by it. */}
                    {(r.onOrder ?? 0) > 0 ? <p className="sor-on-order">{t('onOrder', { n: count(r.onOrder ?? 0) })}</p> : null}
                    {r.soldOutLastYear ? <p className="srp-warn">{t('soldOut')}</p> : null}
                    {r.override !== null && r.suggested !== null && r.override !== r.suggested ? <p className="srp-hint">{t('suggestedWas', { n: count(r.suggested) })}</p> : null}
                    {emptied[r.id] && !edit && r.override === null && r.suggested !== null ? (
                      <p className="srp-hint" role="status">
                        {t('backToSuggested', { n: count(r.suggested) })}
                      </p>
                    ) : null}
                    {problem ? (
                      // Beside the field, in the product sheet's words and look (amber `field-error`, the field's own border).
                      <p id={`ro-bad-${r.id}`} className="field-error" role="alert">
                        {numberWords(problem)}
                      </p>
                    ) : edit?.status === 'failed' ? (
                      <p className="srp-error" role="alert">
                        {edit.message}{' '}
                        <button type="button" className="ro-retry" onClick={() => void save(r.id, edit.text)}>
                          {t('retry')}
                        </button>
                      </p>
                    ) : null}
                  </div>
                  <label className="ro-field">
                    <span className="ro-label">{t('orderLabel')}</span>
                    <input
                      className={`input ro-input${problem ? ' field-invalid' : ''}`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={shown(r)}
                      placeholder={r.suggested === null ? '' : String(r.suggested)}
                      disabled={!writable}
                      aria-label={t('orderFor', { name: nameOf(r) })}
                      aria-invalid={problem !== null || edit?.status === 'failed'}
                      aria-describedby={problem ? `ro-bad-${r.id}` : undefined}
                      onChange={(e) => setEdits((cur) => ({ ...cur, [r.id]: { name: nameOf(r), branch: branchOf(r), text: e.target.value, status: 'typing' } }))}
                      onBlur={(e) => void save(r.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                    <span className="ro-state" aria-live="polite">
                      {problem ? '' : edit?.status === 'typing' || edit?.status === 'saving' ? t('unsaved') : justSaved[r.id] ? t('saved') : ''}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <Pagination page={livePage} total={data.totals.sizes} pageSize={PAGE_SIZE} noun={nounWords} onChange={setPage} />
          <div className="srp-bar ro-bar">
            {lostNote}
            {exportError ? (
              <p className="srp-error" role="alert">
                {exportError}
              </p>
            ) : null}
            <p className="ro-total" role="status">
              {totalWords({ units: count(countedTotal(data.totals.toOrder, data.rows, edits)), sizes: data.totals.sizes })}
            </p>
            {canMake && tickedCount > 0 ? (
              <div className="sor-make">
                {makeError && !asking ? (
                  <p className="srp-error" role="alert">
                    {makeError}
                  </p>
                ) : null}
                <button type="button" className="btn btn-primary" disabled={making} onClick={() => void make()}>
                  {making ? t('making') : t('makeOrders', { n: tickedCount })}
                </button>
                <button type="button" className="btn btn-ghost" disabled={making} onClick={() => setTicked({})}>
                  {t('clearTicks')}
                </button>
              </div>
            ) : null}
            <button type="button" className="btn btn-primary srp-export" disabled={exporting} onClick={() => void exportFile()}>
              {exporting ? t('exporting') : t('export')}
            </button>
          </div>
        </>
      )}
      {listDrawn ? null : lostNote}
      <div className="srp-links">
        <AppLink className="btn btn-ghost srp-export" href="/stock/sellers">
          {t('toSellers')}
        </AppLink>
        {canOrder ? (
          <AppLink className="btn btn-ghost srp-export" href="/stock/orders">
            {t('ordersLink')}
          </AppLink>
        ) : null}
      </div>
      {asking ? (
        <MakeOrdersSheet
          rows={asking}
          busy={making}
          error={makeError}
          onMake={(picks) => void make(picks)}
          onClose={() => {
            setAsking(null);
            setMakeError(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** How long an order takes to land, and how long it has to last, per category. Both are the owner's; unset means the platform's. */
function Rules({ branchId, writable, noun, onChanged }: { branchId: string; writable: boolean; noun: ListNoun; onChanged: () => void }) {
  const t = useTranslations('products.reorder');
  const [rules, setRules] = useState<{ defaults: { leadDays: number; coverDays: number }; rules: ReorderRule[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api
      .reorderRules(branchId)
      .then(setRules)
      .catch(() => setFailed(true));
  }, [branchId]);
  useEffect(() => {
    // The newest answer wins: a slower reply for the branch that was left must not show its categories under the one now in view.
    let live = true;
    setRules(null);
    setFailed(false);
    api
      .reorderRules(branchId)
      .then((res) => live && setRules(res))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [branchId]);
  if (failed)
    return (
      <div className="ord-state" role="alert">
        <p>{t('loadError')}</p>
        <button type="button" className="btn" onClick={load}>
          {t('retry')}
        </button>
      </div>
    );
  if (!rules) return <p className="srp-hint">{t('loading')}</p>;
  if (rules.rules.length === 0) {
    // Code review, 2026-12-29 — "…are used for every size" was said to a shop with no sizes: the rows are named as the list names them.
    const said = { lead: rules.defaults.leadDays, cover: rules.defaults.coverDays };
    return <p className="srp-hint">{noun === 'sizes' ? t('noCategories', said) : noun === 'products' ? t('noCategoriesProducts', said) : t('noCategoriesItems', said)}</p>;
  }
  return (
    <section className="srp-totals" aria-label={t('howFarAhead')}>
      <p className="srp-hint">{t('rulesHint', { lead: rules.defaults.leadDays, cover: rules.defaults.coverDays })}</p>
      {rules.rules.map((r) => (
        <RuleRow
          key={r.categoryId}
          rule={r}
          writable={writable}
          onSaved={(next) => setRules((cur) => (cur ? { ...cur, rules: cur.rules.map((x) => (x.categoryId === next.categoryId ? next : x)) } : cur))}
          onChanged={onChanged}
        />
      ))}
    </section>
  );
}

function RuleRow({ rule, writable, onSaved, onChanged }: { rule: ReorderRule; writable: boolean; onSaved: (r: ReorderRule) => void; onChanged: () => void }) {
  const t = useTranslations('products.reorder');
  const [lead, setLead] = useState(String(rule.effectiveLeadDays));
  const [cover, setCover] = useState(String(rule.effectiveCoverDays));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const run = async (leadDays: number | null, coverDays: number | null) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await api.setReorderRule({ categoryId: rule.categoryId, leadDays, coverDays });
      onSaved(next);
      setLead(String(next.effectiveLeadDays));
      setCover(String(next.effectiveCoverDays));
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : t('saveFailed'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  // Blind QA, 2026-12-29 — these dropped everything but digits too ("2.5" days became 25): the fields keep what is typed, read as the
  // Order field is read (Hindi digits as 0–9), and say so when it is not a whole number. Save stays off until both are days.
  // Blind QA (2) — 1000, or 0 days to cover, only turned Save grey: each field says its own limits (`DaysField`).
  const [{ days: leadDays }, { days: coverDays }] = [readDays(lead, LEAD_DAYS), readDays(cover, COVER_DAYS)];
  return (
    <div className="ro-rule">
      <h3 className="ro-rule-name">{rule.name}</h3>
      <div className="ro-rule-fields">
        <DaysField label={t('leadLabel')} text={lead} range={LEAD_DAYS} disabled={!writable || busy} onText={setLead} />
        <DaysField label={t('coverLabel')} text={cover} range={COVER_DAYS} disabled={!writable || busy} onText={setCover} />
      </div>
      {error ? (
        <p className="srp-error" role="alert">
          {error}
        </p>
      ) : null}
      {writable ? (
        <div className="ro-rule-actions">
          <button type="button" className="btn" disabled={busy || leadDays === null || coverDays === null} onClick={() => void run(leadDays, coverDays)}>
            {t('saveRule')}
          </button>
          {rule.leadDays !== null ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(null, null)}>
              {t('useDefaults')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One days field: what is typed stays as typed, and what is not a whole number within its limits is said under it, never only by a grey Save. */
function DaysField({ label, text, range, disabled, onText }: { label: string; text: string; range: DaysRange; disabled: boolean; onText: (text: string) => void }) {
  const t = useTranslations('products.reorder');
  const id = useId();
  const { wrong } = readDays(text, range);
  return (
    <div className="ro-rule-field">
      <label className="ro-field">
        <span className="ro-label">{label}</span>
        <input
          className={`input ro-input${wrong ? ' field-invalid' : ''}`}
          inputMode="numeric"
          value={text}
          disabled={disabled}
          aria-invalid={wrong}
          aria-describedby={wrong ? id : undefined}
          onChange={(e) => onText(e.target.value)}
        />
      </label>
      {wrong ? (
        <p id={id} className="field-error" role="alert">
          {t('daysRange', range)}
        </p>
      ) : null}
    </div>
  );
}
