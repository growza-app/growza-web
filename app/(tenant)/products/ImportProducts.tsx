'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useDialog } from '../../shared/a11y/useDialog';
import type { Product, ProductCategory, ProductImportResult, ShelfSize } from '../lib/api-types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useAreas, useMayOpen, useSeesCost, useSession, useSizesOn } from '../components/SessionProvider';
import { ImportProductDone } from './ImportProductDone';
import { ImportProductColumns } from './ImportProductColumns';
import { ImportProductReview } from './ImportProductReview';
import { mayChangeShelf } from './throw-away-words';
import { afterSend, bodyPrint, deviceStorage, keepFileSend, newFileSend, openFileSend, type FileSend } from './import-once';
import { buildDrafts, fieldsRead, hiddenColumns, matchHeaders, MATCHER_VERSION, notOffered, rematch, sampleFor, toRemembered, turnedToShelf, type ColumnMap, type ProductDraft, type TurnedRow } from './product-import';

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
  // Retail QA 2026-12-29 — an Expiry or Batch column is read only where dates are kept (a business that counts its stock) by
  // one who may switch "Has an expiry date" on (the API's rule); anywhere else the columns are "Not used", and said to be.
  const session = useSession();
  // Whose the kept request id is (`import-once.ts`).
  const who = session?.userId ?? null;
  const expiryOn = counted && mayChangeShelf(session?.role, session?.areas?.pages);
  // Code review 2026-12-29, sixth pass #1 — the API drops a cost posted by one who is not sent cost: no "Bought for" column for them.
  const seesCost = useSeesCost();
  // The fields a column cannot become here: ONE list, for the match, the choices of the columns step and the cells of the review.
  const without = notOffered({ sizesOn, suppliersOn, expiryOn, counted, seesCost });
  const [step, setStep] = useState<'pick' | 'map' | 'review' | 'done'>('pick');
  const [result, setResult] = useState<ProductImportResult | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<ColumnMap | null>(null);
  // Columns this person is not shown (Supplier), kept with the match all the same: it is the whole business's.
  const [hidden, setHidden] = useState<Partial<ColumnMap>>({});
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
  // Whether they were read at all: rows matched before that know no size's barcode.
  const sizesRead = useRef(false);
  // Code review 2026-12-29, ninth pass — a read that failed is not a shelf with no sizes: with none known, every size of a file
  // reads as new, and its count is sent to open a size that is there. The review says so, and Import waits for "Try again".
  const [sizesUnread, setSizesUnread] = useState(false);
  useEffect(() => {
    if (!counted) return;
    let live = true;
    api.importSizes(branchId).then(
      (list) => {
        if (!live) return;
        sizesRead.current = true;
        setSizes(list);
        setSizesUnread(false);
      },
      () => live && setSizesUnread(true),
    );
    return () => {
      live = false;
    };
  }, [branchId, counted]);
  /*
   * Retail QA 2026-12-29 (blind QA) — the shelf as it is NOW. `shelf` is what the page had when it was opened: two people check
   * the same new file, the first imports, and the second's rows stayed "new products" whatever they pressed. The shelf and its
   * sizes are read again when the rows are checked and when the review asks ("Check again"), and the rows are matched again;
   * what was typed in the review is kept. An answer that comes after the file went in, or after Back, is dropped.
   */
  const [fresh, setFresh] = useState<Product[] | null>(null);
  const shelfNow = fresh ?? shelf;
  const reading = useRef(0);
  /*
   * Code review 2026-12-29, eighth pass (HIGH) — a re-match that finds a NEW row (or a new size) on the shelf: somebody saved it,
   * or this file was saved and its answer lost. With "Add to stock" on, its count was then ADDED to the count that had just opened
   * it (Hockey Stick 6 became 12). The choice goes back to "Leave counts as they are" for the whole file, and the review says why;
   * the person may choose "Add to stock" again, having seen it. `leaveCounts`: the review asks for that whatever turned (the last
   * send got no answer). `sent`: this file's request id, kept here so that Back and Next do not lose it.
   */
  const sent = useRef<FileSend>(newFileSend());
  // QA 2026-12-29 — … and a RELOAD, or a closed tab, does not lose it either: it is kept in the device's storage while an id is held
  // (10 minutes), so the same file sent again gets the saved answer, and is not counted twice. `fileId` is what makes it the same
  // file: its own headings and rows, whatever columns are matched. It is looked for when the columns are matched.
  const [fileId, setFileId] = useState('');
  // It is let go when the person leaves "Import finished", not when the answer comes: a page that is being reloaded still gets the
  // answer, and nobody sees it. (A reload does not run this; closing the dialog, or going to the labels, does.)
  useEffect(() => {
    if (step !== 'done') return;
    const file = sent.current;
    return () => {
      afterSend(file, 'saved');
      keepFileSend(deviceStorage(), branchId, file, who);
    };
  }, [step, branchId, who]);
  const [putBack, setPutBack] = useState<TurnedRow[] | null>(null);
  const live = useRef({ drafts, sizes, addStock });
  useEffect(() => {
    live.current = { drafts, sizes, addStock };
  });
  const recheck = async (leaveCounts = false) => {
    const mine = ++reading.current;
    const [list, own] = await Promise.all([api.productsAll(branchId), counted ? api.importSizes(branchId).then((r) => r, () => null) : null]);
    if (mine !== reading.current) return;
    const before = live.current;
    const known = own ?? before.sizes;
    const after = rematch(before.drafts, list, known);
    // Rows matched before the sizes were read: one that a size's barcode finds now was on the shelf all along, it did not turn up.
    const was = sizesRead.current ? before.drafts : rematch(before.drafts, shelfNow, known);
    const turned = turnedToShelf(was, after, before.sizes, known);
    setFresh(list);
    if (own) {
      sizesRead.current = true;
      setSizes(own);
    }
    if (counted) setSizesUnread(!own);
    setDrafts((prev) => rematch(prev, list, known));
    if (before.addStock && (turned.length > 0 || leaveCounts)) {
      setAddStock(false);
      setPutBack(turned);
    }
  };
  const NAMED = 5;
  const stockNote =
    putBack && putBack.length > 0
      ? putBack.length === 1 && putBack[0]!.stock !== null
        ? t('nowOnShelfOne', { name: putBack[0]!.name, stock: putBack[0]!.stock })
        : t('nowOnShelf', {
            count: putBack.length,
            names: [...putBack.slice(0, NAMED).map((r) => r.name), ...(putBack.length > NAMED ? [t('alreadyThereMore', { count: putBack.length - NAMED })] : [])].join(', '),
          })
      : null;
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
      // The line about rows that turned up on the shelf belongs to the file that was open. `sent` stays: the same file picked again
      // after a lost answer is the same request.
      setPutBack(null);
      // A match the business kept for these very columns comes first; it is only a convenience, so a failure guesses.
      const kept = await api.findImportColumnMap(sheet.headers).then((r) => r, () => null);
      // Retail QA 2026-12-29 — a match kept by an older matcher is offered the words the importer has learnt since ("Bought
      // for"), once; one kept by this matcher is used as it is. A field that is not offered here (the Supplier column of a
      // person who cannot open the supplier list, Colour where sizes are off) is taken out there, before "as last time" is decided.
      const who = { without, matcher: kept?.matcher };
      const { map: matched, remembered: asKept } = matchHeaders(sheet.headers, kept?.map ?? null, who);
      setMap(matched);
      setHidden(hiddenColumns(sheet.headers, kept?.map ?? null, who));
      setRemembered(asKept);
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
    // One who is not sent what things cost gets no "Bought for" column in it.
    const csv = sampleFor({ counted, sizesOn, seesCost });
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
            {/* Retail QA 2026-12-29 — the fields that are read HERE, from the one list: Expiry date and Batch for a shop, HSN for a
                kitchen, and no "bought for" for one who is not sent cost. */}
            <p className="confirm-body">{t(counted ? 'pickRows' : 'pickRowsUncounted', { also: fieldsRead(without).map((f) => t(`fields.${f}`).replace(/\s*\(₹\)/, '')).join(', ') })}</p>
            {sizesOn && <p className="confirm-body">{t('pickSizes')}</p>}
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
            without={without}
            remember={remember}
            onRemember={setRemember}
            remembered={remembered}
            onBack={() => setStep('pick')}
            onNext={() => {
              // Kept for the business's next file; a failure here costs nothing but the convenience.
              setRememberFailed(false);
              if (remember) void api.saveImportColumnMap(headers, toRemembered(headers, map, hidden), MATCHER_VERSION).catch(() => setRememberFailed(true));
              const built = buildDrafts(rows, map, shelfNow, sizes);
              live.current = { ...live.current, drafts: built };
              setDrafts(built);
              const id = bodyPrint(JSON.stringify([branchId, headers, rows]));
              setFileId(id);
              openFileSend(sent.current, deviceStorage(), branchId, id, who);
              setStep('review');
              // The shelf may have changed since the page was opened: read it, and match the rows again.
              void recheck().catch(() => undefined);
            }}
          />
        )}

        {step === 'review' && rememberFailed && <p className="import-unused">{t('rememberFailed')}</p>}
        {step === 'review' && (
          <ImportProductReview
            drafts={drafts}
            setDrafts={setDrafts}
            shelf={shelfNow}
            sizes={sizes}
            onRecheck={recheck}
            categories={categories.map((c) => c.name)}
            branchId={branchId}
            addStock={addStock}
            setAddStock={(on) => {
              setPutBack(null);
              setAddStock(on);
            }}
            sent={sent.current}
            fileId={fileId}
            onSentChange={() => keepFileSend(deviceStorage(), branchId, sent.current, who)}
            sizesUnread={sizesUnread}
            stockNote={stockNote}
            sizesOn={sizesOn}
            without={without}
            onBack={() => {
              reading.current += 1;
              setStep('map');
            }}
            onImported={(r) => {
              // What the Done screen says is about the shelf as the review had it: a late answer does not change it.
              reading.current += 1;
              setResult(r);
              setStep('done');
              onImported(r);
            }}
          />
        )}

        {step === 'done' && result && map && <ImportProductDone result={result} drafts={drafts} addStock={addStock} headers={headers} rows={rows} map={map} without={without} hidden={hidden} branchId={branchId} sizes={sizes} onClose={onClose} />}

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
