'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { api } from '../lib/api';
import type { ProductImportResult } from '../lib/api-types';
import { leaveImportedIds } from '../lib/labels-handoff';
import { mappingSummary, needingBarcode, notImported, notImportedCsv, stockNotApplied, type ColumnMap, type Field, type ProductDraft } from './product-import';

/** Rows listed by name before the rest are counted; a thousand-row file with a wrong column could skip all of them. */
const LISTED = 50;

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
  map,
  branchId,
  onClose,
}: {
  result: ProductImportResult;
  drafts: ProductDraft[];
  addStock: boolean;
  headers: string[];
  map: ColumnMap;
  /** Jira GRW-770 — the branch the file went to: where its barcodes are made. */
  branchId?: string;
  onClose: () => void;
}) {
  const t = useTranslations('products.import');
  const router = useRouter();
  const [making, setMaking] = useState(false);
  const [makeFailed, setMakeFailed] = useState(false);
  // FR-11 — codes for what THIS file made and has none, then their labels. Only when the API said which products those
  // were (an API a deploy behind does not) and there is at least one to make.
  const toCode = (result.uncodedIds ?? result.productIds ?? []).length > 0 && branchId ? needingBarcode(drafts) : 0;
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
  const reasonOf = (r: { reason: string; problem?: string }) => (r.reason === 'problem' && r.problem ? t('skipped.problem', { problem: t(`problems.${r.problem}` as 'problems.needsName') }) : t(`skipped.${r.reason}` as 'skipped.owner', { problem: '' }));
  /** FR-08 — the rows that did not go in, as a file to fix and upload again. Made here; nothing is fetched. */
  const downloadNotImported = () => {
    const fieldNames = Object.fromEntries(
      (['name', 'brand', 'size', 'colour', 'price', 'stock', 'barcode', 'sku', 'category', 'supplier', 'gst', 'hsn', 'cost', 'lowStock'] as Field[]).map((f) => [f, t(`fields.${f}`)]),
    ) as Record<Field, string>;
    const csv = notImportedCsv(drafts, {
      columns: { row: t('csvRow'), problem: t('csvError'), ...fieldNames },
      reason: (d) => reasonOf({ reason: d.skipReason ?? 'owner', problem: d.skipProblem }),
    });
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'not-imported.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const skipped = notImported(drafts);
  const stockUnused = stockNotApplied(drafts, addStock);
  const { used, unused } = mappingSummary(headers, map);
  const column = (name: string, i: number) => name || t('column', { n: i + 1 });

  return (
    <>
      <ul className="import-matched" aria-label={t('doneTitle')}>
        {result.created > 0 && (
          <li>
            <span className="import-matched-col">{t('doneAdded', { count: result.created })}</span>
          </li>
        )}
        {result.updated > 0 && (
          <li>
            <span className="import-matched-col">{t('doneUpdated', { count: result.updated })}</span>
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
      {result.categoryNames.length > 0 && <p className="confirm-body">{t('doneCategories', { names: result.categoryNames.join(', ') })}</p>}
      {/* Jira GRW-775 FR-04 — the suppliers the file added to this branch's list, named, so nothing appears unannounced. */}
      {result.suppliersCreated && result.suppliersCreated.length > 0 ? (
        <p className="confirm-body">{t('doneSuppliers', { count: result.suppliersCreated.length, names: result.suppliersCreated.join(', ') })}</p>
      ) : null}
      {stockUnused > 0 && <p className="confirm-body">{t('stockNotApplied', { count: stockUnused })}</p>}

      {skipped.length > 0 && (
        <section aria-label={t('notImportedTitle', { count: skipped.length })}>
          <h4 className="field-label">{t('notImportedTitle', { count: skipped.length })}</h4>
          {/* QA 2026-12-01 D2 — each reason says what is wrong; this line says where to fix it: the file, not this screen. */}
          <p className="import-unused">{t('notImportedFix')}</p>
          <ul className="import-matched">
            {skipped.slice(0, LISTED).map((r) => (
              <li key={r.row}>
                <span className="import-matched-col">{t('notImportedRow', { row: r.row, name: r.name || t('unnamed') })}</span>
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
              <span className="import-matched-becomes">{t(`fields.${u.field}`)}</span>
            </li>
          ))}
        </ul>
        {unused.length > 0 && <p className="import-unused">{t('notUsed', { names: unused.map((n, i) => column(n, i)).join(', ') })}</p>}
        <p className="import-unused">{t('mappingCheck')}</p>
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
