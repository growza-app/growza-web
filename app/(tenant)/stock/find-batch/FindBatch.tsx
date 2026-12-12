'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { useBranch } from '../../components/BranchProvider';
import { Pagination } from '../../components/Pagination';
import { SearchClear } from '../../components/SearchClear';
import { useSession, useWritable } from '../../components/SessionProvider';
import { api, ApiError } from '../../lib/api';
import type { TraceBatch, TraceResult } from '../../lib/api-types';
import { formatDate } from '../../lib/format';
import { isStockRepeat, keepKeyAfter, newRequestKey } from '../../lib/request-key';
import { batchDate } from '../../products/expiry-words';
import { noteKey, ThrowAwayDialog, ThrowAwayNote, type ThrowAwayBatch, type ThrowAwayOutcome } from '../../products/ThrowAwayDialog';
import { billDay } from '../deliveries/ShopDeliveries';
import { billOf, csvName, customerOf, groupByProduct, mayDiscardHeld, MAX_LETTERS, mayExport, mayHold, onShelfOf, saleNotes, telHref, traceInput } from './find-batch-words';

/** The API's page of bill rows (`TRACE_PAGE_SIZE`). */
const PAGE_SIZE = 20;

/**
 * Jira GRW-788 (epic GRW-774) — Find a batch: type the number from the pack; see each batch with that number (per product and
 * branch: on the shelf, its date, the delivery it came on) and every bill that took it, with the customer's phone where the role
 * may see clients (FR-01 · FR-02). Searched on the server, a page of bills at a time.
 *
 * The owner or a manager may Hold a batch: the till then refuses it as it refuses expired stock, until Release (FR-04). The owner
 * may download the bills as a file (FR-03, audited on the server). One red only: none. Held is amber.
 */
