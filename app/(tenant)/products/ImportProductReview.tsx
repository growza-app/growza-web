'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import type { Product, ProductImportResult, ShelfSize } from '../lib/api-types';
import { IconChevronRight } from '../components/icons';
import { useAreas, useSession } from '../components/SessionProvider';
import { businessToday } from '../lib/kitchen-units';
import { afterSend, bodyPrint, newFileSend, planSend, saidWith, savedNotSeen, sendOutcome, sentBefore, setAside, type FileSend } from './import-once';
import { drawnCells, type HeldRow } from './review-cells';
import {
  answeredRows,
  changesNothing,
  codeHolder,
  needsSizes,
  costChange,
  countDrafts,
  differingCell,
  hasStockToChoose,
  isNewSizeRow,
  isSized,
  isSizeRow,
  matchExisting,
  MAX_NEW_CATEGORIES,
  newCategoryNames,
  newSizeStock,
  notOffered,
  onShelfNow,
  problemField,
  refusedAsThere,
  reviewProblems,
  rowLoss,
  rowNote,
  rupeeText,
  skipProblemRows,
  updateNamedRows,
  stockNotApplied,
  stockToAdd,
  toItems,
  type Field,
  type ProductDraft,
  type ProductProblem,
} from './product-import';

type Filter = 'all' | 'fix' | 'existing' | 'skipped';

/** The cells the owner can open a row to fix, in the order they are drawn. `numeric` ones bring up the number keypad. */
const EDITABLE: { key: keyof ProductDraft & string; field: 'name' | 'brand' | 'size' | 'colour' | 'price' | 'stock' | 'barcode' | 'gst' | 'hsn' | 'cost' | 'sku' | 'category' | 'lowStock' | 'expiry' | 'batch'; numeric?: 'numeric' | 'decimal' }[] = [
  { key: 'name', field: 'name' },
  { key: 'brand', field: 'brand' },
  { key: 'size', field: 'size' },
  { key: 'colour', field: 'colour' },
  { key: 'price', field: 'price', numeric: 'decimal' },
  { key: 'stock', field: 'stock', numeric: 'numeric' },
  { key: 'barcode', field: 'barcode' },
  { key: 'gst', field: 'gst', numeric: 'decimal' },
  { key: 'hsn', field: 'hsn', numeric: 'numeric' },
  { key: 'cost', field: 'cost', numeric: 'decimal' },
  { key: 'sku', field: 'sku' },
  { key: 'category', field: 'category' },
  { key: 'lowStock', field: 'lowStock', numeric: 'numeric' },
  // Jira GRW-783 — the date on the pack and the batch of the stock a row adds (a product kept by date only).
  { key: 'expiry', field: 'expiry' },
  { key: 'batch', field: 'batch' },
];

/** How many rows that are already on the shelf the refusal names; the rest are counted ("and 12 more"). */
const NAMED = 5;

/** The cells drawn by what the row is, whatever the list of fields offered here says. */
const ROW_RULED: ReadonlySet<string> = new Set(['size', 'colour', 'expiry', 'batch']);

/**
 * Review by exception, as the price-list import does it: a long list is mostly right, so a row is one line of text
 * and only opens into fields when something is wrong with it or the owner taps it. The count on the button is the
 * count of rows that block it, and the button takes you to the first.
 *
 * A row that is not going in — a negative number, a repeat, one the owner skipped — says so on its line, and is
 * listed again after the import.
 */
