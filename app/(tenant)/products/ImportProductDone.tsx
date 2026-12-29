'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { api } from '../lib/api';
import type { ProductImportResult, ShelfSize } from '../lib/api-types';
import { leaveImportedIds } from '../lib/labels-handoff';
import { useAreas } from '../components/SessionProvider';
import { csvHeadings, datesNotSaved, datesSent, countsNotOpened, datesWaiting, mappingSummary, needingBarcode, notImported, notImportedCsv, stockNotApplied, type ColumnMap, type Field, type ProductDraft } from './product-import';

/** QA, 2026-12-29 — a cell of 12,000 words was printed in full, and the rows after it were out of reach. */
const shortName = (name: string) => (name.length > 120 ? `${name.slice(0, 120)}…` : name);
/** Rows listed by name before the rest are counted; a thousand-row file with a wrong column could skip all of them. */
const LISTED = 50;
/** How many sizes whose count was not used are named, one line each, before the rest are counted. */
const SIZES_NAMED = 5;

/**
 * Owner, 2026-10-18 — what the import did, and what it read, once it has done it.
 *
 * Three things the owner needs and the product screen cannot give them afterwards: which rows were NOT imported and
 * why (a negative number, a repeat, one they skipped), what appeared on their shelf that they did not type (new
 * categories), and how each column of their file was read — so a column taken for the wrong thing is found now,
 * while the file is still open, not when a price looks odd a week later.
 */
