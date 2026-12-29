'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { useDialog } from '../../shared/a11y/useDialog';
import { api, ApiError, formatMoney, type Product, type ProductCategory } from '../lib/api';
import type { ShelfShown } from '../lib/api-types';
import { categoryChanged, categoryDeletedLine, categoryGone, deleteProductLine, deleteShelfLine, lostWent, noAnswer, notIn, productChanged, productShown, shownChanged, shownChangedLine, productGone, shelfGoing, shelfShown, shownFailedLine, shownGoneIds, shownGoneLine, wentHere, whoDeleted, type Shelf } from './delete-says-shelf';
import { useReadIfOwed } from './use-read-if-owed';
import { askedNow, createRowDelete, ROW_DELETE_IDLE, withSaved, type RowDeleteState } from './row-delete';
import { useReadFirst } from './use-read-first';
import { useSizesGoing } from './use-sizes-going';
import { useNouns } from '../lib/use-nouns';
import { matchItems } from '../lib/service-match';
import { productMatchable } from '../lib/product-match';
import { IconClose, IconEdit, IconSearch, IconTrash } from '../components/icons';

interface DraftFields {
  name: string;
  categoryId: string;
  priceRupees: string;
  costRupees: string;
  active: boolean;
}

function toDraft(p: Product): DraftFields {
  const priceNum = Number(p.priceMinor) / 100;
  const costNum = p.costMinor != null ? Number(p.costMinor) / 100 : null;
  return {
    name: p.name,
    categoryId: p.categoryId ?? '',
    priceRupees: Number.isFinite(priceNum) ? String(priceNum) : '0',
    costRupees: costNum != null && Number.isFinite(costNum) ? String(costNum) : '',
    active: p.active,
  };
}

function isRowDirty(p: Product, d: DraftFields | undefined): boolean {
  if (!d) return false;
  const orig = toDraft(p);
  return (
    d.name.trim() !== orig.name.trim() ||
    d.categoryId !== orig.categoryId ||
    d.priceRupees.trim() !== orig.priceRupees.trim() ||
    d.costRupees.trim() !== orig.costRupees.trim() ||
    d.active !== orig.active
  );
}

