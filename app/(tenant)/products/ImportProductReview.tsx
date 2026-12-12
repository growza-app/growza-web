'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import { isStockRepeat, newRequestKey } from '../lib/request-key';
import type { Product, ProductImportResult, ShelfSize } from '../lib/api-types';
import { IconChevronRight } from '../components/icons';
import { useAreas, useSession } from '../components/SessionProvider';
import { businessToday } from '../lib/kitchen-units';
import {
  countDrafts,
  differingCell,
  hasStockToChoose,
  isSized,
  matchExisting,
  MAX_NEW_CATEGORIES,
  newCategoryNames,
  problemField,
  reviewProblems,
  rupeeText,
  skipProblemRows,
  stockNotApplied,
  stockToAdd,
  toItems,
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
  onBack: () => void;
  onImported: (result: ProductImportResult) => void;
}) {
  const t = useTranslations('products.import');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Retail hardening 2026-11-28 — one request id per review: the same file sent again after a lost answer adds nothing twice.
  const requestKey = useRef<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<number | null>(null);
  const rowRefs = useRef(new Map<number, HTMLLIElement>());
  // QA 2026-12-01 D3 — a row opened by its problem shows the field the problem is about; these rows show every field.
  const [allFields, setAllFields] = useState<ReadonlySet<number>>(() => new Set());
  // QA 2026-12-01 bug 1 — a code the API refused that the review could not see (another person saved it meanwhile):
  // kept against its row while the row still carries it, so the row can be fixed or skipped like any other problem.
  const [refused, setRefused] = useState<{ row: number; field: 'barcode' | 'sku'; value: string }[]>([]);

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

  const problems = useMemo(() => {
    const found = reviewProblems(rows, shelf, { addStock: adding, sizesOn, sizes, today });
    return found.map((p, i): ProductProblem | null => {
      const d = rows[i]!;
      if (p || d.skip) return p;
      const hit = refused.find((r) => r.row === d.row && d[r.field].trim().toLowerCase() === r.value);
      return hit ? (hit.field === 'barcode' ? 'barcodeTaken' : 'skuTaken') : null;
    });
  }, [rows, shelf, adding, sizesOn, sizes, today, refused]);
  const counts = countDrafts(rows, problems);
  const newCategories = useMemo(() => newCategoryNames(rows, categories), [rows, categories]);
  const tooManyCategories = newCategories.length > MAX_NEW_CATEGORIES;
  const stockUnused = stockNotApplied(rows, adding);
  const stockChoice = counted && hasStockToChoose(rows);
  const stockAdding = stockToAdd(rows);
  const chipCount: Record<Filter, number> = { all: rows.length, fix: counts.fix, existing: counts.update, skipped: counts.skipped };
  // A filter whose rows have all been fixed would show an empty list; go back to the whole one instead.
  const shown: Filter = filter !== 'all' && chipCount[filter] === 0 ? 'all' : filter;
  const visible = rows
    .map((draft, index) => ({ draft, index, problem: problems[index] ?? null }))
    .filter(({ draft, problem }) => (shown === 'fix' ? problem !== null : shown === 'existing' ? !draft.skip && !!draft.existing : shown === 'skipped' ? draft.skip : true));
  const toSave = counts.create + counts.update;

  const update = (i: number, patch: Partial<ProductDraft>) =>
    setDrafts((prev) =>
      prev.map((d, idx) => {
        if (idx !== i) return d;
        const next = { ...d, ...patch };
        // Naming a different product, or a different code, may make this row a correction of one already on the shelf.
        if ('name' in patch || 'barcode' in patch || 'sku' in patch) next.existing = matchExisting(next, shelf);
        return next;
      }),
    );

  const reveal = (index: number) => {
    setFilter('all');
    setEditing(index);
    window.setTimeout(() => rowRefs.current.get(index)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    requestKey.current ??= newRequestKey();
    try {
      const done = await api.importProducts(branchId, toItems(rows, adding, { size: t('fields.size'), colour: t('fields.colour') }), requestKey.current);
      requestKey.current = null;
      onImported(done);
    } catch (err) {
      if (isStockRepeat(err)) requestKey.current = null;
      // The API names the row of the file it objected to; take the owner to it rather than leave them to hunt.
      const body = err instanceof ApiError ? (err.body as { row?: unknown; field?: unknown; reason?: unknown } | undefined) : undefined;
      const row = body?.row;
      const at = typeof row === 'number' ? rows.findIndex((d) => d.row === row) : -1;
      const field = body?.field === 'barcode' || body?.reason === 'barcode_taken' ? 'barcode' : body?.field === 'sku' || body?.reason === 'sku_taken' ? 'sku' : null;
      if (at >= 0 && field && rows[at]![field].trim()) {
        // Said on the row, under its field, where Skip can set it aside — not only in a line at the bottom.
        setRefused((prev) => [...prev, { row: rows[at]!.row, field, value: rows[at]![field].trim().toLowerCase() }]);
        setError(null);
      } else setError(err instanceof ApiError && err.status < 500 ? err.message : t('importFailed'));
      if (at >= 0) reveal(at);
    } finally {
      setBusy(false);
    }
  };

  const goToProblem = () => {
    const at = problems.findIndex((p) => p !== null);
    if (at < 0) return;
    setFilter('fix');
    setEditing(at);
    window.setTimeout(() => rowRefs.current.get(at)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const chips: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: t('filterAll') },
    { key: 'fix', label: t('filterFix') },
    { key: 'existing', label: t('filterExisting') },
    { key: 'skipped', label: t('filterSkipped') },
  ];
  const problemText = (p: ProductProblem) => t(`problems.${p}`);

  return (
    <>
      {/* A kitchen has a menu, not a shelf, and dishes on it rather than products. */}
      <p className="confirm-body">{t(counted ? 'summary' : 'summaryUncounted', { create: counts.create, update: counts.update })}</p>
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
            <button type="button" className="rv-chip" aria-pressed={!addStock} onClick={() => setAddStock(false)}>
              {t('stockModeLeave')}
            </button>
            <button type="button" className="rv-chip" aria-pressed={addStock} onClick={() => setAddStock(true)}>
              {t('stockModeAdd')}
            </button>
          </div>
          <p className="confirm-body">{adding ? t('stockModeAddNote', { count: stockAdding.count, units: stockAdding.units }) : t('stockNotApplied', { count: stockUnused })}</p>
        </>
      )}
      {counts.sizes > 0 && <p className="confirm-body">{t('summarySizes', { count: counts.sizes })}</p>}
      {counts.skipped > 0 && <p className="confirm-body">{t('willSkip', { count: counts.skipped })}</p>}
      <div className="rv-chips" role="group" aria-label={t('filterLabel')}>
        {chips
          .filter((c) => c.key === 'all' || chipCount[c.key] > 0)
          .map((c) => (
            <button key={c.key} type="button" className={`rv-chip ${c.key === 'fix' ? 'is-fix' : ''}`} aria-pressed={shown === c.key} onClick={() => setFilter(c.key)}>
              {c.label} <b>{chipCount[c.key]}</b>
            </button>
          ))}
      </div>

      <div className="rv-list">
        <ul className="rv-rows">
          {visible.map(({ draft: d, index: i, problem }) => {
            const open = !d.skip && (editing === i || problem !== null);
            const all = (
              counted
                ? EDITABLE
                : EDITABLE.filter((f) => f.key !== 'stock' && f.key !== 'lowStock' && f.key !== 'barcode' && f.key !== 'sku' && f.key !== 'hsn')
            )
              // Retail hardening 2026-11-28 — the size cell only where a size can go: a row that has one, or a product with sizes.
              .filter((f) => (f.key !== 'size' && f.key !== 'colour') || (counted && (d.size.trim() !== '' || d.colour.trim() !== '' || isSized(d.existing) || (sizesOn && !d.existing))))
              .filter((f) => f.key !== 'brand' || counted)
              // Jira GRW-783 — Expiry and Batch only where they are used: stock added to a product kept by date.
              .filter((f) => (f.key !== 'expiry' && f.key !== 'batch') || (adding && d.existing?.hasExpiry === true));
            // QA 2026-12-01 D3 — the problem is said under its field, and that field comes first. A row opened
            // BY its problem shows only the fields it is about until the owner asks for the rest.
            const bad = problem ? (problem === 'differs' ? differingCell(rows, i) : problemField(problem)) : null;
            // The problem is said once: under its field when the row is open and that field is drawn, else on the summary.
            const saidUnderField = open && !!bad && all.some((f) => f.field === bad);
            const meta = [
              d.size.trim() || d.colour.trim() ? t('sizeShort', { size: [d.size.trim(), d.colour.trim()].filter(Boolean).join(' / ') }) : null,
              d.price.trim() ? rupeeText(d.price) : d.existing ? formatMoney(d.existing.priceMinor, d.existing.currency) : t('noPrice'),
              !d.existing && d.stock.trim() ? t('stockShort', { n: d.stock }) : null,
              adding && d.existing && Number(d.stock) > 0 ? t('stockAddShort', { n: d.stock }) : null,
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
                  <button type="button" className="rv-summary" aria-expanded={open} disabled={d.skip} onClick={() => setEditing(editing === i ? null : i)}>
                    <span className="rv-main">
                      <span className="rv-name">{d.name.trim() || d.existing?.name || t('unnamed')}</span>
                      <span className="rv-meta">{meta}</span>
                      {d.skip && d.skipReason ? (
                        <span className="import-issue rv-flag">
                          {d.skipReason === 'problem' && d.skipProblem ? t('skipped.problem', { problem: problemText(d.skipProblem) }) : t(`skipped.${d.skipReason}`, { problem: '' })}
                        </span>
                      ) : problem ? (
                        saidUnderField ? null : <span className="import-issue rv-flag">{problemText(problem)}</span>
                      ) : d.existing ? (
                        <span className="chip chip-reminder rv-flag">{t(d.existing.active ? 'haveIt' : 'retiredHaveIt', { price: formatMoney(d.existing.priceMinor, d.existing.currency) })}</span>
                      ) : null}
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
                      const about = (f: (typeof EDITABLE)[number]) => f.field === bad || (bad === 'size' && f.field === 'colour' && problem === 'needsBoth');
                      const ordered = bad ? [...all.filter(about), ...all.filter((f) => !about(f))] : all;
                      const compact = !!bad && editing !== i && !allFields.has(i) && ordered.some(about) && ordered.length > ordered.filter(about).length;
                      const drawn = compact ? ordered.filter(about) : ordered;
                      const errorId = `rv-err-${i}`;
                      return (
                        <>
                          {drawn.map((f) => {
                            // A correction never renames a product or moves its count; the cell is shown, not editable.
                            const locked = !!d.existing && (f.key === 'name' || (f.key === 'stock' && !adding));
                            const fieldLabel =
                              f.key === 'stock' && d.existing && adding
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
                                  title={locked ? t('correctionOnly') : undefined}
                                  aria-label={t('rowCell', { n: d.row, field: fieldLabel })}
                                  aria-invalid={isBad || undefined}
                                  aria-describedby={isBad ? errorId : undefined}
                                  onChange={(e) => update(i, { [f.key]: e.target.value } as Partial<ProductDraft>)}
                                />
                                {isBad && (
                                  <span id={errorId} className="field-error">
                                    {problemText(problem!)}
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
                    <button type="button" className="btn btn-ghost rv-skip" onClick={() => update(i, { skip: true, skipReason: 'owner' })}>
                      {t('skip')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {error && (
        <div role="alert" className="field-error" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      {/* FR-08 — a long file with a few bad rows: the good rows go in now, the rest come back as a file to fix. */}
      {counts.fix > 0 && toSave > 0 && (
        <button type="button" className="btn btn-ghost import-change" disabled={busy} onClick={() => setDrafts((prev) => skipProblemRows(prev, problems))}>
          {t('skipProblems', { count: counts.fix })}
        </button>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onBack}>
          {t('back')}
        </button>
        <button type="button" className="btn" disabled={busy || toSave === 0 || tooManyCategories} onClick={counts.fix > 0 ? goToProblem : apply}>
          {busy ? t('importing') : counts.fix > 0 ? t('fixFirst', { count: counts.fix }) : t(counted ? 'importN' : 'importNUncounted', { count: toSave })}
        </button>
      </div>
    </>
  );
}


