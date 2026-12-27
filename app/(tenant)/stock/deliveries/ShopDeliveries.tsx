'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { useBranch } from '../../components/BranchProvider';
import { Pagination } from '../../components/Pagination';
import { SearchClear } from '../../components/SearchClear';
import { useSeesCost, useSession, useWritable } from '../../components/SessionProvider';
import { api, formatMoney } from '../../lib/api';
import type { DeliverySummary } from '../../lib/api-types';
import { formatDate } from '../../lib/format';
import { DeliverySheet } from './DeliverySheet';

/** The API's page size (`DELIVERY_PAGE_SIZE`). */
const PAGE_SIZE = 20;

/** A bill's day ("2026-12-04") as the reader writes it — a calendar day, never moved by a timezone. */
export const billDay = (day: string, locale: string) => formatDate(`${day}T00:00:00Z`, 'UTC', locale);

/**
 * Jira GRW-776 (epic GRW-773) — Stock › Deliveries: what came in at this branch, newest first, searched on the server by
 * supplier or bill number and paged (FR-05). "Stock came in" opens the sheet; a delivery opens on its own page.
 */
export function ShopDeliveries({ startNew = false }: { startNew?: boolean }) {
  const t = useTranslations('buying.deliveries');
  const locale = useLocale();
  const router = useRouter();
  const session = useSession();
  const branchContext = useBranch();
  const branch = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  // Jira GRW-773 fix pass (D9) — Stock came in writes what was paid: not offered to a viewer who is sent no cost (the API refuses it).
  const seesCost = useSeesCost();
  const writable = useWritable() && seesCost;
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ deliveries: DeliverySummary[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(startNew && writable);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [q]);

  const load = useCallback(async () => {
    if (!branch) return;
    setFailed(false);
    setList(null);
    try {
      const res = await api.deliveries(branch, { q: query, page });
      setList({ deliveries: res.deliveries, total: res.total });
    } catch {
      setFailed(true);
    }
  }, [branch, query, page]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!branch) return <p className="srp-hint">{t('chooseBranch')}</p>;

  const add = writable ? (
    <button type="button" className="btn ks-add" onClick={() => setAdding(true)}>
      + {t('new')}
    </button>
  ) : null;
  const searching = query !== '';

  return (
    <div className="ks-body dlv-page">
      <AppLink className="ks-quiet-link inv-back" href="/stock">
        ← {t('back')}
      </AppLink>
      <div className="sup-tools">
        <label className="search-wrap sup-search">
          <input
            type="search"
            className="search-input search-input-bare"
            placeholder={t('search')}
            aria-label={t('search')}
            maxLength={40}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <SearchClear value={q} onClear={() => setQ('')} />
        </label>
        {add}
      </div>
      {note ? (
        <p className="ks-hint" role="status">
          {note}
        </p>
      ) : null}

      {failed ? (
        <div role="alert" className="ks-state ks-state-error">
          <p>{t('loadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : list === null ? (
        <ul className="ks-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" aria-hidden="true" />
          ))}
        </ul>
      ) : list.deliveries.length === 0 ? (
        <div className="ks-state ks-empty">
          <strong>{searching ? t('noMatch', { q: query }) : t('empty')}</strong>
          {searching ? null : (
            <>
              <span>{t('emptyHint')}</span>
              {add}
            </>
          )}
        </div>
      ) : (
        <>
          <ul className="ks-list">
            {list.deliveries.map((d) => {
              const who = d.supplierName ?? t('market');
              const day = billDay(d.boughtOn, locale);
              const meta = [d.billNo ? t('bill', { bill: d.billNo }) : t('noBill'), t('pieces', { n: d.units }), day].join(' · ');
              return (
                <li key={d.id}>
                  <AppLink className="ks-row ks-row-btn dlv-row-link" href={`/stock/deliveries/${d.id}`} aria-label={t('open', { supplier: who, date: day })}>
                    <span className="ks-name">
                      {who}
                      <span className="ks-meta">{meta}</span>
                    </span>
                    {typeof d.totalMinor === 'number' ? <strong className="dlv-amount">{formatMoney(d.totalMinor, 'INR', locale)}</strong> : null}
                  </AppLink>
                </li>
              );
            })}
          </ul>
          <Pagination page={page} total={list.total} pageSize={PAGE_SIZE} noun={t('noun')} onChange={setPage} />
        </>
      )}

      {adding ? (
        <DeliverySheet
          branchId={branch}
          delivery={null}
          onClose={() => setAdding(false)}
          onSaved={(saved, outcome) => {
            setAdding(false);
            if (saved) {
              // Owner, 2026-12-27 — and how many chosen sell prices did not change, said on the delivery's page.
              const q = new URLSearchParams({ ...(outcome.photoFailed ? { photo: 'failed' } : {}), ...(outcome.pricesFailed ? { prices: String(outcome.pricesFailed) } : {}) }).toString();
              return router.push(`/stock/deliveries/${saved.id}${q ? `?${q}` : ''}`);
            }
            setNote(outcome.pricesFailed ? `${t('repeat')} ${t('pricesFailed', { n: outcome.pricesFailed })}` : t('repeat'));
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