export function ImportProductDone({
  result,
  drafts,
  addStock,
  headers,
  rows = [],
  map,
  without = [],
  hidden = {},
  branchId,
  sizes = [],
  onClose,
}: {
  result: ProductImportResult;
  drafts: ProductDraft[];
  addStock: boolean;
  headers: string[];
  /**
   * Code review 2026-12-29, seventh pass #2 — the file's rows as they were read, the fields that are not offered here
   * (`notOffered`) and the columns taken out for them (`hiddenColumns`): the "not imported" file writes those columns as the
   * file had them, so the corrected file does not come back without its cost.
   */
  rows?: readonly (readonly string[])[];
  map: ColumnMap;
  without?: readonly Field[];
  hidden?: Partial<ColumnMap>;
  /** Jira GRW-770 — the branch the file went to: where its barcodes are made. */
  branchId?: string;
  /** The branch's sizes, as the review had them: which size of a product was new, and so opened with no date. */
  sizes?: readonly ShelfSize[];
  onClose: () => void;
}) {
  const t = useTranslations('products.import');
  const router = useRouter();
  const [making, setMaking] = useState(false);
  const [makeFailed, setMakeFailed] = useState(false);
  // Retail QA 2026-12-29 (blind QA, point 5) — a kitchen imports its MENU: dishes on a menu, as the match step and the review
  // call them (it said "Product name", "3 products added", "on your shelf"), and no barcodes to make.
  const counted = useAreas().stock;
  const label = (f: Field) => (!counted && f === 'name' ? t('fields.nameUncounted') : t(`fields.${f}`));
  // FR-11 — codes for what THIS file made and has none, then their labels. Only when the API said which products those
  // were (an API a deploy behind does not) and there is at least one to make.
  const toCode = counted && (result.uncodedIds ?? result.productIds ?? []).length > 0 && branchId ? needingBarcode(drafts) : 0;
  const makeAndPrint = async () => {
    if (!branchId || !result.productIds) return;
    setMaking(true);
    setMakeFailed(false);
    try {
      // Code review 2026-12-01 #4 — code only the products a row of the file left without one, and choose for printing
      // exactly the codes just made: a price-only correction of a thousand products is not a thousand labels.
      const made = await api.makeBarcodes(branchId, undefined, result.uncodedIds ?? result.productIds);
      leaveImportedIds(made.codes.map((c) => (c.variantId ? `${c.productId}|${c.variantId}` : c.productId)));
      router.push(`/stock/labels?location=${encodeURIComponent(branchId)}&from=import`);
    } catch {
      setMakeFailed(true);
      setMaking(false);
    }
  };
  const reasonOf = (r: { reason: string; problem?: string }) =>
    r.reason === 'problem' && r.problem
      ? t('skipped.problem', { problem: t(`problems.${r.problem}` as 'problems.needsName') })
      : t(`skipped.${!counted && r.reason === 'repeat' ? 'repeatUncounted' : r.reason}` as 'skipped.owner', { problem: '' });
  /** FR-08 — the rows that did not go in, as a file to fix and upload again. Made here; nothing is fetched. */
  const downloadNotImported = () => {
    const csv = notImportedCsv(
      drafts,
      {
        // Code review 2026-12-29 #1 — every column under its own heading, Expiry and Batch too: the fixed file is read back as it was.
        columns: csvHeadings(label, t('csvRow'), t('csvError')),
        reason: (d) => reasonOf({ reason: d.skipReason ?? 'owner', problem: d.skipProblem }),
      },
      { headers, rows, map, without, hidden },
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'not-imported.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const skipped = notImported(drafts);
  const stockUnused = stockNotApplied(drafts, addStock, sizes);
  // Code review 2026-12-29, ninth pass — a size this screen took for new, that was there by the time the file landed: its count
  // was not used (a size opens with a count once). Each is named with what the shelf holds, so no piece goes missing in silence.
  const notOpened = countsNotOpened(result, drafts, sizes);
  // Retail QA 2026-12-29 — rows that went in with an Expiry or Batch cell the import did not save: said here too.
  // Code review 2026-12-29 #3 — and the dates the API was asked to save and did not: it answers how many it saved. An API a deploy
  // behind gives no answer; it saved the dates of stock added to a product kept by date, and dropped a new product's.
  const sent = datesSent(drafts, addStock, sizes);
  const dropped = result.datesSaved === undefined ? sent.created : Math.max(0, sent.created + sent.added - result.datesSaved);
  // Retail QA 2026-12-29 (blind QA, point 7) — a new product with a date and no pieces has no place for a date yet: said apart,
  // in the review's own words ("Write the date when the stock comes in"), not "Open the product and write the date there".
  const datesAwaited = datesWaiting(drafts, addStock, sizes);
  const datesUnused = datesNotSaved(drafts, addStock, sizes) - datesAwaited + dropped;
  const { used, unused } = mappingSummary(headers, map);
  const column = (name: string, i: number) => name || t('column', { n: i + 1 });

  return (
    <>
      {/* Black-box QA 2026-12-29 — the answer to a file that was saved the first time it was sent: "Stock added — 5 in all" was said
          while the 15 stayed 15. What follows is what the FIRST time did. */}
      {result.savedBefore && (
        <p className="confirm-body" role="status">
          {t('doneSavedBefore')}
        </p>
      )}
      <ul className="import-matched" aria-label={t(result.savedBefore ? 'doneFirstTime' : 'doneTitle')}>
        {result.created > 0 && (
          <li>
            <span className="import-matched-col">{t(counted ? 'doneAdded' : 'doneAddedUncounted', { count: result.created })}</span>
          </li>
        )}
        {result.updated > 0 && (
          <li>
            <span className="import-matched-col">{t(counted ? 'doneUpdated' : 'doneUpdatedUncounted', { count: result.updated })}</span>
          </li>
        )}
        {(result.sizesCreated ?? 0) > 0 && (
          <li>
            <span className="import-matched-col">{t('doneSizes', { count: result.sizesCreated! })}</span>
          </li>
        )}
        {result.stockAdded > 0 && (
          <li>
            <span className="import-matched-col">{t('doneStockAdded', { count: result.stockAdded, units: result.unitsAdded })}</span>
          </li>
        )}
        {result.created === 0 && result.updated === 0 && result.stockAdded === 0 && (
          <li>
            <span className="import-matched-col">{t('doneNothing')}</span>
          </li>
        )}
      </ul>
      {result.savedBefore && result.unitsAdded > 0 && <p className="confirm-body">{t('doneOnceMore')}</p>}
      {result.categoryNames.length > 0 && <p className="confirm-body">{t('doneCategories', { names: result.categoryNames.join(', ') })}</p>}
      {/* Jira GRW-775 FR-04 — the suppliers the file added to this branch's list, named, so nothing appears unannounced. */}
      {result.suppliersCreated && result.suppliersCreated.length > 0 ? (
        <p className="confirm-body">{t('doneSuppliers', { count: result.suppliersCreated.length, names: result.suppliersCreated.join(', ') })}</p>
      ) : null}
      {stockUnused > 0 && <p className="confirm-body">{t('stockNotApplied', { count: stockUnused })}</p>}
      {notOpened.slice(0, SIZES_NAMED).map((z) => (
        <p key={z.name} className="confirm-body">
          {t('sizeAlreadyThere', z)}
        </p>
      ))}
      {notOpened.length > SIZES_NAMED && <p className="confirm-body">{t('sizeAlreadyThereMore', { count: notOpened.length - SIZES_NAMED })}</p>}
      {datesUnused > 0 && <p className="confirm-body">{t('datesNotSaved', { count: datesUnused })}</p>}
      {datesAwaited > 0 && <p className="confirm-body">{t('datesWaiting', { count: datesAwaited })}</p>}

      {skipped.length > 0 && (
        <section aria-label={t('notImportedTitle', { count: skipped.length })}>
          <h4 className="field-label">{t('notImportedTitle', { count: skipped.length })}</h4>
          {/* QA 2026-12-01 D2 — each reason says what is wrong; this line says where to fix it: the file, not this screen. */}
          <p className="import-unused">{t('notImportedFix')}</p>
          <ul className="import-matched">
            {skipped.slice(0, LISTED).map((r) => (
              <li key={r.row}>
                <span className="import-matched-col">{t('notImportedRow', { row: r.row, name: shortName(r.name) || t('unnamed') })}</span>
                <span className="import-matched-becomes">{reasonOf(r)}</span>
              </li>
            ))}
          </ul>
          {skipped.length > LISTED && <p className="import-unused">{t('notImportedMore', { count: skipped.length - LISTED })}</p>}
          <button type="button" className="btn btn-ghost import-change" onClick={downloadNotImported}>
            {t('downloadProblems')}
          </button>
        </section>
      )}

      <section aria-label={t('mappingTitle')}>
        <h4 className="field-label">{t('mappingTitle')}</h4>
        <ul className="import-matched">
          {used.map((u, i) => (
            <li key={`${u.field}-${i}`}>
              <span className="import-matched-col">{column(u.column, i)}</span>
              <span className="import-matched-becomes">{label(u.field)}</span>
            </li>
          ))}
        </ul>
        {unused.length > 0 && <p className="import-unused">{t('notUsed', { names: unused.map((n, i) => column(n, i)).join(', ') })}</p>}
        <p className="import-unused">{t(counted ? 'mappingCheck' : 'mappingCheckUncounted')}</p>
      </section>

      {makeFailed && (
        <div role="alert" className="field-error">
          {t('makeBarcodesFailed')}
        </div>
      )}
      <div className="modal-actions import-done-actions">
        {toCode > 0 && (
          <button type="button" className="btn btn-ghost import-done-make" disabled={making} onClick={() => void makeAndPrint()}>
            {making ? t('makingBarcodes') : t('makeBarcodes', { count: toCode })}
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>
          {t('close')}
        </button>
      </div>
    </>
  );
}
