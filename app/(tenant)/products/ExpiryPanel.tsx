'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { isStockRepeat, newRequestKey } from '../lib/request-key';
import type { BatchGroup, Product, ProductBatches } from '../lib/api-types';
import { useSession, useWritable } from '../components/SessionProvider';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ageTone, batchAge, batchDate, checkSplit, daysBetween, parseWarnDays, rowsFrom, type SplitRow } from './expiry-words';
import { mayChangeShelf, mayThrowAway, mayTurnExpiryOff } from './throw-away-words';
import { afterThrowAway } from './delete-says-shelf';
import { noteKey, ThrowAwayDialog, ThrowAwayNote, type ThrowAwayBatch, type ThrowAwayOutcome } from './ThrowAwayDialog';

/**
 * Jira GRW-782 (epic GRW-774) — "Has an expiry date" (the switch, on the product sheet's Details tab) and the stock by date (Stock tab).
 *
 * The switch (FR-01): on, the stock on the shelf becomes one "Date not known" batch (per size); off, refused while a batch has a
 * date unless the owner says "Forget the dates" (one confirm). Under it, the batches by date, "Date not known" last (FR-05), per
 * size for a product with sizes, and "Split by date" (FR-04): rows of date, batch number and how many, that must add up to the
 * shelf. The server checks it all again; a sale that lands while the rows are open is told back ("The shelf now has 11 — check
 * again"). Every refusal is said above Save, in plain words (UI States · Error).
 *
 * The switch and the split are drawn for whoever may change this screen (the API also asks for the owner or a manager); anyone else
 * sees the dates. A product with the switch off draws the switch and nothing else (Empty).
 *
 * Jira GRW-787 — an expired batch has its own "Throw away" here (the owner or a manager): all of it or part, one confirm, then what it
 * did under the batches with the owner's Undo the same day.
 */
let rowSeq = 0;
const newRowKey = () => `r${++rowSeq}`;
const groupKey = (g: Pick<BatchGroup, 'variantId'>) => g.variantId ?? 'product';

/**
 * Owner, 27 Dec 2026 — the switch is a fact about the product, so it sits on the Details tab (`part="switch"`); the stock by date
 * is what is on the shelf, so it stays on the Stock tab (`part="dates"`, nothing while the switch is off). No `part`: both, as before.
 */
export type ExpiryPart = 'switch' | 'dates';

