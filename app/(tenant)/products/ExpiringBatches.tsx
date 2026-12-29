'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import type { ExpiringBatch, ExpiringList, ExpiryFilter } from '../lib/api-types';
import { Pagination } from '../components/Pagination';
import { useMayOpen, useSeesCost, useSession } from '../components/SessionProvider';
import AppLink from '../../shared/AppLink';
import { ageTone, batchAge, batchDate, parseWarnDays } from './expiry-words';
import { mayThrowAway, sendBackHref } from './throw-away-words';
import { noteKey, ThrowAwayDialog, ThrowAwayNote, type ThrowAwayOutcome } from './ThrowAwayDialog';

/**
 * Jira GRW-786 (epic GRW-774) — the Stock list's Expired · This week · Soon: the branch's dated BATCHES, by date, one page at a
 * time from the server (FR-03, NFR-02). The days are the server's ("Expires in 12 days", counted from the branch's own today, never
 * the phone's clock). Red only for expired; amber inside the window (UX-04). What the units cost only when the server sent it (BR-03).
 *
 * The owner may change the business's window here ("Warns 30 days before expiry · Change", D5); a product's own window is on its sheet.
 *
 * Jira GRW-787 — on Expired, the owner or a manager throws a batch away (all of it or part, one confirm), or every expired batch of the
 * branch at once ("Throw away all expired (12 items)"); a batch that came on a supplier's delivery may be sent back instead (GRW-781).
 * What it did is said under the list, with the owner's Undo the same day. The list is kept while the confirm works (Loading).
 */
export function ExpiringBatches({
  branchId,
  when,
  search,
  isOwner,
  writable,
  onOpen,
  onShelfChanged,
}: {
  branchId: string;
  when: ExpiryFilter;
  search: string;
  isOwner: boolean;
  writable: boolean;
  /** Absent for a business that may not change its shelf: the row then opens nothing, as the shelf's own rows do. */
  onOpen?: (productId: string) => void;
  /** A throw-away or its undo moved the counts of the products behind this list. */
  onShelfChanged: () => void;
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
  const session = useSession();
  const mayOpen = useMayOpen();
  // BR-01 — the owner or a manager, on a screen they may change (the API asks again).
  const mayThrow = when === 'expired' && writable && mayThrowAway(session?.role, session?.areas?.pages);
  // Fix pass (D9) — a send-back moves what is owed: only for a viewer sent the cost (the API refuses anyone else).
  const seesCost = useSeesCost();
  const maySendBack = mayThrow && seesCost && mayOpen('/stock/deliveries');
  const [asking, setAsking] = useState<ExpiringBatch | 'all' | null>(null);
  const [outcome, setOutcome] = useState<ThrowAwayOutcome | null>(null);
  const [repeatNote, setRepeatNote] = useState(false);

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
  // The last throw-away's note belongs to the list it was made on.
  useEffect(() => {
    setOutcome(null);
    setRepeatNote(false);
  }, [when, branchId]);
  // A new list (filter, branch, search, page) starts from Loading; a reload after a throw-away keeps the rows it replaces.
  useEffect(() => setData(null), [branchId, when, q, page]);

  useEffect(() => {
    const ctrl = new AbortController();
    setFailed(false);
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

  const units = data.units ?? 0;
  const allCost = data.batches.every((b) => typeof b.costMinor === 'number') && data.total <= data.batches.length
    ? data.batches.reduce((n, b) => n + (b.costMinor ?? 0), 0)
    : null;
  const done = (o: ThrowAwayOutcome | null) => {
    setAsking(null);
    setOutcome(o);
    setRepeatNote(o === null);
    setTick((n) => n + 1);
    onShelfChanged();
  };

  return (
    <div className="exs">
      {windowRow}
      {/* "All" is the branch's whole Expired list, so it is not offered while a search narrows the rows the owner sees. */}
      {mayThrow && q.length < 2 && data.batches.length > 0 && units > 0 ? (
        <div className="tha-bar">
          <button type="button" className="btn btn-ghost btn-danger tha-all" onClick={() => setAsking('all')}>
            {t('throwAll', { n: units })}
          </button>
        </div>
      ) : null}
      {outcome ? <ThrowAwayNote key={noteKey(outcome)} outcome={outcome} isOwner={isOwner} onChanged={() => {
        setTick((n) => n + 1);
        onShelfChanged();
      }} /> : null}
      {repeatNote ? (
        <p className="tha-note" role="status">
          {t('throwRepeat')}
        </p>
      ) : null}
      {data.batches.length === 0 ? (
        <div className="empty">{q.length >= 2 ? tp('noMatch', { q }) : tf(`none.${when}`)}</div>
      ) : (
        <ul className="exs-list">
          {data.batches.map((b) => {
            const tone = ageTone(b.daysLeft, b.warnDays);
            return (
              <li key={b.id} className={mayThrow ? 'tha-item' : undefined}>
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
                      {typeof b.costMinor === 'number' ? ` · ${t('atCost', { amount: formatMoney(b.costMinor, 'INR', locale) })}` : ''}
                    </span>
                  </span>
                </button>
                {mayThrow ? (
                  <div className="tha-actions">
                    {maySendBack && b.sendBack ? (
                      <AppLink className="btn btn-ghost tha-send" href={sendBackHref(b.sendBack.deliveryId, b.sendBack.lineId)}>
                        {t('sendBack')}
                      </AppLink>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-danger tha-one"
                      aria-label={t('throwOneLabel', { name: b.size ? `${b.name} · ${b.size}` : b.name })}
                      onClick={() => setAsking(b)}
                    >
                      {t('throwOne')}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={data.page} total={data.total} pageSize={data.pageSize} noun={t('noun')} onChange={setPage} />
      {asking === 'all' ? (
        <ThrowAwayDialog all={{ location: branchId, units, costMinor: allCost }} onClose={() => setAsking(null)} onDone={done} />
      ) : asking ? (
        <ThrowAwayDialog
          batch={{ id: asking.id, name: asking.name, size: asking.size, qty: asking.qty, expiresOn: asking.expiresOn, costMinor: asking.costMinor }}
          onClose={() => setAsking(null)}
          onDone={done}
        />
      ) : null}
    </div>
  );
}