export function FindBatch() {
  const t = useTranslations('buying.findBatch');
  const locale = useLocale();
  const session = useSession();
  const writable = useWritable();
  const branchContext = useBranch();
  // The owner's "All branches" reads every branch; anyone held to a branch reads theirs (the API holds them there too).
  const branch = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const zone = session?.timezone ?? 'Asia/Kolkata';
  const canHold = writable && mayHold(session?.role, session?.areas?.pages);
  const canExport = mayExport(session?.role);

  const [text, setText] = useState('');
  const [typed, setTyped] = useState(() => traceInput(''));
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TraceResult | null>(null);
  const [failed, setFailed] = useState(false);
  /** QA round 3 (#4) — the API's own sentence for 30 pages a minute (429): said as it is, not as "couldn't load". */
  const [slowDown, setSlowDown] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: true } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const holdKey = useRef<{ id: string; hold: boolean; key: string } | null>(null);
  /** Fix pass (review-api-expiry #4) — a held batch being thrown away (a recall), and what the last one did. */
  const [throwing, setThrowing] = useState<ThrowAwayBatch | null>(null);
  const [thrown, setThrown] = useState<ThrowAwayOutcome | null>(null);

  // The server is asked once the typing stops, from the first page.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setTyped(traceInput(text));
      setPage(1);
      setNote(null);
    }, 300);
    return () => window.clearTimeout(id);
  }, [text]);

  const q = typed.kind === 'search' ? typed.q : null;
  useEffect(() => {
    setData(null);
    setFailed(false);
    setSlowDown(null);
    if (q === null) return;
    const ctrl = new AbortController();
    api
      .traceBatches(q, { page, location: branch ?? undefined }, ctrl.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        if (err instanceof ApiError && err.status === 429) setSlowDown(err.message);
        setFailed(true);
      });
    return () => ctrl.abort();
  }, [q, page, branch, tick]);

  const retry = useCallback(() => setTick((n) => n + 1), []);

  const toggleHold = async (b: TraceBatch) => {
    if (busy) return;
    const hold = b.heldAt === null;
    // One key per tap, kept for a retry of the same tap (a dropped answer); a new tap is a new key.
    if (!holdKey.current || holdKey.current.id !== b.id || holdKey.current.hold !== hold) holdKey.current = { id: b.id, hold, key: newRequestKey() };
    setBusy(b.id);
    setNote(null);
    try {
      const done = hold ? await api.holdBatch(b.id, holdKey.current.key) : await api.releaseBatch(b.id, holdKey.current.key);
      holdKey.current = null;
      setData((prev) => (prev ? { ...prev, batches: prev.batches.map((x) => (x.id === b.id ? { ...x, heldAt: done.heldAt } : x)) } : prev));
      setNote({ text: hold ? t('heldDone', { batch: b.batchNo }) : t('releasedDone', { batch: b.batchNo }) });
    } catch (err) {
      // Fix pass — a dropped answer keeps the key, so the retry of this tap is answered once; a refusal starts the next tap afresh.
      if (!keepKeyAfter(err)) holdKey.current = null;
      if (!isStockRepeat(err)) setNote({ text: err instanceof ApiError && err.status < 500 ? err.message : t('holdFailed'), bad: true });
      // Whatever went wrong, the server may have held it (or someone else did): read the batches again rather than guess.
      retry();
    } finally {
      setBusy(null);
    }
  };

  const download = async () => {
    if (!q || downloading) return;
    setDownloading(true);
    setNote(null);
    try {
      const csv = await api.traceBatchesCsv(q, branch ?? undefined);
      const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = csvName(q);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNote({ text: err instanceof ApiError && err.status < 500 ? err.message : t('downloadFailed'), bad: true });
    } finally {
      setDownloading(false);
    }
  };

  const groups = data ? groupByProduct(data.batches) : [];
  const loading = q !== null && data === null && !failed;

  return (
    <div className="ks-body fb-page">
      <AppLink className="ks-quiet-link inv-back" href="/stock">
        ← {t('back')}
      </AppLink>

      <label className="search-wrap fb-search">
        <span className="sr-only">{t('search')}</span>
        <input
          type="search"
          className="search-input search-input-bare"
          placeholder={t('placeholder')}
          aria-describedby="fb-hint"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={MAX_LETTERS}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <SearchClear value={text} onClear={() => setText('')} />
      </label>

      <div id="fb-hint" aria-live="polite">
        {typed.kind === 'empty' ? (
          <div className="ks-state ks-empty">
            <span>{t('empty')}</span>
          </div>
        ) : typed.kind === 'short' ? (
          <p className="fb-hint">{t('tooShort')}</p>
        ) : null}
      </div>

      {note ? (
        <p className={note.bad ? 'fb-note fb-note-bad' : 'fb-note'} role={note.bad ? 'alert' : 'status'}>
          {note.text}
        </p>
      ) : null}

      {thrown ? <ThrowAwayNote key={noteKey(thrown)} outcome={thrown} isOwner={mayExport(session?.role)} onChanged={retry} /> : null}
      {throwing ? (
        <ThrowAwayDialog
          batch={throwing}
          onClose={() => setThrowing(null)}
          onDone={(outcome) => {
            setThrowing(null);
            setThrown(outcome);
            retry();
          }}
        />
      ) : null}

      {failed ? (
        <div role="alert" className="ks-state ks-state-error exp-failed">
          <p>{slowDown ?? t('loadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={retry}>
            {t('retry')}
          </button>
        </div>
      ) : loading ? (
        <div className="exp-skeleton" aria-busy="true" aria-label={t('loading')}>
          <span />
          <span />
          <span />
        </div>
      ) : data && q ? (
        data.batches.length === 0 && data.total === 0 ? (
          <div className="ks-state ks-empty" role="status">
            <span>{t('noMatch', { q })}</span>
          </div>
        ) : (
          <>
            <p className="fb-summary">{t('summary', { shelf: onShelfOf(data.batches), out: data.outWithCustomers })}</p>
            {data.moreBatches ? <p className="fb-hint">{t('moreBatches', { q })}</p> : null}

            {groups.map((g) => (
              <section key={g.key} className="fb-group" aria-label={g.size ? `${g.name} · ${g.size}` : g.name}>
                <h2 className="fb-product">
                  {g.name}
                  {g.size ? <span className="fb-size"> · {g.size}</span> : null}
                </h2>
                <ul className="fb-batches">
                  {g.batches.map((b) => (
                    <li key={b.id} className={b.heldAt ? 'fb-batch fb-batch-held' : 'fb-batch'}>
                      <div className="fb-batch-main">
                        <p className="fb-batch-head">
                          <strong className="fb-batch-no">{b.batchNo}</strong>
                          {b.heldAt ? <span className="fb-pill">{t('held')}</span> : null}
                          {b.productGone ? <span className="fb-pill fb-pill-quiet">{t('productGone')}</span> : null}
                        </p>
                        <p className="ks-meta">
                          {[b.branch, t('onShelf', { n: b.onShelf }), b.expiresOn ? t('expires', { date: batchDate(b.expiresOn, locale) }) : t('noDate')].join(' · ')}
                        </p>
                        {b.sources.length > 0 ? (
                          b.sources.map((s) => (
                            <p key={s.deliveryId} className="ks-meta fb-source">
                              <AppLink href={`/stock/deliveries/${s.deliveryId}`} className="fb-source-link">
                                {s.billNo
                                  ? t('sourceBill', { supplier: s.supplier ?? t('noSupplier'), bill: s.billNo, date: billDay(s.boughtOn, locale), n: s.qty })
                                  : t('source', { supplier: s.supplier ?? t('noSupplier'), date: billDay(s.boughtOn, locale), n: s.qty })}
                              </AppLink>
                            </p>
                          ))
                        ) : (
                          <p className="ks-meta fb-source">{t('noSource')}</p>
                        )}
                        {b.heldAt ? <p className="fb-held-note">{t('heldNote')}</p> : null}
                      </div>
                      <div className="fb-batch-actions">
                        {canHold && mayDiscardHeld(b) ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-danger fb-hold"
                            disabled={busy !== null}
                            aria-label={t('throwAwayName', { batch: b.batchNo, name: g.name })}
                            onClick={() => {
                              setThrown(null);
                              setThrowing({ id: b.id, name: g.name, size: g.size, qty: b.onShelf, expiresOn: b.expiresOn!, heldBatchNo: b.batchNo });
                            }}
                          >
                            {t('throwAway')}
                          </button>
                        ) : null}
                      {canHold && !(b.productGone && b.heldAt === null) ? (
                        <button
                          type="button"
                          className={b.heldAt ? 'btn btn-ghost fb-hold' : 'btn fb-hold'}
                          disabled={busy !== null}
                          aria-label={b.heldAt ? t('releaseName', { batch: b.batchNo, name: g.name }) : t('holdName', { batch: b.batchNo, name: g.name })}
                          onClick={() => void toggleHold(b)}
                        >
                          {busy === b.id ? t('saving') : b.heldAt ? t('release') : t('hold')}
                        </button>
                      ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            <section className="fb-sold" aria-labelledby="fb-sold-title">
              <div className="fb-sold-head">
                <h2 id="fb-sold-title" className="fb-product">
                  {t('soldTitle')}
                </h2>
                {canExport && data.total > 0 ? (
                  <button type="button" className="btn btn-ghost fb-download" disabled={downloading} onClick={() => void download()}>
                    {downloading ? t('downloading') : t('download')}
                  </button>
                ) : null}
              </div>
              {data.sold.length === 0 ? (
                <p className="ks-meta">{t('soldEmpty')}</p>
              ) : (
                <div className="fb-table-wrap">
                  <table className="fb-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('colBill')}</th>
                        <th scope="col">{t('colCustomer')}</th>
                        <th scope="col" className="fb-num">
                          {t('colQty')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sold.map((s) => {
                        const bill = billOf(s);
                        const who = customerOf(s);
                        const tel = who.kind === 'named' ? telHref(who.phone) : null;
                        const notes = saleNotes(s);
                        return (
                          <tr key={s.id}>
                            <td>
                              <strong className="fb-bill">{bill ? (bill.kind === 'bill' ? bill.text : t('token', { n: bill.n })) : '—'}</strong>
                              <span className="fb-cell-meta">{formatDate(s.soldAt, zone, locale)}</span>
                              <span className="fb-cell-meta">
                                {s.name} · {s.batchNo}
                              </span>
                              {notes.length > 0 ? <span className="fb-cell-flag">{notes.map((k) => t(k)).join(' · ')}</span> : null}
                            </td>
                            <td>
                              {who.kind === 'removed' ? (
                                <span className="fb-cell-meta">{t('removed')}</span>
                              ) : who.kind === 'walkIn' ? (
                                <span className="fb-cell-meta">{t('walkIn')}</span>
                              ) : (
                                <>
                                  <span className="fb-name">{who.name}</span>
                                  {tel ? (
                                    <a className="fb-call" href={tel} aria-label={t('call', { name: who.name })}>
                                      {who.phone}
                                    </a>
                                  ) : null}
                                </>
                              )}
                            </td>
                            <td className="fb-num">
                              <strong>{s.qty}</strong>
                              {s.back > 0 ? <span className="fb-cell-meta">{t('cameBack', { n: s.back })}</span> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <Pagination page={page} total={data.total} pageSize={PAGE_SIZE} noun={t('noun')} onChange={setPage} />
            </section>
          </>
        )
      ) : null}
    </div>
  );
}