export function BulkEditProductsModal({
  branchId,
  counted,
  products,
  categories,
  unsure,
  owed,
  onAnswerLost,
  readShelf,
  onProductsChange,
  onCategoriesChange,
  onClose,
}: {
  branchId: string;
  counted: boolean;
  products: Product[];
  categories: ProductCategory[];
  /**
   * Blind QA, 29 Dec 2026 — the products and categories of a delete whose answer was lost, while the list could not be read either: they
   * may be gone, and by this person's own delete. The Stock list keeps it, so it is still known when this screen is closed and opened.
   */
  unsure: RefObject<ReadonlySet<string>>;
  /**
   * Blind QA, 29 Dec 2026 — the Stock list's own read, so the last good one takes "out of date" away on both screens (null: it failed);
   * whether one is `owed`; and what to tell it when a delete here got no answer.
   */
  owed: RefObject<boolean>;
  onAnswerLost: (ids: readonly string[]) => void;
  readShelf: () => Promise<Shelf | null>;
  /**
   * `refresh` false: the rows change here only, and the page is not asked for again. Review, 29 Dec 2026 — with no connection a
   * `router.refresh()` becomes a full page load: the offline page came, and what this screen said and every unsaved change were gone.
   */
  onProductsChange: (next: Product[], refresh?: boolean) => void;
  onCategoriesChange: (next: ProductCategory[], refresh?: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations('products');
  const tc = useTranslations('common');
  const nouns = useNouns();

  const [catFilter, setCatFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, DraftFields>>({});
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [renamingCat, setRenamingCat] = useState(false);
  const [renameCatValue, setRenameCatValue] = useState('');
  const [confirmMode, setConfirmMode] = useState<'shown' | 'category' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Confirm review, 29 Dec 2026 — the last read failed. Kept apart from `error`, so an add, a rename or a save does not take the line away. */
  const [mayBeOld, setMayBeOld] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  /** Retail QA, 29 Dec 2026 — a delete said nothing afterwards: what the last one removed. No Undo; the API cannot bring one back. */
  const [deletedNote, setDeletedNote] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  /*
   * Owner, 2026-12-29 — the trash on a row asks before it deletes. It deleted at one tap, even with 50 on the shelf, and a delete
   * cannot be brought back. The flow is row-delete.ts (one request per Confirm, only that product, nothing on Cancel); this screen
   * draws its state in the bar "Delete all shown" already uses. Its callbacks read `latest`, so the one flow made at first render
   * always acts on the rows as they are now — and never on the drafts of the other rows, which stay as typed.
   */
  const [rowDelete, setRowDelete] = useState<RowDeleteState<Product>>(ROW_DELETE_IDLE);
  const rowCancelRef = useRef<HTMLButtonElement>(null);
  // `asked`: the shelf the row question shows, sent with its delete (set below, once the question is known).
  const latest = useRef({ products, onProductsChange, onCategoriesChange, onAnswerLost, readShelf, t, tc, asked: undefined as ShelfShown | undefined, lookAgain: () => {} });
  latest.current = { products, onProductsChange, onCategoriesChange, onAnswerLost, readShelf, t, tc, asked: undefined, lookAgain: () => {} };
  /** Goes up when the API says the product has changed since the row question was asked: its sizes are read again. */
  const [looks, setLooks] = useState(0);
  /*
   * QA, 29 Dec 2026 — somebody else already deleted what a question was about: the products and the categories as they are now,
   * and a filter whose category is gone lets go of it. Null when the read failed: the screen says its counts may be old.
   */
  const readBoth = async (): Promise<Shelf | null> => {
    const next = await latest.current.readShelf();
    setMayBeOld(next === null);
    if (next === null) return null;
    setCatFilter((cur) => {
      const there = cur === 'none' ? next.products.some((p) => p.categoryId === null) : next.categories.some((c) => c.id === cur);
      return there ? cur : 'all';
    });
    return next;
  };
  const readShelfAgain = async (): Promise<Product[] | null> => (await readBoth())?.products ?? null;
  /** The rows go at once, on this screen only; the read that follows brings the rest up to date, and the page with it. */
  const dropRows = (ids: readonly string[]) => {
    const now = latest.current;
    now.onProductsChange(now.products.filter((p) => !ids.includes(p.id)), false);
  };
  const [rowFlow] = useState(() =>
    createRowDelete<Product>({
      remove: async (id) => {
        try {
          await api.deleteProduct(id, latest.current.asked);
        } catch (err) {
          if (noAnswer(err)) latest.current.onAnswerLost([id]);
          throw err;
        }
      },
      onState: setRowDelete,
      errorWords: (err) => (noAnswer(err) ? latest.current.t('deleteNoAnswer') : err instanceof ApiError ? err.message : latest.current.tc('actionFailed')),
      onDeleted: (p) => {
        const now = latest.current;
        now.onProductsChange(now.products.filter((x) => x.id !== p.id));
        setDrafts((prev) => {
          const copy = { ...prev };
          delete copy[p.id];
          return copy;
        });
        setDeletedNote(now.t('deletedNotice', { name: p.name }));
        // Its row, and the trash that had focus, are gone: focus stays inside the dialog.
        dialogRef.current?.focus();
      },
      isGone: productGone,
      isChanged: productChanged,
      // QA judge, 29 Dec 2026 — another count than the question showed: read again, and asked again with the new one.
      lookAgain: async (p, refusal) => {
        latest.current.lookAgain();
        setLooks((n) => n + 1);
        const rows = await readShelfAgain();
        if (rows === null) return { product: p, error: refusal instanceof ApiError ? refusal.message : latest.current.tc('actionFailed') };
        const now = rows.find((x) => x.id === p.id);
        return now ? { product: now, error: latest.current.t('changedLookAgain') } : null;
      },
      onGone: (p) => {
        dropRows([p.id]);
        setDeletedNote(latest.current.t(unsure.current.has(p.id) ? 'deletedNotice' : 'goneNotice', { name: p.name }));
        dialogRef.current?.focus();
        // `busy`, so no save starts that this read would then write over.
        setBusy(true);
        void readShelfAgain().finally(() => setBusy(false));
      },
    }),
  );
  const rowBusyId = rowDelete.busy ? (rowDelete.asking?.id ?? null) : null;
  // Re-review, 29 Dec 2026 — the question shows the product as the list has it now, not the copy from the tap.
  const asking = askedNow(rowDelete.asking, products);
  const askingSizes = useSizesGoing(asking, counted, looks);
  latest.current.asked = counted && asking ? productShown(asking, askingSizes) : undefined;
  const askRow = (p: Product) => {
    setConfirmMode(null);
    setError(null);
    setSavedBanner(false);
    setDeletedNote(null);
    readFirst.fresh();
    rowFlow.ask(p);
  };
  /** Cancel and Escape: nothing is deleted, and focus goes back to the trash that asked. */
  const cancelRow = () => {
    const asked = rowDelete.asking;
    if (!asked || rowDelete.busy) return;
    rowFlow.cancel();
    (dialogRef.current?.querySelector<HTMLElement>(`[data-row-del="${asked.id}"]`) ?? dialogRef.current)?.focus();
  };
  // The question opens with focus on Cancel: the safe answer under a thumb or the Enter key.
  const askingId = rowDelete.asking?.id ?? null;
  useEffect(() => {
    if (askingId) rowCancelRef.current?.focus();
  }, [askingId]);
  useDialog(dialogRef, {
    onClose: () => {
      if (rowDelete.asking) {
        cancelRow();
        return;
      }
      if (!busy) onClose();
    },
    initialFocus: 'container',
  });

  /*
   * `busy` while it reads: no question opens and no save starts that the answer would then change.
   *
   * Code review, 29 Dec 2026 — the connection came back while a price was being typed: the focus went, every field was disabled, and
   * "1500" stayed "15". The read waits until no field has the focus, and leaves the fields open.
   */
  const [reading, setReading] = useState(false);
  const waits = useRef(false);
  const noQuestion = rowDelete.asking === null && confirmMode === null;
  /** Black-box QA, 29 Dec 2026 — the open question's delete got no answer. "Delete all shown" reads by itself, and then has the line. */
  const lost = rowDelete.error === t('deleteNoAnswer') || (confirmMode !== null && error === t('deleteNoAnswer'));
  /** The question as it is when that read has answered: it may have been closed meanwhile. */
  const openNow = useRef({ rowDelete, confirmMode, error });
  openNow.current = { rowDelete, confirmMode, error };
  /** "Delete all shown" goes 100 at a time: how many had gone when one of them got no answer. */
  const shownDone = useRef(0);
  /** The list was read with a question open: it closes when what it asks about is gone, else it asks again with the numbers now. */
  const askWithNow = (now: Shelf, went: ReturnType<typeof lostWent>) => {
    const open = openNow.current;
    const row = open.rowDelete.asking;
    const close = (line: string) => {
      rowFlow.cancel();
      setConfirmMode(null);
      setError(null);
      setDeletedNote(line);
      dialogRef.current?.focus();
    };
    if (row) {
      const is = now.products.find((p) => p.id === row.id);
      if (!is) return close(went?.line ?? t('goneNotice', { name: row.name }));
      rowFlow.again(is, open.rowDelete.error === t('deleteNoAnswer') ? tc('actionFailed') : open.rowDelete.error);
      setLooks((n) => n + 1);
    } else if (open.confirmMode === 'category' && selectedCategoryObj) {
      if (!now.categories.some((c) => c.id === selectedCategoryObj.id)) return close(went?.line ?? t('categories.goneNotice', { name: selectedCategoryObj.name }));
      if (open.error === t('deleteNoAnswer')) setError(tc('actionFailed'));
    } else if (open.confirmMode === 'shown') {
      const asked = new Set(shownRows.map((p) => p.id));
      const left = now.products.filter((p) => asked.has(p.id));
      const mine = went?.ids.filter((id) => asked.has(id)).length ?? 0;
      const noAnswerYet = open.error?.includes(t('deleteNoAnswerMany')) ?? false;
      const total = mine + (noAnswerYet ? shownDone.current : 0);
      if (!left.some(underFilter)) return close(shownGoneLine(asked.size - mine - left.length, left.length, t, total));
      if (noAnswerYet) setError(shownFailedLine(total, tc('actionFailed'), t));
    }
    readFirst.lookAgain();
  };
  const readIfOwed = useReadIfOwed(noQuestion, busy, async (itself) => {
    if (!owed.current) {
      setMayBeOld(false);
      return;
    }
    const at = document.activeElement;
    waits.current = itself && noQuestion && (at?.matches('input, .bulk-edit-table select') ?? false);
    if (waits.current) return;
    const before = { products, categories };
    const maybe = unsure.current;
    // The trash that had the focus is about to be disabled.
    if (noQuestion && !at?.matches('input, select')) dialogRef.current?.focus();
    setBusy(true);
    setReading(true);
    const now = await readBoth();
    setReading(false);
    setBusy(false);
    if (!now) return;
    const went = lostWent(before, now, maybe, t);
    if (openNow.current.rowDelete.asking || openNow.current.confirmMode) askWithNow(now, went);
    else if (went) setDeletedNote(went.line);
  }, lost, mayBeOld);
  /** A little later: the next field may take the focus, and a tap on Save or on a trash is done first. */
  const soon = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(soon.current), []);
  const fieldLeft = () => {
    if (!waits.current) return;
    clearTimeout(soon.current);
    soon.current = setTimeout(() => readIfOwed.current(true), 300);
  };
  const fieldsOff = busy && !reading;
  /** A category added or renamed while the list is read (a row's delete may read it) would be written over by the answer. */
  const locked = busy || rowDelete.busy;
  /** The question of the bar closes with no answer; what it was refused with goes too when the list is about to be read. */
  const closeConfirm = () => {
    setConfirmMode(null);
    if (owed.current) setError(null);
  };

  const noneCount = useMemo(() => products.filter((p) => p.categoryId === null).length, [products]);
  const catCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      if (p.categoryId) map.set(p.categoryId, (map.get(p.categoryId) ?? 0) + 1);
    }
    return map;
  }, [products]);

  const selectedCategoryObj = useMemo(
    () => (catFilter !== 'all' && catFilter !== 'none' ? categories.find((c) => c.id === catFilter) ?? null : null),
    [catFilter, categories],
  );

  const shownRows = useMemo(() => {
    const q = search.trim();
    const inCategory = products.filter((p) => {
      if (catFilter === 'none' && p.categoryId !== null) return false;
      if (catFilter !== 'all' && catFilter !== 'none' && p.categoryId !== catFilter) return false;
      return true;
    });
    if (q.length === 0) return inCategory;
    /*
     * QA 2026-11-14 (F15) — the Stock screen's own search, best match first, so the two boxes on one screen find the
     * same things. This one was a plain "contains", which found "QA4 Cricket" where the shelf found ten. The name is
     * the row's edited one, so a product renamed here is found by its new name.
     */
    return matchItems(
      inCategory.map((p) => {
        const m = productMatchable(p);
        return { ...m, text: [drafts[p.id]?.name ?? p.name, ...m.text.slice(1)] };
      }),
      q,
    );
  }, [products, catFilter, search, drafts]);

  /*
   * Retail QA, 29 Dec 2026 — what the open confirm would take off the shelf: everything shown, or everything in the category
   * (retired ones too: the server deletes those with it). Only where stock is counted.
   */
  const confirmRows = confirmMode === 'category' && selectedCategoryObj ? products.filter((p) => p.categoryId === selectedCategoryObj.id) : shownRows;
  const shelfLine = counted && confirmMode ? deleteShelfLine(shelfGoing(confirmRows), t, formatMoney) : undefined;
  const rowShelfLine = counted && asking ? deleteProductLine(asking, askingSizes, t, formatMoney) : undefined;
  // Blind QA, 29 Dec 2026 — after "has changed", the new numbers are read before a yes counts.
  const readFirst = useReadFirst(asking ? (rowShelfLine ?? '') : `${confirmRows.length} ${shelfLine ?? ''}`, busy || rowDelete.busy);
  latest.current.lookAgain = readFirst.lookAgain;

  const dirtyProducts = useMemo(
    () => products.filter((p) => isRowDirty(p, drafts[p.id])),
    [products, drafts],
  );

  const getField = (p: Product): DraftFields => drafts[p.id] ?? toDraft(p);

  const updateField = (p: Product, patch: Partial<DraftFields>) => {
    setSavedBanner(false);
    setDrafts((prev) => {
      const cur = prev[p.id] ?? toDraft(p);
      const next = { ...cur, ...patch };
      if (!isRowDirty(p, next)) {
        const copy = { ...prev };
        delete copy[p.id];
        return copy;
      }
      return { ...prev, [p.id]: next };
    });
  };

  const handleAddCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed || locked) return;
    setBusy(true);
    setError(null);
    setSavedBanner(false);
    try {
      const created = await api.createProductCategory(branchId, trimmed);
      onCategoriesChange([...categories, created]);
      setNewCatName('');
      setAddingCat(false);
      setCatFilter(created.id);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRenameCategory = async () => {
    if (!selectedCategoryObj || locked) return;
    const trimmed = renameCatValue.trim();
    if (!trimmed || trimmed === selectedCategoryObj.name) {
      setRenamingCat(false);
      return;
    }
    setBusy(true);
    setError(null);
    setSavedBanner(false);
    try {
      const updated = await api.renameProductCategory(branchId, selectedCategoryObj.id, trimmed);
      onCategoriesChange(categories.map((c) => (c.id === updated.id ? { ...c, name: updated.name } : c)));
      onProductsChange(
        // The latest list, as the save does: a product deleted while the name was being saved stays gone.
        latest.current.products.map((p) => (p.categoryId === updated.id ? { ...p, categoryName: updated.name } : p)),
      );
      setRenamingCat(false);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  /** QA, 29 Dec 2026 — some of the products shown were already deleted: the server refused, so the others may still be there. */
  const shownAreGone = async (asked: readonly string[], gone: readonly string[], done: readonly string[]) => {
    const maybe = unsure.current;
    setConfirmMode(null);
    dropRows([...done, ...gone]);
    const now = await readShelfAgain();
    const left = new Set(now ? now.map((p) => p.id) : asked.filter((id) => !gone.includes(id)));
    setDeletedNote(shownGoneLine(whoDeleted(gone, maybe).elsewhere.length, now ? asked.filter((id) => left.has(id)).length : null, t, wentHere(asked, done, maybe, left)));
  };

  const underFilter = (p: Product) => catFilter === 'all' || (p.categoryId ?? 'none') === catFilter;
  /*
   * Review, 29 Dec 2026 — the products shown hold other pieces than the question said. They go 100 at a time: the ones that went
   * before the refusal (`done`) leave the list, it is read again, and the question stays open on what is left, with the new numbers.
   * With none of them under the filter any more it closes: a filter that lets go would make it a question about the whole shelf.
   */
  const askShownAgain = async (asked: readonly string[], done: readonly string[]) => {
    readFirst.lookAgain();
    dropRows(done);
    const words = shownChangedLine(done.length, t);
    const now = await readShelfAgain();
    if (now === null) {
      setError(words);
      return;
    }
    if (now.some((p) => asked.includes(p.id) && underFilter(p))) setError(words);
    else {
      setConfirmMode(null);
      setDeletedNote(words);
    }
  };

  /*
   * Blind QA, 29 Dec 2026 — it stopped part way for another reason: a lost connection, a 500. The ones that went (`done`) leave the
   * list at once, so the count on the button is right with no connection too; then the list is read again. `lost`: the products of
   * the request that got no answer. The ones of them the list no longer holds went as well; with no list to ask, they are kept in
   * `unsure`, so the next try does not put them on somebody else.
   */
  const shownStopped = async (asked: readonly string[], done: readonly string[], lost: readonly string[], reason: string) => {
    dropRows(done);
    const maybe = new Set([...unsure.current, ...lost]);
    const now = await readShelfAgain();
    if (now === null) {
      onAnswerLost(lost);
      shownDone.current = done.length;
      setError(shownFailedLine(done.length, lost.length > 0 ? t('deleteNoAnswerMany') : reason, t));
      return;
    }
    const went = wentHere(asked, done, maybe, new Set(now.map((p) => p.id)));
    const left = now.filter((p) => asked.includes(p.id));
    if (left.some(underFilter)) setError(shownFailedLine(went, reason, t));
    else {
      // None left to ask about: the question closes, as in `askShownAgain`.
      setConfirmMode(null);
      setDeletedNote(shownGoneLine(asked.length - went - left.length, left.length, t, went));
    }
  };

  const handleDeleteShown = async () => {
    if (shownRows.length === 0) return;
    setBusy(true);
    setError(null);
    setSavedBanner(false);
    setDeletedNote(null);
    const ids = shownRows.map((p) => p.id);
    const done: string[] = [];
    let sent: readonly string[] = [];
    try {
      await api.deleteProducts(branchId, ids, {
        shownOf: counted ? (some) => shelfShown(shownRows.filter((p) => some.includes(p.id))) : undefined,
        onSend: (some) => (sent = some),
        onDeleted: (some) => done.push(...some),
      });
      setDeletedNote(t('bulkTable.deletedCount', { count: ids.length }));
      const idSet = new Set(ids);
      const next = products.filter((p) => !idSet.has(p.id));
      onProductsChange(next);
      setDrafts((prev) => {
        const copy = { ...prev };
        for (const id of ids) delete copy[id];
        return copy;
      });
      setConfirmMode(null);
      if (catFilter === 'none' && next.every((p) => p.categoryId !== null)) {
        setCatFilter('all');
      }
    } catch (err) {
      const goneIds = shownGoneIds(err);
      if (goneIds.length > 0) await shownAreGone(ids, goneIds, done);
      else if (shownChanged(err)) await askShownAgain(ids, done);
      else {
        const answered = err instanceof ApiError && err.status < 500;
        await shownStopped(ids, done, answered ? [] : sent, answered ? err.message : tc('actionFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  /*
   * Blind QA, 29 Dec 2026 — the category holds other products than the question named: nothing was deleted. The list is read
   * again, so the question stays open with the new numbers and says why.
   *
   * Code review, 29 Dec 2026 — a category that is gone at that read closes the question with a note and leaves no error.
   */
  const askCategoryAgain = async (gone: ProductCategory, refusal: unknown) => {
    readFirst.lookAgain();
    const next = await readBoth();
    if (next === null) setError(refusal instanceof ApiError && refusal.status < 500 ? refusal.message : tc('actionFailed'));
    else if (next.categories.some((c) => c.id === gone.id)) setError(t('categories.changedLookAgain'));
    else {
      setError(null);
      setConfirmMode(null);
      setCatFilter('all');
      setDeletedNote(t('categories.goneNotice', { name: gone.name }));
    }
  };

  /**
   * QA, 29 Dec 2026 — the category is already deleted: the question closes, and the list is read again. By somebody else, or by this
   * person's own delete whose answer was lost: then it says it is deleted.
   */
  const categoryIsGone = async (gone: ProductCategory) => {
    const mine = unsure.current.has(gone.id);
    setConfirmMode(null);
    setCatFilter('all');
    onCategoriesChange(categories.filter((c) => c.id !== gone.id), false);
    const now = await readShelfAgain();
    // Its items are named only when the list says they went.
    setDeletedNote(mine ? categoryDeletedLine(gone.name, now ? notIn(now, confirmRows) : 0, t) : t('categories.goneNotice', { name: gone.name }));
  };

  const handleDeleteCategoryAndItems = async () => {
    if (!selectedCategoryObj) return;
    setBusy(true);
    setError(null);
    setSavedBanner(false);
    setDeletedNote(null);
    try {
      const gone = selectedCategoryObj;
      const catId = gone.id;
      // Code review, 29 Dec 2026 — an empty category said "0 items deleted.": it says the category was deleted.
      // Blind QA, 29 Dec 2026 — the products the question named: the server deletes those and no others, or refuses.
      const named = products.filter((p) => p.categoryId === catId).map((p) => p.id);
      const inIt = named.length;
      const shown = counted ? shelfShown(products.filter((p) => p.categoryId === catId)) : undefined;
      await api.deleteProductCategory(branchId, catId, { deleteProducts: true, productIds: named, shown });
      setDeletedNote(categoryDeletedLine(gone.name, inIt, t));
      const nextProducts = products.filter((p) => p.categoryId !== catId);
      const nextCategories = categories.filter((c) => c.id !== catId);
      onProductsChange(nextProducts);
      onCategoriesChange(nextCategories);
      setConfirmMode(null);
      setCatFilter('all');
    } catch (err) {
      if (categoryGone(err)) await categoryIsGone(selectedCategoryObj);
      else if (categoryChanged(err)) await askCategoryAgain(selectedCategoryObj, err);
      else {
        if (noAnswer(err)) onAnswerLost([selectedCategoryObj.id, ...confirmRows.map((p) => p.id)]);
        setError(noAnswer(err) ? t('deleteNoAnswer') : err instanceof ApiError ? err.message : tc('actionFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveChanges = async () => {
    // Re-review, 29 Dec 2026 — a save and a row delete do not run over each other: no save while a delete is on its way.
    if (dirtyProducts.length === 0 || rowDelete.busy) return;
    const payloads: Array<{ id: string; body: { name: string; categoryId: string | null; priceMinor: number; costMinor: number | null; active: boolean } }> = [];
    for (const p of dirtyProducts) {
      const d = drafts[p.id];
      if (!d) continue;
      const name = d.name.trim();
      if (!name) {
        setError(t('form.needName'));
        return;
      }
      const priceNum = Number(d.priceRupees);
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        setError(t('form.belowZero'));
        return;
      }
      const priceMinor = Math.round(priceNum * 100);
      let costMinor: number | null = null;
      if (d.costRupees.trim() !== '') {
        const costNum = Number(d.costRupees);
        if (!Number.isFinite(costNum) || costNum < 0) {
          setError(t('form.belowZero'));
          return;
        }
        costMinor = Math.round(costNum * 100);
      }
      payloads.push({
        id: p.id,
        body: { name, categoryId: d.categoryId || null, priceMinor, costMinor, active: d.active },
      });
    }

    // ...and an open question is closed before the save starts (its Confirm waits for `busy` in any case).
    rowFlow.cancel();
    setBusy(true);
    setError(null);
    setSavedBanner(false);
    setDeletedNote(null);
    const updatedById = new Map<string, Product>();
    try {
      for (const item of payloads) {
        const saved = await api.updateProduct(item.id, item.body);
        updatedById.set(saved.id, saved);
      }
      setSavedBanner(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      if (updatedById.size > 0) {
        // Into the rows as they are now, not the list this save started with: a product deleted meanwhile stays gone.
        latest.current.onProductsChange(withSaved(latest.current.products, updatedById));
        setDrafts((prev) => {
          const copy = { ...prev };
          for (const id of updatedById.keys()) delete copy[id];
          return copy;
        });
      }
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop bulk-edit-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <div
        ref={dialogRef}
        className="bulk-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-edit-products-title"
        onClick={(e) => e.stopPropagation()}
        onBlur={fieldLeft}
      >
        <header className="bulk-edit-head">
          <div className="bulk-edit-head-copy">
            <h2 id="bulk-edit-products-title" className="bulk-edit-title">
              {t('bulkTable.title', { items: nouns.products.toLowerCase() })}
            </h2>
            <span className="bulk-edit-sub">
              {t('bulkTable.subtitle', { shown: shownRows.length, total: products.length })}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost bulk-edit-close"
            aria-label={t('bulkTable.done')}
            disabled={busy}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </header>

        <div className="bulk-edit-bar">
          <div className="bulk-edit-tools">
            <label className="search-wrap bulk-edit-search">
              <IconSearch />
              <input
                type="search"
                className="search-input search-input-bare"
                placeholder={t(counted ? 'searchPlaceholder' : 'searchUncounted')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>

            <select
              className="bulk-cell-select bulk-cat-filter-select"
              aria-label={t('cols.category')}
              value={catFilter}
              onChange={(e) => {
                setCatFilter(e.target.value);
                closeConfirm();
                setRenamingCat(false);
              }}
            >
              <option value="all">
                {t('filters.all')} ({products.length})
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({catCounts.get(c.id) ?? 0})
                </option>
              ))}
              {noneCount > 0 || catFilter === 'none' ? (
                <option value="none">
                  {t('bulkTable.noCategory')} ({noneCount})
                </option>
              ) : null}
            </select>

            {addingCat ? (
              <div className="bulk-add-cat-inline">
                <input
                  type="text"
                  className="bulk-cell-input bulk-add-cat-input"
                  placeholder={t('bulkTable.addCategoryPlaceholder')}
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddCategory();
                    } else if (e.key === 'Escape') {
                      setAddingCat(false);
                      setNewCatName('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn bulk-add-cat-save"
                  disabled={locked || !newCatName.trim()}
                  onClick={() => void handleAddCategory()}
                >
                  {t('categories.add')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost bulk-add-cat-cancel"
                  disabled={busy}
                  onClick={() => {
                    setAddingCat(false);
                    setNewCatName('');
                  }}
                >
                  {t('categories.cancel')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-ghost bulk-add-cat-pill"
                onClick={() => setAddingCat(true)}
              >
                <span>{t('bulkTable.addCategoryBtn')}</span>
              </button>
            )}

            <div className="bulk-edit-actions">
              {selectedCategoryObj ? (
                renamingCat ? (
                  <div className="bulk-add-cat-inline">
                    <input
                      type="text"
                      className="bulk-cell-input bulk-add-cat-input"
                      aria-label={t('bulkTable.renameCategory', { name: selectedCategoryObj.name })}
                      value={renameCatValue}
                      onChange={(e) => setRenameCatValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleRenameCategory();
                        } else if (e.key === 'Escape') {
                          setRenamingCat(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn bulk-add-cat-save"
                      disabled={locked || !renameCatValue.trim()}
                      onClick={() => void handleRenameCategory()}
                    >
                      {t('bulkTable.renameSave')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost bulk-add-cat-cancel"
                      disabled={busy}
                      onClick={() => setRenamingCat(false)}
                    >
                      {t('categories.cancel')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost bulk-rename-btn"
                    disabled={busy}
                    onClick={() => {
                      setRenameCatValue(selectedCategoryObj.name);
                      setRenamingCat(true);
                      closeConfirm();
                    }}
                  >
                    <IconEdit />
                    <span>{t('bulkTable.renameCategory', { name: selectedCategoryObj.name })}</span>
                  </button>
                )
              ) : null}

              {selectedCategoryObj ? (
                <button
                  type="button"
                  className="btn btn-danger bulk-delete-btn"
                  disabled={busy}
                  onClick={() => {
                    rowFlow.cancel();
                    setError(null);
                    readFirst.fresh();
                    setConfirmMode('category');
                  }}
                >
                  <IconTrash />
                  <span>
                    {t('bulkTable.deleteCategoryAndItems', {
                      name: selectedCategoryObj.name,
                      count: catCounts.get(selectedCategoryObj.id) ?? 0,
                    })}
                  </span>
                </button>
              ) : null}

              {shownRows.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-danger bulk-delete-btn"
                  disabled={busy}
                  onClick={() => {
                    rowFlow.cancel();
                    setError(null);
                    readFirst.fresh();
                    setConfirmMode('shown');
                  }}
                >
                  <IconTrash />
                  <span>
                    {catFilter === 'none'
                      ? t('bulkTable.deleteAllInNone', { count: shownRows.length })
                      : t('bulkTable.deleteAllShown', { count: shownRows.length })}
                  </span>
                </button>
              ) : null}
            </div>
          </div>

          {asking ? (
            <div className="bulk-confirm-bar" role="alert">
              <span className="bulk-confirm-text">
                {t('deleteAsk', { name: asking.name })}
                {rowShelfLine ? ` ${rowShelfLine}` : null}
              </span>
              {/* The server said no: the reason, here, with the question still open. Nothing is reported deleted. */}
              {rowDelete.error ? <span className="bulk-confirm-error">{rowDelete.error}</span> : null}
              <div className="bulk-confirm-btns">
                {/* Not `disabled` while it is on its way: that would drop focus out of the dialog. The flow ignores a second tap. */}
                <button type="button" className="btn btn-danger" aria-disabled={rowDelete.busy || busy || readFirst.held} onClick={() => (busy || readFirst.held ? undefined : void rowFlow.confirm())}>
                  {rowDelete.busy ? t('bulkTable.deleting') : t('deletePermanently', { action: t('delete') })}
                </button>
                <button ref={rowCancelRef} type="button" className="btn btn-ghost" aria-disabled={rowDelete.busy} onClick={cancelRow}>
                  {t('bulkTable.confirmCancel')}
                </button>
              </div>
            </div>
          ) : confirmMode ? (
            <div className="bulk-confirm-bar" role="alert">
              <span className="bulk-confirm-text">
                {confirmMode === 'category' && selectedCategoryObj
                  ? t('bulkTable.confirmDeleteCategory', {
                      name: selectedCategoryObj.name,
                      count: catCounts.get(selectedCategoryObj.id) ?? 0,
                    })
                  : t('bulkTable.confirmDeleteShown', { count: shownRows.length })}
                {/* Retail QA, 29 Dec 2026 — the same total the product's own delete confirm gives: what leaves the shelf with them. */}
                {shelfLine ? ` ${shelfLine}` : null}
              </span>
              <div className="bulk-confirm-btns">
                {/* Not `disabled`, as above: the question may come back with new numbers, and focus stays on it. */}
                <button
                  type="button"
                  className="btn btn-danger"
                  aria-disabled={busy || readFirst.held}
                  onClick={() =>
                    busy || readFirst.held ? undefined : void (confirmMode === 'category' ? handleDeleteCategoryAndItems() : handleDeleteShown())
                  }
                >
                  {fieldsOff
                    ? t('bulkTable.deleting')
                    : t('bulkTable.confirmYes', {
                        count:
                          confirmMode === 'category' && selectedCategoryObj
                            ? catCounts.get(selectedCategoryObj.id) ?? 0
                            : shownRows.length,
                      })}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-disabled={fieldsOff}
                  onClick={() => (fieldsOff ? undefined : closeConfirm())}
                >
                  {t('bulkTable.confirmCancel')}
                </button>
              </div>
            </div>
          ) : null}

          {error || mayBeOld ? (
            <div className="banner banner-danger mnu-notice" role="alert">
              <span>{[error, mayBeOld ? t('shelfMayBeOld') : null].filter(Boolean).join(' ')}</span>
              {mayBeOld ? (
                <button type="button" className="mnu-undo" aria-disabled={busy} onClick={() => (busy ? undefined : readIfOwed.current())}>
                  {t('sizesList.retry')}
                </button>
              ) : null}
            </div>
          ) : null}
          {savedBanner ? (
            <div className="banner" role="status">
              {t('bulkTable.saved')}
            </div>
          ) : null}
          {deletedNote !== null ? (
            <div className="banner" role="status">
              {deletedNote}
            </div>
          ) : null}
        </div>

        <div className="bulk-edit-table-wrap">
          {shownRows.length === 0 ? (
            <div className="empty">{t(counted ? 'filters.none.all' : 'filters.none.uncounted')}</div>
          ) : (
            <table className="bulk-edit-table">
              <thead>
                <tr>
                  <th>{t('cols.product', { product: nouns.Product })}</th>
                  <th>{t('cols.category')}</th>
                  <th className="bulk-th-num">{t('bulkTable.priceRupees')}</th>
                  <th className="bulk-th-num">{t('bulkTable.costRupees')}</th>
                  <th>{t('cols.status')}</th>
                  <th className="bulk-th-act">{t('delete')}</th>
                </tr>
              </thead>
              <tbody>
                {shownRows.map((p) => {
                  const d = getField(p);
                  const dirty = isRowDirty(p, drafts[p.id]);
                  const rowBusy = rowBusyId === p.id;
                  return (
                    <tr key={p.id} className={dirty ? 'is-dirty' : undefined}>
                      <td className="bulk-td-name">
                        <input
                          type="text"
                          className="bulk-cell-input"
                          aria-label={`${t('form.name')} — ${p.name}`}
                          value={d.name}
                          disabled={fieldsOff || rowBusy}
                          onChange={(e) => updateField(p, { name: e.target.value })}
                        />
                      </td>
                      <td className="bulk-td-cat" data-label={t('cols.category')}>
                        <select
                          className="bulk-cell-select"
                          aria-label={`${t('cols.category')} — ${p.name}`}
                          value={d.categoryId}
                          disabled={fieldsOff || rowBusy}
                          onChange={(e) => updateField(p, { categoryId: e.target.value })}
                        >
                          <option value="">{t('bulkTable.noCategory')}</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="bulk-td-num bulk-td-price" data-label={t('bulkTable.priceRupees')}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          className="bulk-cell-input bulk-cell-num"
                          aria-label={`${t('bulkTable.priceRupees')} — ${p.name}`}
                          value={d.priceRupees}
                          disabled={fieldsOff || rowBusy}
                          onChange={(e) => updateField(p, { priceRupees: e.target.value })}
                        />
                      </td>
                      <td className="bulk-td-num bulk-td-cost" data-label={t('bulkTable.costRupees')}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          className="bulk-cell-input bulk-cell-num"
                          aria-label={`${t('bulkTable.costRupees')} — ${p.name}`}
                          placeholder="—"
                          value={d.costRupees}
                          disabled={fieldsOff || rowBusy}
                          onChange={(e) => updateField(p, { costRupees: e.target.value })}
                        />
                      </td>
                      <td className="bulk-td-status" data-label={t('cols.status')}>
                        <select
                          className="bulk-cell-select"
                          aria-label={`${t('cols.status')} — ${p.name}`}
                          value={d.active ? 'active' : 'retired'}
                          disabled={fieldsOff || rowBusy}
                          onChange={(e) => updateField(p, { active: e.target.value === 'active' })}
                        >
                          <option value="active">{counted ? t('inStock') : t('strip.onMenu')}</option>
                          <option value="retired">{counted ? t('retired') : t('strip.offMenu')}</option>
                        </select>
                      </td>
                      <td className="bulk-td-act">
                        <button
                          type="button"
                          className="btn btn-ghost bulk-row-del"
                          aria-label={t('bulkTable.deleteRowAria', { name: p.name })}
                          title={t('bulkTable.deleteRowAria', { name: p.name })}
                          data-row-del={p.id}
                          disabled={busy || rowBusy}
                          onClick={() => askRow(p)}
                        >
                          <IconTrash />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <footer className="bulk-edit-foot">
          <div className="bulk-edit-foot-status">
            {dirtyProducts.length > 0
              ? t('bulkTable.changedCount', { count: dirtyProducts.length })
              : t('bulkTable.subtitle', { shown: shownRows.length, total: products.length })}
          </div>
          <div className="bulk-edit-foot-btns">
            {dirtyProducts.length > 0 ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => setDrafts({})}
              >
                {t('bulkTable.discard')}
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
              {t('bulkTable.done')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || rowDelete.busy || dirtyProducts.length === 0}
              onClick={() => void handleSaveChanges()}
            >
              {fieldsOff ? t('bulkTable.saving') : t('bulkTable.saveChanges', { count: dirtyProducts.length })}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
