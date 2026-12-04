'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useDialog } from '../../shared/a11y/useDialog';
import type { Product, ProductCategory, ProductImportResult, ShelfSize } from '../lib/api-types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useAreas, useMayOpen, useSizesOn } from '../components/SessionProvider';
import { ImportProductDone } from './ImportProductDone';
import { ImportProductColumns } from './ImportProductColumns';
import { ImportProductReview } from './ImportProductReview';
import { buildDrafts, fromRemembered, matchedAll, suggest, toRemembered, SAMPLE_CSV, SAMPLE_MENU_CSV, SAMPLE_SIZED_CSV, type ColumnMap, type ProductDraft } from './product-import';

/**
 * Owner, 2026-10-18 — load the shelf from a spreadsheet: pick the file, confirm which column is which, check every
 * row before anything is written.
 *
 * The same three steps as the price-list import, because it is the same job. The write is one transaction — a file
 * either lands whole or not at all — and a row that matches a product already on the shelf corrects it rather than
 * making a second copy.
 */
export function ImportProducts({
  shelf,
  categories,
  branchId,
  onClose,
  onImported,
}: {
  /** The branch's whole shelf, retired products too — what a row of the file is matched against. */
  shelf: Product[];
  categories: ProductCategory[];
  branchId: string;
  onClose: () => void;
  onImported: (result: ProductImportResult) => void;
}) {
  const t = useTranslations('products.import');
  const counted = useAreas().stock;
  const sizesOn = useSizesOn() && counted;
  // Jira GRW-775 FR-04 — a Supplier column is read only where the person can open the supplier list it fills (Stock › Suppliers).
  const suppliersOn = useMayOpen()('/stock/suppliers') && counted;
  const [step, setStep] = useState<'pick' | 'map' | 'review' | 'done'>('pick');
  const [result, setResult] = useState<ProductImportResult | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<ColumnMap | null>(null);
  const [drafts, setDrafts] = useState<ProductDraft[]>([]);
  // Off unless the owner turns it on: a file that carries the counts as they stand would otherwise be counted twice.
  const [addStock, setAddStock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Jira GRW-770 — "Remember for next time", on by default; `remembered` when this file's columns were matched from it.
  const [remember, setRemember] = useState(true);
  const [remembered, setRemembered] = useState(false);
  // QA 2026-12-01 bug 2 — the match was refused with nothing said; now the owner is told it was not kept.
  const [rememberFailed, setRememberFailed] = useState(false);
  // QA 2026-12-01 bug 1 — the branch's sizes with their codes, so the review sees a barcode a size already holds.
  // Read once as the dialog opens; a failure leaves the review as it was, and the API still refuses the clash.
  const [sizes, setSizes] = useState<ShelfSize[]>([]);
  useEffect(() => {
    if (!counted) return;
    let live = true;
    api.importSizes(branchId).then(
      (list) => live && setSizes(list),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [branchId, counted]);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Closing mid-review would throw away every fix the owner has made, so it asks first. Once the file is in, or
  // before there is anything to lose, it just closes.
  const requestClose = () => (step === 'review' ? setLeaving(true) : onClose());
  // Escape closes, Tab stays inside, focus goes back to the button that opened it — except while a file is being read,
  // and while the "leave?" question is up, which answers Escape itself.
  useDialog(dialogRef, { onClose: busy || leaving ? undefined : requestClose });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const sheet = await api.parseProductSheet(file);
      setHeaders(sheet.headers);
      setRows(sheet.rows);
      // A match the business kept for these very columns comes first; it is only a convenience, so a failure guesses.
      const kept = await api.findImportColumnMap(sheet.headers).then((r) => r.map, () => null);
      const fromKept = kept ? fromRemembered(sheet.headers, kept) : null;
      const usable = fromKept && matchedAll(fromKept);
      const matched = usable ? fromKept : suggest(sheet.headers);
      setMap(suppliersOn ? matched : { ...matched, supplier: -1 });
      setRemembered(!!usable);
      setStep('map');
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('readFailed'));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  /** A starter file, made here: nothing is fetched, and the owner can fill it in or see what the importer recognises. */
  const downloadSample = () => {
    const csv = !counted ? SAMPLE_MENU_CSV : sizesOn ? SAMPLE_SIZED_CSV : SAMPLE_CSV;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = counted ? 'products-sample.csv' : 'menu-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const dialogTitle = t(counted ? 'title' : 'titleUncounted');
  const reviewHeading = t(counted ? 'reviewTitle' : 'reviewTitleUncounted', { count: drafts.length });

  return (
    <div className="modal-backdrop" onClick={busy || leaving ? undefined : requestClose}>
      <div className="modal import-modal" role="dialog" aria-modal="true" aria-label={dialogTitle} ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <h3>{step === 'map' ? t('mapTitle') : step === 'review' ? reviewHeading : step === 'done' ? t('doneTitle') : dialogTitle}</h3>

        {step === 'pick' && (
          <>
            <p className="confirm-body">{t('pickBody')}</p>
            <p className="confirm-body">{t(counted ? 'pickColumns' : 'pickColumnsUncounted')}</p>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" style={{ display: 'none' }} onChange={(e) => pick(e.target.files?.[0])} />
            <button type="button" className="btn btn-ghost import-change" disabled={busy} onClick={downloadSample}>
              {t('sample')}
            </button>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
                {t('cancel')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                {busy ? t('reading') : t('chooseFile')}
              </button>
            </div>
          </>
        )}

        {step === 'map' && map && (
          <ImportProductColumns
            headers={headers}
            rows={rows}
            map={map}
            onMap={setMap}
            sizesOn={sizesOn}
            suppliersOn={suppliersOn}
            remember={remember}
            onRemember={setRemember}
            remembered={remembered}
            onBack={() => setStep('pick')}
            onNext={() => {
              // Kept for the business's next file; a failure here costs nothing but the convenience.
              setRememberFailed(false);
              if (remember) void api.saveImportColumnMap(headers, toRemembered(headers, map)).catch(() => setRememberFailed(true));
              setDrafts(buildDrafts(rows, map, shelf));
              setStep('review');
            }}
          />
        )}

        {step === 'review' && rememberFailed && <p className="import-unused">{t('rememberFailed')}</p>}
        {step === 'review' && (
          <ImportProductReview
            drafts={drafts}
            setDrafts={setDrafts}
            shelf={shelf}
            sizes={sizes}
            categories={categories.map((c) => c.name)}
            branchId={branchId}
            addStock={addStock}
            setAddStock={setAddStock}
            sizesOn={sizesOn}
            onBack={() => setStep('map')}
            onImported={(r) => {
              setResult(r);
              setStep('done');
              onImported(r);
            }}
          />
        )}

        {step === 'done' && result && map && <ImportProductDone result={result} drafts={drafts} addStock={addStock} headers={headers} map={map} branchId={branchId} onClose={onClose} />}

        {step !== 'review' && step !== 'done' && error && (
          <div role="alert" className="field-error" style={{ marginTop: 12 }}>
            {error}
          </div>
        )}
      </div>
      {leaving && (
        <ConfirmDialog
          title={t('leaveTitle')}
          body={t('leaveBody')}
          confirmLabel={t('leaveGo')}
          cancelLabel={t('leaveStay')}
          tone="danger"
          onConfirm={onClose}
          onCancel={() => setLeaving(false)}
        />
      )}
    </div>
  );
}
