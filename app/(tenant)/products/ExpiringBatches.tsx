'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import type { ExpiringList, ExpiryFilter } from '../lib/api-types';
import { Pagination } from '../components/Pagination';
import { ageTone, batchAge, batchDate, parseWarnDays } from './expiry-words';

/**
 * Jira GRW-786 (epic GRW-774) — the Stock list's Expired · This week · Soon: the branch's dated BATCHES, by date, one page at a
 * time from the server (FR-03, NFR-02). The days are the server's ("Expires in 12 days", counted from the branch's own today, never
 * the phone's clock). Red only for expired; amber inside the window (UX-04). What the units cost only when the server sent it (BR-03).
 *
 * The owner may change the business's window here ("Warns 30 days before expiry · Change", D5); a product's own window is on its sheet.
 */
export function ExpiringBatches({
  branchId,
  when,
  search,
  isOwner,
  writable,
  onOpen,
}: {
  branchId: string;
  when: ExpiryFilter;
  search: string;
  isOwner: boolean;
  writable: boolean;
  /** Absent for a business that may not change its shelf: the row then opens nothing, as the shelf's own rows do. */
  onOpen?: (productId: string) => void;
}) {
  const t = useTranslations('products.expiring');
  const te = useTranslations('products.expiry');
  const tf = useTranslations('products.filters');
  const tp = useTranslations('products');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(search.trim());
  const [data, setData] = useState<ExpiringList | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [windowError, setWindowError] = useState<string | null>(null);

  // The search is the shelf's own box; the server is asked once the typing stops, from the first page.
  useEffect(() => {
    const next = search.trim();
    const timer = window.setTimeout(() => {
      setQ(next);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [when, branchId]);

  useEffect(() => {
    const ctrl = new AbortController();
    setFailed(false);
    setData(null);
    api
      .expiringBatches(branchId, when, { q: q.length >= 2 ? q : undefined, page }, ctrl.signal)
      .then(setData)
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [branchId, when, q, page, tick]);

  const saveWindow = async () => {
    const days = parseWarnDays(editing ?? '');
    if (days === null || days === 'bad') {
      setWindowError(t('windowBad'));
      return;
    }
    setSaving(true);
    setWindowError(null);
    try {
      await api.setExpiryWarnDays(days);
      setEditing(null);
      setTick((n) => n + 1);
    } catch (err) {
      setWindowError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      setSaving(false);
    }
  };

  const ageWords = (daysLeft: number) => {
    const age = batchAge(daysLeft);
    return age.kind === 'today' ? te('expiresToday') : age.kind === 'left' ? te('expiresIn', { n: age.n }) : te('expiredAgo', { n: age.n });
  };

  const windowRow = data ? (
    editing === null ? (
      <p className="exs-window">
        <span>{t('windowLine', { n: data.warnDays })}</span>
        {isOwner && writable ? (
          <button type="button" className="exs-window-change" onClick={() => setEditing(String(data.warnDays))}>
            {t('windowChange')}
          </button>
        ) : null}
      </p>
    ) : (
      <form
        className="exs-window-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saveWindow();
        }}
      >
        <label className="exp-field">
          <span>{t('windowLabel')}</span>
          <input
            className="prd-input"
            inputMode="numeric"
            value={editing}
            aria-invalid={windowError ? true : undefined}
            aria-describedby={windowError ? 'exs-window-error' : undefined}
            onChange={(e) => setEditing(e.target.value)}
          />
        </label>
        <div className="exp-actions">
          <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => (setEditing(null), setWindowError(null))}>
            {t('windowCancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {t('windowSave')}
          </button>
        </div>
        {windowError ? (
          <p className="sheet-foot-error" id="exs-window-error" role="alert">
            {windowError}
          </p>
        ) : null}
      </form>
    )
  ) : null;

  if (failed) {
    return (
      <div className="exs exp-failed" role="alert">
        <p>{t('loadFailed')}</p>
        <button type="button" className="btn btn-ghost" onClick={() => setTick((n) => n + 1)}>
          {t('tryAgain')}
        </button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="exs exp-skeleton" aria-busy="true" aria-label={t('loading')}>
        <span />
        <span />
        <span />
      </div>
    );
  }

  return (
    <div className="exs">
      {windowRow}
      {data.batches.length === 0 ? (
        <div className="empty">{q.length >= 2 ? tp('noMatch', { q }) : tf(`none.${when}`)}</div>
      ) : (
        <ul className="exs-list">
          {data.batches.map((b) => {
            const tone = ageTone(b.daysLeft, b.warnDays);
            return (
              <li key={b.id}>
                <button type="button" className="exs-row" disabled={!onOpen} onClick={() => onOpen?.(b.productId)}>
                  <span className="exs-main">
                    <span className="exs-name">
                      {b.name}
                      {b.size ? <span className="exs-size"> · {b.size}</span> : null}
                    </span>
                    <span className="exs-meta">
                      {batchDate(b.expiresOn, locale)}
                      {b.batchNo ? ` · ${t('batch', { no: b.batchNo })}` : ''}
                      {b.warnDays !== data.warnDays ? ` · ${t('ownWindow', { n: b.warnDays })}` : ''}
                    </span>
                  </span>
                  <span className="exs-side">
                    <span className={`exp-age${tone ? ` is-${tone}` : ''}`}>{ageWords(b.daysLeft)}</span>
                    <span className="exs-qty">
                      {te('qty', { n: b.qty })}
                      {typeof b.costMinor === 'number' ? ` · ${t('atCost', { amount: formatMoney(b.costMinor) })}` : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={data.page} total={data.total} pageSize={data.pageSize} noun={t('noun')} onChange={setPage} />
    </div>
  );
}