export function ImportProductReview({
  drafts,
  setDrafts,
  shelf,
  sizes = [],
  categories,
  branchId,
  addStock,
  setAddStock,
  sizesOn = false,
  without,
  onRecheck,
  sent,
  fileId,
  onSentChange,
  stockNote,
  sizesUnread,
  onBack,
  onImported,
}: {
  drafts: ProductDraft[];
  setDrafts: (fn: (prev: ProductDraft[]) => ProductDraft[]) => void;
  shelf: Product[];
  /** QA 2026-12-01 bug 1 — the branch's sizes with their codes; empty while they load. */
  sizes?: ShelfSize[];
  /** The names of the categories the branch already has. */
  categories: string[];
  branchId: string;
  /** Add the file's counts to the shelf's for products already on it, instead of leaving those counts alone. */
  addStock: boolean;
  setAddStock: (on: boolean) => void;
  /** Jira GRW-770 — products can have sizes here: a new product's rows may name a size and a colour. */
  sizesOn?: boolean;
  /**
   * Code review 2026-12-29, sixth pass #1 · #2 — the fields that are not offered here (`notOffered`, the list the match was made
   * without): the review draws no cell for them. A viewer who is not sent cost had a "Bought for" box whose value the API dropped.
   */
  without?: readonly Field[];
  /**
   * Retail QA 2026-12-29 (blind QA, point 1) — reads the shelf again and matches the rows against it ("Check again"): somebody
   * added the file's products while it was being checked here.
   */
  onRecheck?: (leaveCounts?: boolean) => Promise<void>;
  /**
   * Code review 2026-12-29, eighth pass — this file's request id and what was sent under it, kept by the dialog: Back and Next
   * draw this review again, and its own id was lost with it, so a saved import was sent again as a new one.
   */
  sent?: FileSend;
  /** Code review 2026-12-29 — the print of the file's headings and rows: the same file is known by it, whatever its items are by now. */
  fileId?: string;
  /** QA 2026-12-29 — told after each change of `sent`, so the dialog keeps it over a reload or a closed tab (the device's storage). */
  onSentChange?: () => void;
  /** Why the stock choice was put back to "Leave counts as they are" (a row of the file is on the shelf now), or null. */
  stockNote?: string | null;
  /** The shelf's sizes could not be read (not: it has none). With a size row of a product on the shelf, Import waits for a read. */
  sizesUnread?: boolean;
  onBack: () => void;
  onImported: (result: ProductImportResult) => void;
}) {
  const t = useTranslations('products.import');
  const [busy, setBusy] = useState(false);
  // Code review 2026-12-29, twelfth pass — the dialog can be closed while Import runs. The answer then comes to a screen nobody
  // sees: it does not take the kept id away, so the dialog that opens next reads the file as "not sure" (the shelf first).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Code review 2026-12-29, tenth pass — what to press with Import, kept apart from what happened: it is not said while Import is off.
  const [errorNext, setErrorNext] = useState<string | null>(null);
  const say = (text: string | null, next: string | null = null) => {
    setError(text);
    setErrorNext(next);
  };
  // Retail hardening 2026-11-28 — one request id per FILE: the same file sent again after a lost answer adds nothing twice.
  const own = useRef<FileSend>(newFileSend());
  const slot = sent ?? own.current;
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<number | null>(null);
  // Black-box QA 2026-12-29 — the row the person is typing in: its box stays as it is until they leave it (`review-cells`).
  const [held, setHeld] = useState<HeldRow | null>(null);
  const rowRefs = useRef(new Map<number, HTMLLIElement>());
  // QA 2026-12-01 D3 — a row opened by its problem shows the field the problem is about; these rows show every field.
  const [allFields, setAllFields] = useState<ReadonlySet<number>>(() => new Set());
  // QA 2026-12-01 bug 1 — a code the API refused that the review could not see (another person saved it meanwhile):
  // kept against its row while the row still carries it, so the row can be fixed or skipped like any other problem.
  const [refused, setRefused] = useState<{ row: number; field: 'barcode' | 'sku'; value: string }[]>([]);
  // Retail QA 2026-12-29 (blind QA, point 1) — what the API refused is said in the footer that stays on screen, and takes the
  // focus: it was drawn under that footer, so Import seemed to do nothing. `there`: the rows are already on the shelf, and
  // "Check again" reads it; `errorAt`: the row the message is about, for "Show row".
  const alertRef = useRef<HTMLDivElement>(null);
  const [there, setThere] = useState(false);
  const [errorAt, setErrorAt] = useState<number | null>(null);
  const [rechecking, setRechecking] = useState(false);
  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  /*
   * A kitchen (`catalog.stock_counted` off) imports its MENU: the names, the prices, the categories are the whole
   * point of a file. A Stock column in one is read and then dropped, here in ONE place rather than at each of the
   * six things below that would otherwise honour it — so no count is offered, none is asked about, none is sent,
   * and a silly number in that column cannot block a menu that is otherwise fine. The API drops it too
   * (`importProducts`), which is the boundary; this is so the owner is never shown a count to decide about.
   */
  const counted = useAreas().stock;
  const rows = useMemo(() => (counted ? drafts : drafts.map((d) => ({ ...d, stock: '' }))), [counted, drafts]);
  const adding = counted && addStock;
  const today = businessToday(useSession()?.timezone);
  const notHere: readonly string[] = without ?? notOffered({ sizesOn, suppliersOn: true, expiryOn: true, counted, seesCost: true });

  const problems = useMemo(() => {
    const found = reviewProblems(rows, shelf, { addStock: adding, sizesOn, sizes, today });
    return found.map((p, i): ProductProblem | null => {
      const d = rows[i]!;
      if (p || d.skip) return p;
      const hit = refused.find((r) => r.row === d.row && d[r.field].trim().toLowerCase() === r.value);
      return hit ? (hit.field === 'barcode' ? 'barcodeTaken' : 'skuTaken') : null;
    });
  }, [rows, shelf, adding, sizesOn, sizes, today, refused]);
  const counts = useMemo(() => countDrafts(rows, problems, sizes, adding), [rows, problems, sizes, adding]);
  // Code review 2026-12-29, twelfth pass — rows asked about only for their name: two or more get one "Update all N".
  const namedCount = problems.filter((p) => p === 'codeOnOther').length;
  // Retail QA 2026-12-29 — the file has an Expiry or Batch column that is read here: a new product's row shows both cells.
  const fileHasDates = counted && rows.some((d) => d.expiry.trim() !== '' || d.batch.trim() !== '');
  // QA 2026-12-29 — what the summary says is about the rows that go in: not the ones that wait for an answer about their name.
  const answered = useMemo(() => answeredRows(rows), [rows]);
  const newCategories = useMemo(() => newCategoryNames(answered, categories), [answered, categories]);
  const tooManyCategories = newCategories.length > MAX_NEW_CATEGORIES;
  // By the branch's own sizes: a NEW size of a product on the shelf opens with the file's count, so it is not "not used".
  const stockUnused = stockNotApplied(answered, adding, sizes);
  const stockChoice = counted && hasStockToChoose(rows, sizes);
  const stockAdding = stockToAdd(answered, sizes);
  const stockOpening = newSizeStock(answered, sizes);
  // One who is not sent what things cost is told nothing about cost (no "Bought for" cell either).
  const seesCost = !notHere.includes('cost');
  const chipCount: Record<Filter, number> = { all: rows.length, fix: counts.fix, existing: counts.update, skipped: counts.skipped };
  // A filter whose rows have all been fixed would show an empty list; go back to the whole one instead — once the last one is left.
  const shown: Filter = filter !== 'all' && chipCount[filter] === 0 && !held ? 'all' : filter;
  const visible = rows
    .map((draft, index) => ({ draft, index, problem: problems[index] ?? null }))
    .filter(({ draft, index, problem }) => held?.at === index || (shown === 'fix' ? problem !== null : shown === 'existing' ? !draft.skip && !!draft.existing && problem !== 'codeOnOther' : shown === 'skipped' ? draft.skip : true));
  const toSave = counts.create + counts.update;
  const itemsNow = () => toItems(rows, adding, { size: t('fields.size'), colour: t('fields.colour') }, sizes);
  const bodyOf = (items: ReturnType<typeof itemsNow>) => JSON.stringify({ branchId, items });
  // QA 2026-12-29 — this very file was sent, and nobody saw the end of it: it may be on the shelf, and is not saved twice. Nothing is
  // then said of what Import will change ("15 → 20" was said, and 15 stayed 15). Not while it is on its way.
  const repeat = !busy && slot.key !== null && sentBefore(slot, fileId ?? bodyPrint(bodyOf(itemsNow())));

  const update = (i: number, patch: Partial<ProductDraft>) =>
    setDrafts((prev) =>
      prev.map((d, idx) => {
        if (idx !== i) return d;
        const next = { ...d, ...patch };
        // Naming a different product, code or size may make this row a correction of one already on the shelf.
        if (['name', 'barcode', 'sku', 'size', 'colour'].some((k) => k in patch)) next.existing = matchExisting(next, shelf, sizes);
        // "Update Horlicks" was said of the name that stood there: another name is asked about again.
        if ('name' in patch) next.sameAs = undefined;
        return next;
      }),
    );

  const chooseStock = (on: boolean) => {
    // "The counts in the file will not be added" was said of the other choice.
    if (on !== addStock && (error === t('importMaySaved') || error === t('importWasSaved'))) say(null);
    setAddStock(on);
  };

  const reveal = (index: number) => {
    setHeld(null);
    setFilter('all');
    setEditing(index);
    window.setTimeout(() => rowRefs.current.get(index)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    setErrorNext(null);
    setThere(false);
    setErrorAt(null);
    const items = itemsNow();
    // The same file, or the same rows, counts and choice, keeps its id (the API says how it ended); anything else is a new action.
    const plan = planSend(slot, bodyOf(items), Date.now(), fileId);
    if (!plan.send) {
      // No answer came back for what was sent before, and this is not the same: it may be on the shelf. Read the shelf first, put
      // the choice back to "Leave counts as they are", and let the person look before anything is sent.
      try {
        await onRecheck?.(true);
        setAside(slot);
        if (alive.current) onSentChange?.();
        say(t('importMaySaved'), t('importMaySavedNext'));
      } catch {
        say(t('recheckFailed'), t('recheckFailedNext'));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Kept before the request goes: a tab closed from here on leaves its id behind.
    onSentChange?.();
    try {
      const done = await api.importProducts(branchId, items, plan.key);
      // The id is kept until "Import finished" is closed (the dialog does it). A dialog that was closed meanwhile shows no answer.
      if (alive.current) savedNotSeen(slot, bodyOf(items), fileId);
      onImported(done);
    } catch (err) {
      const outcome = sendOutcome(err);
      afterSend(slot, outcome);
      // Eleventh pass — "already saved": what was sent before under this id is on the shelf, and this is not it. The shelf is read
      // at once, "Leave counts as they are" is put back, and the person looks before anything goes under a new id.
      if (outcome === 'savedBefore') {
        try {
          await onRecheck?.(true);
          afterSend(slot, 'refused');
          say(t('importWasSaved'), t('importMaySavedNext'));
        } catch {
          say(t('recheckFailed'), t('recheckFailedNext'));
        }
        return;
      }
      // The API names the row of the file it objected to; take the owner to it rather than leave them to hunt.
      const body = err instanceof ApiError ? (err.body as { row?: unknown; field?: unknown; reason?: unknown } | undefined) : undefined;
      // Somebody added these products while the file was being checked: every such row is named (the API sends them all), and
      // "Check again" reads the shelf, so they become corrections of what is there. Nothing was saved: the next Import is a new one.
      const gone = refusedAsThere(body, rows);
      if (gone) {
        const names = gone.slice(0, NAMED).map((r) => t('rowName', { name: r.name || t('unnamed'), row: r.row }));
        if (gone.length > NAMED) names.push(t('alreadyThereMore', { count: gone.length - NAMED }));
        setThere(true);
        setError(t(counted ? 'alreadyThere' : 'alreadyThereUncounted', { count: gone.length, names: names.join(', ') }));
        return;
      }
      const row = body?.row;
      const at = typeof row === 'number' ? rows.findIndex((d) => d.row === row) : -1;
      const field = body?.field === 'barcode' || body?.reason === 'barcode_taken' ? 'barcode' : body?.field === 'sku' || body?.reason === 'sku_taken' ? 'sku' : null;
      if (at >= 0 && field && rows[at]![field].trim()) {
        // Said on the row, under its field, where Skip can set it aside — not only in a line at the bottom.
        setRefused((prev) => [...prev, { row: rows[at]!.row, field, value: rows[at]![field].trim().toLowerCase() }]);
        setError(null);
      } else {
        // A dropped answer or a server fault is not "nothing was saved": the file may be on the shelf. Its id is kept.
        if (outcome === 'stillSaving') say(t(plan.changed ? 'importStillSavingChanged' : 'importStillSaving'), t('importStillSavingNext'));
        else if (err instanceof ApiError && err.status < 500) say(err.message, slot.unsure ? t('importUnsureNext') : null);
        else say(t('importUnsure'), t('importUnsureNext'));
        setErrorAt(at >= 0 ? at : null);
      }
      if (at >= 0) reveal(at);
    } finally {
      if (alive.current) onSentChange?.();
      setBusy(false);
    }
  };

  // Ninth pass — the shelf's sizes are not known, and this file has a size of a product that is there: which is new cannot be told.
  const sizesBlind = counted && !!sizesUnread && needsSizes(rows);

  const checkAgain = async () => {
    if (!onRecheck) return;
    setRechecking(true);
    try {
      await onRecheck();
      setThere(false);
      setError(null);
      setErrorNext(null);
    } catch {
      // "Check again" or "Try again" stays drawn: that is what to press.
      say(t('recheckFailed'));
    } finally {
      setRechecking(false);
    }
  };

  const goToProblem = () => {
    const at = problems.findIndex((p) => p !== null);
    if (at < 0) return;
    setHeld(null);
    setFilter('fix');
    setEditing(at);
    window.setTimeout(() => rowRefs.current.get(at)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const chips: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: t('filterAll') },
    { key: 'fix', label: t('filterFix') },
    { key: 'existing', label: t(counted ? 'filterExisting' : 'filterExistingUncounted') },
    { key: 'skipped', label: t('filterSkipped') },
  ];
  const problemText = (p: ProductProblem) => t(`problems.${p}`);
  // Black-box QA 2026-12-29 — a barcode or SKU that is another product's, or a size's, is said with WHOSE it is; and a row that
  // was matched by its code to a product the file names otherwise says what the person can do about it.
  const problemSaid = (p: ProductProblem, d: ProductDraft) => {
    if (p !== 'codeOnOther' && p !== 'barcodeTaken' && p !== 'skuTaken') return problemText(p);
    const holder = codeHolder(d, shelf, sizes);
    if (!holder || holder.same !== (p === 'codeOnOther') || (!holder.same && holder.field !== (p === 'skuTaken' ? 'sku' : 'barcode'))) return problemText(p);
    return `${t(holder.field === 'barcode' ? 'codeOnBarcode' : 'codeOnSku', { name: holder.name })} ${holder.same ? t('codeOnDecide', { name: holder.name }) : t('codeOnChange')}`;
  };

  return (
    <>
      {/* A kitchen has a menu, not a shelf, and dishes on it rather than products. */}
      {/* A product that changes nothing is not "will be updated": it is counted apart, and said so. */}
      {repeat ? (
        <p className="confirm-body" role="status">
          {t('sentBefore')}
        </p>
      ) : toSave > 0 || namedCount === 0 ? (
        <p className="confirm-body">
          {t(`${counts.same > 0 ? 'summarySame' : 'summary'}${counted ? '' : 'Uncounted'}`, { create: counts.create, update: counts.update - counts.same, same: counts.same })}
        </p>
      ) : null}
      {newCategories.length > 0 && (
        <p className={tooManyCategories ? 'field-error' : 'confirm-body'} role={tooManyCategories ? 'alert' : undefined}>
          {tooManyCategories
            ? t('tooManyCategories', { count: newCategories.length, max: MAX_NEW_CATEGORIES })
            : t('newCategories', { count: newCategories.length, names: newCategories.join(', ') })}
        </p>
      )}
      {stockChoice && (
        <>
          <div className="rv-chips" role="group" aria-label={t('stockModeLabel')}>
            <button type="button" className="rv-chip" aria-pressed={!addStock} onClick={() => chooseStock(false)}>
              {t('stockModeLeave')}
            </button>
            <button type="button" className="rv-chip" aria-pressed={addStock} onClick={() => chooseStock(true)}>
              {t('stockModeAdd')}
            </button>
          </div>
          {/* With only rows that wait for an answer, there is no count to speak of yet. */}
          {!repeat && (adding ? stockAdding.count > 0 || namedCount === 0 : stockUnused > 0) && (
            <p className="confirm-body">{adding ? t('stockModeAddNote', { count: stockAdding.count, units: stockAdding.units }) : t('stockNotApplied', { count: stockUnused })}</p>
          )}
        </>
      )}
      {/* Retail QA 2026-12-29 — "the counts as they are" are the counts already on the shelf; a new size has none, and opens with the file's. */}
      {counted && stockOpening.count > 0 && <p className="confirm-body">{t('newSizeStock', { count: stockOpening.count, units: stockOpening.units })}</p>}
      {counts.sizes > 0 && <p className="confirm-body">{t('summarySizes', { count: counts.sizes })}</p>}
      {counts.skipped > 0 && <p className="confirm-body">{t('willSkip', { count: counts.skipped })}</p>}
      <div className="rv-chips" role="group" aria-label={t('filterLabel')}>
        {chips
          .filter((c) => c.key === 'all' || chipCount[c.key] > 0 || shown === c.key)
          .map((c) => (
            <button key={c.key} type="button" className={`rv-chip ${c.key === 'fix' ? 'is-fix' : ''}`} aria-pressed={shown === c.key}
              onClick={() => {
                setHeld(null);
                setFilter(c.key);
              }}
            >
              {c.label} <b>{chipCount[c.key]}</b>
            </button>
          ))}
      </div>

      <div className="rv-list">
        <ul className="rv-rows">
          {visible.map(({ draft: d, index: i, problem }) => {
            const mine = held?.at === i ? held : null;
            const open = !d.skip && (editing === i || mine !== null || problem !== null);
            // The cells of the ONE list (`notOffered`): a business that keeps no count has no Stock, Low-stock, Barcode, SKU or Brand
            // cell, a viewer who is not sent cost no "Bought for" cell. Size, Colour, Expiry and Batch are drawn by what the ROW is (below).
            const all = EDITABLE.filter((f) => ROW_RULED.has(f.field) || !notHere.includes(f.field))
              // Retail hardening 2026-11-28 — the size cell only where a size can go: a row that has one, or a product with sizes.
              .filter((f) => (f.key !== 'size' && f.key !== 'colour') || (counted && (d.size.trim() !== '' || d.colour.trim() !== '' || isSized(d.existing) || (sizesOn && !d.existing))))
              // Jira GRW-783 — Expiry and Batch only where they are used: stock added to a product kept by date, and
              // (Retail QA 2026-12-29) a new product without sizes, which is made with its date.
              .filter((f) => (f.key !== 'expiry' && f.key !== 'batch') || (adding && d.existing?.hasExpiry === true) || (fileHasDates && !d.existing && !isSizeRow(d)));
            // A date on this row that the import does not save: said on the row, never dropped without a word.
            const note = problem ? null : rowNote(d, adding, sizes);
            // QA 2026-12-01 D3 — the problem is said under its field, and that field comes first. A row opened
            // BY its problem shows only the fields it is about until the owner asks for the rest.
            const bad = problem ? (problem === 'differs' ? differingCell(rows, i) : problemField(problem, d, sizes)) : null;
            // The problem is said once: under its field when the row is open and that field is drawn, else on the summary.
            const saidUnderField = open && !!bad && all.some((f) => f.field === bad);
            // Retail QA 2026-12-29 (blind QA, points 2 · 3 · 10) — the row says what it changes: a size against its OWN price, a
            // new size as new (with the pieces it opens with), a changed cost with what it was, a price below what was paid.
            const fresh = isNewSizeRow(d, sizes);
            const onShelf = onShelfNow(d, sizes);
            const shelfPrice = d.existing ? formatMoney(onShelf?.priceMinor ?? d.existing.priceMinor, d.existing.currency) : '';
            // QA 2026-12-29 — how many the shelf holds now, and what "Add to stock" makes of it: the person chose blind.
            const shelfStock = d.existing && !fresh ? (onShelf?.stock ?? null) : null;
            // Not of a file that was sent before (`repeat`), nor of a row that waits for an answer: it is not that product's row yet.
            const waits = problem === 'codeOnOther';
            const adds = adding && !fresh && !repeat && !waits && Number(d.stock) > 0 ? Number(d.stock) : 0;
            // … a row whose every cell is what the shelf has says so; and one the person said IS a product of another name, whose.
            const unchanged = !problem && changesNothing(d, sizes, adding);
            const saidSame = !problem && !!d.existing && d.sameAs === d.existing.id && codeHolder(d, shelf, sizes)?.same === true;
            const cost = seesCost && !problem ? costChange(d, sizes) : null;
            const loss = seesCost && !problem ? rowLoss(d, sizes) : null;
            const money = (paise: number) => formatMoney(paise, d.existing?.currency ?? 'INR');
            const meta = [
              d.size.trim() || d.colour.trim() ? t('sizeShort', { size: [d.size.trim(), d.colour.trim()].filter(Boolean).join(' / ') }) : null,
              d.price.trim() ? rupeeText(d.price) : d.existing ? shelfPrice : t('noPrice'),
              (!d.existing || fresh) && d.stock.trim() ? t('stockShort', { n: d.stock }) : null,
              d.existing && adds > 0 ? t('stockAddShort', { n: d.stock }) : null,
              counted && shelfStock !== null && !waits ? (adds > 0 ? t('shelfCountAfter', { from: shelfStock, to: shelfStock + adds }) : t('shelfCount', { n: shelfStock })) : null,
              d.barcode.trim() || null,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li
                key={i}
                ref={(el) => {
                  if (el) rowRefs.current.set(i, el);
                  else rowRefs.current.delete(i);
                }}
                className={`rv-row ${d.skip ? 'is-skipped' : ''} ${problem ? 'is-bad' : ''} ${open ? 'is-open' : ''}`}
              >
                <div className="rv-line">
                  <button type="button" className="rv-summary" aria-expanded={open} disabled={d.skip} onClick={() => {
                      setHeld(null);
                      setEditing(editing === i || (mine !== null && problem === null) ? null : i);
                    }}
                  >
                    <span className="rv-main">
                      <span className="rv-name">{d.name.trim() || d.existing?.name || t('unnamed')}</span>
                      <span className="rv-meta">{meta}</span>
                      {d.skip && d.skipReason ? (
                        <span className="import-issue rv-flag">
                          {d.skipReason === 'problem' && d.skipProblem
                            ? t('skipped.problem', { problem: problemText(d.skipProblem) })
                            : t(`skipped.${!counted && d.skipReason === 'repeat' ? 'repeatUncounted' : d.skipReason}`, { problem: '' })}
                        </span>
                      ) : problem ? (
                        saidUnderField ? null : <span className="import-issue rv-flag">{problemSaid(problem, d)}</span>
                      ) : d.existing ? (
                        <>
                          {/* "Updates Horlicks" and "nothing changes" were said together: a row that changes nothing says only that. */}
                          {saidSame && !unchanged && !repeat && <span className="import-issue rv-flag">{t('updatesOther', { name: d.existing.name })}</span>}
                          <span className="chip chip-reminder rv-flag">
                            {fresh
                              ? t('newSize')
                              : !d.existing.active
                                ? t('retiredHaveIt', { price: shelfPrice })
                                : repeat
                                  ? t(counted ? 'haveItSent' : 'haveItSentUncounted', { price: shelfPrice })
                                  : t(`${unchanged ? 'haveItSame' : 'haveIt'}${counted ? '' : 'Uncounted'}`, { price: shelfPrice })}
                          </span>
                        </>
                      ) : null}
                      {cost && <span className="chip chip-reminder rv-flag">{cost.from === null ? t('costNew', { to: money(cost.to) }) : t('costChange', { from: money(cost.from), to: money(cost.to) })}</span>}
                      {loss && <span className="import-issue rv-flag">{t('belowCost', { price: money(loss.priceMinor), cost: money(loss.costMinor), loss: money(loss.lossMinor) })}</span>}
                      {note && <span className="import-issue rv-flag">{t(`notes.${note}`)}</span>}
                    </span>
                    {!d.skip && (
                      <span className={`rv-chevron ${open ? 'is-open' : ''}`} aria-hidden="true">
                        <IconChevronRight />
                      </span>
                    )}
                  </button>
                  {d.skip && (
                    <button type="button" className="btn btn-ghost rv-include" onClick={() => update(i, { skip: false, skipReason: null, skipProblem: undefined })}>
                      {t('include')}
                    </button>
                  )}
                </div>

                {open && (
                  <div className="rv-edit">
                    {(() => {
                      const about = (f: (typeof EDITABLE)[number]) =>
                        f.field === bad || (bad === 'size' && f.field === 'colour' && problem === 'needsBoth') || (problem === 'batchNoDate' && f.field === 'batch');
                      const { drawn, compact } = drawnCells(EDITABLE, all, about, { held: mine, onlyBad: !!bad && editing !== i, showAll: allFields.has(i) });
                      // The box is held from the moment a field has the focus, as it is drawn now. The name stays one that can be typed.
                      const renames = mine?.renames === true || !d.existing;
                      const hold = () => {
                        if (!mine || mine.keys.length !== drawn.length || mine.compact !== compact || mine.renames !== renames) setHeld({ at: i, keys: drawn.map((f) => f.key), compact, renames });
                      };
                      const errorId = `rv-err-${i}`;
                      return (
                        <>
                          {drawn.map((f) => {
                            // A correction never renames a product or moves its count; the cell is shown, not editable.
                            // A new size of such a product is new: its opening count is the file's, and can be typed.
                            const locked = !!d.existing && ((f.key === 'name' && !mine?.renames) || (f.key === 'stock' && !adding && !fresh));
                            const fieldLabel =
                              f.key === 'stock' && d.existing && adding && !fresh
                                ? t('fields.addStock')
                                : !counted && f.field === 'name'
                                  ? t('fields.nameUncounted')
                                  : t(`fields.${f.field}`);
                            const isBad = !!problem && about(f) && f.field === bad;
                            return (
                              <label key={f.key} className={`field ${f.key === 'name' ? 'rv-field-name' : ''} ${compact || isBad ? 'rv-field-wide' : ''}`}>
                                <span className="field-label">{fieldLabel}</span>
                                <input
                                  type="text"
                                  inputMode={f.numeric}
                                  value={locked && f.key === 'name' ? d.existing!.name : (d[f.key] as string)}
                                  readOnly={locked}
                                  title={locked ? t(counted ? 'correctionOnly' : 'correctionOnlyUncounted') : undefined}
                                  aria-label={t('rowCell', { n: d.row, field: fieldLabel })}
                                  aria-invalid={isBad || undefined}
                                  aria-describedby={isBad ? errorId : undefined}
                                  onFocus={hold}
                                  onChange={(e) => update(i, { [f.key]: e.target.value } as Partial<ProductDraft>)}
                                />
                                {isBad && (
                                  <span id={errorId} className="field-error">
                                    {problemSaid(problem!, d)}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                          {compact && (
                            <button type="button" className="btn btn-ghost rv-more" onClick={() => setAllFields((prev) => new Set(prev).add(i))}>
                              {t('showAllFields')}
                            </button>
                          )}
                        </>
                      );
                    })()}
                    {problem === 'codeOnOther' && d.existing && (
                      <button type="button" className="btn btn-ghost rv-same" onClick={() => {
                          setHeld(null);
                          update(i, { sameAs: d.existing!.id });
                        }}
                      >
                        {t('updateThat', { name: d.existing.name })}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost rv-skip" onClick={() => {
                        setHeld(null);
                        update(i, { skip: true, skipReason: 'owner' });
                      }}
                    >
                      {t('skip')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* 300 rows that carry a product's barcode under another name ("Amul Butter Pack" for "Amul Butter") are one decision,
          not 300: each becomes a correction of the product whose code it carries. One row has its own button. */}
      {namedCount > 1 && (
        <button type="button" className="btn btn-ghost import-change rv-same-all" disabled={busy}
          onClick={() => {
            setHeld(null);
            setDrafts((prev) => updateNamedRows(prev, problems));
          }}
        >
          {t('updateAllNamed', { count: namedCount })}
        </button>
      )}
      {/* FR-08 — a long file with a few bad rows: the good rows go in now, the rest come back as a file to fix. */}
      {counts.fix > 0 && toSave > 0 && (
        <button type="button" className="btn btn-ghost import-change" disabled={busy}
          onClick={() => {
            setHeld(null);
            setDrafts((prev) => skipProblemRows(prev, problems));
          }}
        >
          {t('skipProblems', { count: counts.fix })}
        </button>
      )}
      <div className="modal-actions rv-actions">
        {!error && !sizesBlind && stockNote && (
          <div role="status" className="import-issue rv-refusal">
            {stockNote}
          </div>
        )}
        {error && (
          <div ref={alertRef} role="alert" tabIndex={-1} className="field-error rv-refusal">
            {saidWith(error, errorNext, sizesBlind)}
            {there && onRecheck && (
              <div className="rv-refusal-act">
                <button type="button" className="btn btn-ghost" disabled={rechecking || busy} onClick={() => void checkAgain()}>
                  {rechecking ? t('checking') : t('checkAgain')}
                </button>
              </div>
            )}
            {!there && errorAt !== null && rows[errorAt] && (
              <div className="rv-refusal-act">
                <button type="button" className="link-btn" onClick={() => reveal(errorAt)}>
                  {t('showRow', { row: rows[errorAt]!.row })}
                </button>
              </div>
            )}
          </div>
        )}
        {sizesBlind && (
          <div role="alert" className="field-error rv-refusal">
            {t('sizesUnread')}
            <div className="rv-refusal-act">
              <button type="button" className="btn btn-ghost" disabled={rechecking || busy} onClick={() => void checkAgain()}>
                {rechecking ? t('checking') : t('sizesTryAgain')}
              </button>
            </div>
          </div>
        )}
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onBack}>
          {t('back')}
        </button>
        <button type="button" className="btn" disabled={busy || (toSave === 0 && counts.fix === 0) || tooManyCategories || (sizesBlind && counts.fix === 0)} onClick={counts.fix > 0 ? goToProblem : apply}>
          {busy ? t('importing') : counts.fix > 0 ? t('fixFirst', { count: counts.fix }) : t(counted ? 'importN' : 'importNUncounted', { count: toSave })}
        </button>
      </div>
    </>
  );
}


