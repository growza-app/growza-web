'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { useBranch } from '../../components/BranchProvider';
import { Pagination } from '../../components/Pagination';
import { SearchClear } from '../../components/SearchClear';
import { useSession } from '../../components/SessionProvider';
import { api, formatMoney } from '../../lib/api';
import type { ToPayPage } from '../../lib/api-types';
import { billDay } from '../deliveries/ShopDeliveries';

/** The API's page size (`PAYABLE_PAGE_SIZE`). */
const PAGE_SIZE = 20;

/**
 * Jira GRW-780 (epic GRW-773) — What I owe: every supplier this branch still has to pay, most owed first, searched on the server
 * and a page at a time (one query, NFR-01). The total owed and its overdue part on top; a supplier's overdue part in red (the
 * only red on the screen, UX-04). A row opens the supplier's page, where Pay is.
 */
export function ToPay() {
  const t = useTranslations('buying.pay');
  const locale = useLocale();
  const session = useSession();
  const branchContext = useBranch();
  // The owner's "All branches" reads every branch's suppliers; anyone held to a branch reads theirs.
  const branch = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ToPayPage | null>(null);
  const [failed, setFailed] = useState(false);
  const money = (minor: number) => formatMoney(minor, 'INR', locale);

  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [q]);

  // Retail QA, 25 Dec 2026 — only the latest request's answer is shown. The screen asks for every branch before the branch
  // choice has loaded, then for the branch; an earlier answer that came back last put both branches under "Sector 17".
  const latest = useRef(0);
  const load = useCallback(async () => {
    const asked = ++latest.current;
    setFailed(false);
    setList(null);
    try {
      const res = await api.toPay(branch ?? '', { q: query, page });
      if (asked === latest.current) setList(res);
    } catch {
      if (asked === latest.current) setFailed(true);
    }
  }, [branch, query, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const searching = query !== '';
  return (
    <div className="ks-body sup-page pay-page">
      <AppLink className="ks-quiet-link inv-back" href="/stock">
        ← {t('back')}
      </AppLink>

      {failed ? (
        <div role="alert" className="ks-state ks-state-error">
          <p>{t('loadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : list === null ? (
        <div className="pay-head pay-skel" aria-busy="true" aria-label={t('loading')} />
      ) : (
        <section className="pay-head" aria-live="polite">
          {list.owedMinor > 0 ? (
            <>
              <p className="pay-headline">{t('owedTotal', { amount: money(list.owedMinor) })}</p>
              {list.overdueMinor > 0 ? <p className="pay-overdue">{t('overdueTotal', { amount: money(list.overdueMinor) })}</p> : null}
            </>
          ) : (
            <p className="pay-headline">{searching ? t('noMatch', { q: query }) : t('empty')}</p>
          )}
        </section>
      )}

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

      {list === null && !failed ? (
        <ul className="ks-list" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" />
          ))}
        </ul>
      ) : list && list.suppliers.length === 0 ? (
        searching ? null : (
          <div className="ks-state ks-empty">
            <span>{t('emptyHint')}</span>
          </div>
        )
      ) : list ? (
        <>
          <ul className="ks-list">
            {list.suppliers.map((s) => {
              const meta = [
                t('openBills', { n: s.openBills }),
                s.nextDueOn ? t('nextDue', { date: billDay(s.nextDueOn, locale) }) : null,
                s.archived ? t('archived') : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={s.supplierId}>
                  <AppLink className="ks-row ks-row-btn dlv-row-link pay-row" href={`/stock/suppliers/${s.supplierId}`} aria-label={t('open', { name: s.name })}>
                    <span className="ks-name">
                      {s.name}
                      <span className="ks-meta">{meta}</span>
                      {s.overdueMinor > 0 ? <span className="pay-overdue pay-row-overdue">{t('overdue', { amount: money(s.overdueMinor) })}</span> : null}
                    </span>
                    <strong className="dlv-amount pay-amount">{money(s.owedMinor)}</strong>
                  </AppLink>
                </li>
              );
            })}
          </ul>
          <Pagination page={page} total={list.total} pageSize={PAGE_SIZE} noun={t('noun')} onChange={setPage} />
        </>
      ) : null}
    </div>
  );
}