export function ExpiryPanel({ product, onChanged, part }: { product: Product; onChanged: (p: Product) => void; part?: ExpiryPart }) {
  const t = useTranslations('products.expiry');
  const tc = useTranslations('common');
  const locale = useLocale();
  const session = useSession();
  // Jira GRW-782 fix pass — the switch, the split and the window are the owner's, a manager's, or a Stock-at-Change role's (the API's rule).
  const writable = useWritable() && mayChangeShelf(session?.role, session?.areas?.pages);
  const on = product.hasExpiry === true;
  const showSwitch = part !== 'dates';
  const showDates = part !== 'switch';
  const mayThrow = writable && mayThrowAway(session?.role, session?.areas?.pages);
  // QA hunt #1 — a role that may switch dates on may not switch them off: shown the state instead of the switch.
  const mayFlip = writable && (!on || mayTurnExpiryOff(session?.role, session?.areas?.pages));
  const isOwner = !session?.role || session.role === 'owner';
  const [throwing, setThrowing] = useState<ThrowAwayBatch | null>(null);
  const [thrown, setThrown] = useState<ThrowAwayOutcome | null>(null);

  const [data, setData] = useState<ProductBatches | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  /** How many dated batches switching off would forget, while the confirm is open. */
  const [forgetAsk, setForgetAsk] = useState<number | null>(null);
  /** The size (or the product) whose split is open, and its rows. */
  const [editing, setEditing] = useState<string | null>(null);
  const [rows, setRows] = useState<SplitRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [badRow, setBadRow] = useState<string | null>(null);
  /** NFR-09 — one request id per opened split, kept across its retries. */
  const requestKey = useRef<string | null>(null);
  /** Jira GRW-786 (D5) — this product's own "Warn me before expiry", as typed; blank = the business's. */
  const [warnText, setWarnText] = useState(product.expiryWarnDays == null ? '' : String(product.expiryWarnDays));
  const [warnSaving, setWarnSaving] = useState(false);
  const [warnNote, setWarnNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => {
    setLoadFailed(false);
    return api
      .productBatches(product.id)
      .then((res) => {
        setData(res.batches);
        return res.batches;
      })
      .catch(() => {
        setLoadFailed(true);
        return null;
      });
  };
  /** After a throw-away (or its undo): the batches again, and the sheet's count from them, so the tiles above agree. */
  const reloadAfterThrow = async () => {
    const next = await load();
    // Re-review, 29 Dec 2026 — `stockAllSizes` (what a delete would remove) moves too, also when only a size that is off sale
    // lost pieces and `stock` did not: both are worked out from the answer's sizes (delete-says-shelf.ts).
    const moved = next ? afterThrowAway(product, next) : null;
    if (moved) onChanged(moved);
  };
  // The last throw-away's note is this product's alone.
  useEffect(() => {
    setThrown(null);
    setThrowing(null);
  }, [product.id]);
  // Read again whenever the count moves (a delivery or a sale on the tiles above changes the batches too).
  useEffect(() => {
    if (!on || !showDates) {
      setData(null);
      return;
    }
    void load();
  }, [product.id, product.stock, on, showDates]);

  const switchTo = async (next: boolean, forgetDates = false) => {
    if (switching) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      const updated = await api.switchExpiry(product.id, next, forgetDates);
      setForgetAsk(null);
      setEditing(null);
      onChanged(updated);
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { error?: string; dated?: number; held?: number } | undefined) : undefined;
      if (body?.error === 'has_dates') setForgetAsk(body.dated ?? 1);
      // QA hunt #1 — a batch on hold keeps the dates on: release it on Find a batch first.
      else if (body?.error === 'held') {
        setForgetAsk(null);
        setSwitchError(t('heldNoOff', { n: body.held ?? 1 }));
      }
      else setSwitchError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      setSwitching(false);
    }
  };

  const openSplit = (g: BatchGroup) => {
    setEditing(groupKey(g));
    setRows(rowsFrom(g.batches, newRowKey));
    setSplitError(null);
    setBadRow(null);
    requestKey.current = null;
  };

  const saveSplit = async (g: BatchGroup) => {
    if (saving) return;
    const check = checkSplit(rows, g.stock, data?.today);
    if (!check.ok) {
      setBadRow(check.reason === 'sum' ? null : check.key);
      setSplitError(
        check.reason === 'sum'
          ? t('addsUp', { sum: check.sum, onShelf: g.stock })
          : check.reason === 'date'
            ? t('badDate')
            : check.reason === 'tooFar'
              ? t('tooFar')
              : check.reason === 'batchNo'
                ? t('longBatch')
                : t('badQty'),
      );
      return;
    }
    setSaving(true);
    setSplitError(null);
    setBadRow(null);
    requestKey.current ??= newRequestKey();
    try {
      const res = await api.splitBatches(product.id, {
        variantId: g.variantId,
        seenStock: g.stock,
        batches: check.lines,
        idempotencyKey: requestKey.current,
      });
      requestKey.current = null;
      setData(res.batches);
      setEditing(null);
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { error?: string; onShelf?: number; sum?: number } | undefined) : undefined;
      if (body?.error === 'stock_moved') {
        // A sale landed while the rows were open: the new count, read again, and the next Save is a new request.
        setSplitError(t('stockMoved', { n: body.onShelf ?? 0 }));
        requestKey.current = null;
        void load();
      } else if (body?.error === 'not_add_up') {
        setSplitError(t('addsUp', { sum: body.sum ?? 0, onShelf: body.onShelf ?? g.stock }));
      } else {
        setSplitError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
        if (isStockRepeat(err)) {
          requestKey.current = null;
          void load();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  /** Jira GRW-786 — save this product's window (blank = the business's). The server says "Choose 1 to 365 days" again if it must. */
  const saveWarn = async () => {
    if (warnSaving) return;
    const days = parseWarnDays(warnText);
    if (days === 'bad') {
      setWarnNote({ ok: false, text: t('warnBad') });
      return;
    }
    setWarnSaving(true);
    setWarnNote(null);
    try {
      const updated = await api.updateProduct(product.id, { expiryWarnDays: days });
      setWarnText(updated.expiryWarnDays == null ? '' : String(updated.expiryWarnDays));
      setWarnNote({ ok: true, text: t('warnSaved') });
      onChanged(updated);
      void load();
    } catch (err) {
      setWarnNote({ ok: false, text: err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed') });
    } finally {
      setWarnSaving(false);
    }
  };
  /** Jira GRW-786 (FR-04) — "Expires in 12 days" / "Expired 2 days ago", counted from the SERVER's today for the branch. */
  const ageWords = (expiresOn: string, today: string) => {
    const age = batchAge(daysBetween(today, expiresOn));
    return age.kind === 'today' ? t('expiresToday') : age.kind === 'left' ? t('expiresIn', { n: age.n }) : t('expiredAgo', { n: age.n });
  };
  const warnDays = data?.warnDays ?? 30;

  const setRow = (key: string, patch: Partial<SplitRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const sized = (data?.groups.length ?? 0) > 0 && data!.groups[0]!.variantId !== null;

  if (!showSwitch && !on) return null;
  return (
    <section
      className={`exp-panel${part ? ` exp-panel-${part}` : ''}`}
      aria-labelledby={showSwitch ? 'exp-title' : 'exp-dates-title'}
    >
      {!showSwitch ? (
        <h3 id="exp-dates-title" className="prd-ledger-h exp-dates-h">
          {t('byDate')}
        </h3>
      ) : mayFlip ? (
        /* Retail QA, 25 Dec 2026 — the whole row is the switch's label: the 36×21 track alone was the only place a tap worked. */
        <label className="exp-switch-row is-tap">
          <span className="exp-switch-copy">
            <span id="exp-title" className="exp-title">
              {t('title')}
            </span>
            <span id="exp-hint" className="field-hint">
              {on ? t('hintOn') : t('hintOff')}
            </span>
          </span>
          <span className="switch">
            <input
              type="checkbox"
              aria-labelledby="exp-title"
              aria-describedby="exp-hint"
              checked={on}
              disabled={switching}
              onChange={() => void switchTo(!on)}
            />
            <span className="switch-track">
              <span className="switch-thumb" />
            </span>
          </span>
        </label>
      ) : (
        <div className="exp-switch-row">
          <div className="exp-switch-copy">
            <span id="exp-title" className="exp-title">
              {t('title')}
            </span>
            <span id="exp-hint" className="field-hint">
              {on ? t('hintOn') : t('hintOff')}
            </span>
          </div>
          <span className="exp-state">{on ? t('stateOn') : t('stateOff')}</span>
        </div>
      )}
      {showSwitch && writable && !mayFlip ? <p className="field-hint">{t('offOwnerOnly')}</p> : null}
      {showSwitch && switchError ? (
        <p className="sheet-foot sheet-foot-error" role="alert">
          {switchError}
        </p>
      ) : null}

      {on && showDates ? (
        loadFailed ? (
          <div className="sheet-foot sheet-foot-error exp-failed" role="alert">
            <span>{t('loadFailed')}</span>
            <button type="button" className="btn btn-ghost" onClick={() => void load()}>
              {t('tryAgain')}
            </button>
          </div>
        ) : !data ? (
          <div className="exp-skeleton" aria-busy="true" aria-label={tc('loading')}>
            <span />
            <span />
          </div>
        ) : (
          <div className="exp-groups">
            {data.groups.map((g) => {
              const key = groupKey(g);
              const open = editing === key;
              return (
                <div className="exp-group" key={key}>
                  {sized ? <h4 className="exp-size">{t('size', { size: g.label ?? '' })}</h4> : null}
                  {g.batches.length === 0 ? (
                    <p className="field-hint exp-empty">{t('noStock')}</p>
                  ) : (
                    <ul className="exp-batches">
                      {g.batches.map((b) => {
                        const tone = b.expiresOn && data.today ? ageTone(daysBetween(data.today, b.expiresOn), warnDays) : null;
                        return (
                          <li className="exp-batch" key={b.id}>
                            <span className="exp-batch-date">
                              <span className={b.expiresOn ? '' : 'exp-unknown'}>{b.expiresOn ? batchDate(b.expiresOn, locale) : t('noDate')}</span>
                              {b.batchNo ? <span className="field-hint">{t('batch', { no: b.batchNo })}</span> : null}
                              {/* Jira GRW-786 — the batch's age in plain words; red only once the date has passed (UX-04). */}
                              {b.expiresOn && data.today ? (
                                <span className={`exp-age${tone ? ` is-${tone}` : ''}`}>{ageWords(b.expiresOn, data.today)}</span>
                              ) : !b.expiresOn ? (
                                <span className="field-hint exp-age">{t('noDateNote')}</span>
                              ) : null}
                            </span>
                            <span className="exp-batch-qty">{t('qty', { n: b.qty })}</span>
                            {mayThrow && tone === 'expired' && b.expiresOn && b.qty > 0 ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-danger tha-one exp-throw"
                                onClick={() =>
                                  setThrowing({ id: b.id, name: product.name, size: sized ? g.label : null, qty: b.qty, expiresOn: b.expiresOn! })
                                }
                              >
                                {t('throwAway')}
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {writable && g.stock > 0 && !open ? (
                    <button type="button" className="btn btn-ghost exp-split" onClick={() => openSplit(g)}>
                      {t('split')}
                    </button>
                  ) : null}

                  {open ? (
                    <div className="exp-editor">
                      <p className="field-hint">{t('splitIntro', { n: g.stock })}</p>
                      <ul className="exp-rows">
                        {rows.map((r, i) => (
                          <li className={`exp-row ${badRow === r.key ? 'is-bad' : ''}`} key={r.key}>
                            <label className="exp-field exp-field-date">
                              <span className="field-hint">{t('expiresOn')}</span>
                              <input
                                type="date"
                                className="prd-input"
                                min="2000-01-01"
                                max="2100-12-31"
                                value={r.expiresOn}
                                aria-invalid={badRow === r.key || undefined}
                                onChange={(e) => setRow(r.key, { expiresOn: e.target.value })}
                              />
                            </label>
                            <label className="exp-field exp-field-batch">
                              <span className="field-hint">{t('batchNo')}</span>
                              <input
                                type="text"
                                className="prd-input"
                                maxLength={40}
                                autoComplete="off"
                                value={r.batchNo}
                                onChange={(e) => setRow(r.key, { batchNo: e.target.value })}
                              />
                            </label>
                            <label className="exp-field exp-field-qty">
                              <span className="field-hint">{t('howMany')}</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                className="prd-input"
                                value={r.qty}
                                onChange={(e) => setRow(r.key, { qty: e.target.value.replace(/[^\d]/g, '') })}
                              />
                            </label>
                            {rows.length > 1 ? (
                              <button
                                type="button"
                                className="btn btn-ghost exp-remove"
                                aria-label={t('removeRow', { n: i + 1 })}
                                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                              >
                                {t('remove')}
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        className="btn btn-ghost exp-add"
                        disabled={rows.length >= 100}
                        onClick={() => setRows((rs) => [...rs, { key: newRowKey(), expiresOn: '', batchNo: '', qty: '' }])}
                      >
                        {t('addRow')}
                      </button>
                      <p className="field-hint exp-sum" aria-live="polite">
                        {(() => {
                          const c = checkSplit(rows, g.stock);
                          const sum = c.ok ? c.sum : c.reason === 'sum' ? c.sum : null;
                          return sum === null ? null : sum === g.stock ? t('addsUpOk', { n: sum }) : t('addsUp', { sum, onShelf: g.stock });
                        })()}
                      </p>
                      {splitError ? (
                        <p className="sheet-foot sheet-foot-error" role="alert">
                          {splitError}
                        </p>
                      ) : null}
                      <div className="exp-actions">
                        <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setEditing(null)}>
                          {tc('cancel')}
                        </button>
                        <button type="button" className="btn" disabled={saving} onClick={() => void saveSplit(g)}>
                          {saving ? t('saving') : t('save')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {/* Jira GRW-786 (D5) — this product's own warning window; blank = the business's setting. Not while a split is open: one
                Save on the panel at a time. */}
            {data.businessWarnDays !== undefined && editing === null ? (
              <div className="exp-warn">
                <label className="exp-field exp-warn-field">
                  <span className="field-hint">{t('warnLabel')}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="prd-input"
                    value={warnText}
                    disabled={!writable || warnSaving}
                    placeholder={String(data.businessWarnDays)}
                    aria-describedby="exp-warn-hint"
                    aria-invalid={warnNote?.ok === false || undefined}
                    onChange={(e) => {
                      setWarnText(e.target.value.replace(/[^\d]/g, '').slice(0, 3));
                      setWarnNote(null);
                    }}
                  />
                </label>
                {writable ? (
                  <button type="button" className="btn btn-ghost exp-warn-save" disabled={warnSaving} onClick={() => void saveWarn()}>
                    {t('warnSave')}
                  </button>
                ) : null}
                <p id="exp-warn-hint" className="field-hint exp-warn-hint">
                  {t('warnHint', { n: data.businessWarnDays })}
                </p>
                {warnNote ? (
                  <p className={warnNote.ok ? 'field-hint exp-warn-ok' : 'sheet-foot sheet-foot-error'} role={warnNote.ok ? 'status' : 'alert'}>
                    {warnNote.text}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      ) : null}

      {showDates && thrown ? <ThrowAwayNote key={noteKey(thrown)} outcome={thrown} isOwner={isOwner} onChanged={() => void reloadAfterThrow()} /> : null}
      {showDates && throwing ? (
        <ThrowAwayDialog
          batch={throwing}
          onClose={() => setThrowing(null)}
          onDone={(o) => {
            setThrowing(null);
            setThrown(o);
            void reloadAfterThrow();
          }}
        />
      ) : null}

      {showSwitch && forgetAsk !== null ? (
        <ConfirmDialog
          title={t('forgetTitle')}
          body={t('forgetBody', { n: forgetAsk })}
          confirmLabel={t('forgetConfirm')}
          cancelLabel={t('forgetCancel')}
          tone="danger"
          busy={switching}
          error={switchError}
          onConfirm={() => void switchTo(false, true)}
          onCancel={() => {
            setForgetAsk(null);
            setSwitchError(null);
          }}
        />
      ) : null}
    </section>
  );
}
