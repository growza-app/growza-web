'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { useBranch } from '../../components/BranchProvider';
import { Pagination } from '../../components/Pagination';
import { useSession } from '../../components/SessionProvider';
import { api } from '../../lib/api';
import type { StockSupplier, SupplierOrderState, SupplierOrderSummary } from '../../lib/api-types';
import { formatDate } from '../../lib/format';

/** The API's page size (`ORDER_PAGE_SIZE`). */
const PAGE_SIZE = 20;
const STATES: readonly SupplierOrderState[] = ['draft', 'sent', 'part', 'done', 'cancelled'];

/** The state as a small pill: Draft, Sent, Part came, Done, Cancelled. */
export function OrderState({ state }: { state: SupplierOrderState }) {
  const t = useTranslations('buying.orders');
  return (
    <span className="sor-state" data-state={state}>
      {t(`states.${state}`)}
    </span>
  );
}

/**
 * Jira GRW-778 (epic GRW-773) — Stock › Orders: a branch's orders to its suppliers, newest first, filtered on the server by state
 * and supplier and paged (FR-06). Orders are made on To buy ("Make orders"); one opens on its own page to be sent or printed.
 */
export function ShopOrders({ made = 0 }: { made?: number }) {
  const t = useTranslations('buying.orders');
  const tTo = useTranslations('products.reorder');
  const tRcv = useTranslations('buying.receive');
  const locale = useLocale();
  const session = useSession();
  const branchContext = useBranch();
  const branches = session?.branches ?? [];
  // One branch in view (the only one, or the one chosen); none = every branch, for the owner.
  const branch = branchContext.multi ? (branchContext.choice ?? '') : (branches[0]?.id ?? '');
  const ready = branchContext.ready || branches.length <= 1;
  const [state, setState] = useState<SupplierOrderState | 'open' | ''>('');
  const [supplier, setSupplier] = useState('');
  const [suppliers, setSuppliers] = useState<StockSupplier[]>([]);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ orders: SupplierOrderSummary[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setFailed(false);
    setList(null);
    try {
      const res = await api.supplierOrders(branch, { state, supplier, page });
      if (mine === seq.current) setList({ orders: res.orders, total: res.total });
    } catch {
      if (mine === seq.current) setFailed(true);
    }
  }, [ready, branch, state, supplier, page]);
  useEffect(() => {
    void load();
  }, [load]);

  // Suppliers belong to a branch: the filter is offered when one branch is in view.
  useEffect(() => {
    setSupplier('');
    setPage(1);
    if (!branch) {
      setSuppliers([]);
      return;
    }
    let live = true;
    api
      .suppliers(branch, true)
      .then((r) => live && setSuppliers(r.suppliers))
      .catch(() => live && setSuppliers([]));
    return () => {
      live = false;
    };
  }, [branch]);

  const filtered = state !== '' || supplier !== '';
  const showBranch = branchContext.multi && !branch;

  return (
    <div className="ks-body dlv-page">
      <AppLink className="ks-quiet-link inv-back" href="/stock">
        ← {t('back')}
      </AppLink>
      {made > 0 ? (
        <p className="sor-notice" role="status">
          {t('made', { n: made })}
        </p>
      ) : null}
      <div className="sor-filters">
        <select
          className="input"
          aria-label={t('filterState')}
          value={state}
          onChange={(e) => {
            setState(e.target.value as SupplierOrderState | 'open' | '');
            setPage(1);
          }}
        >
          <option value="">{t('stateAll')}</option>
          <option value="open">{t('stateOpen')}</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {t(`states.${s}`)}
            </option>
          ))}
        </select>
        {suppliers.length > 0 ? (
          <select
            className="input"
            aria-label={t('filterSupplier')}
            value={supplier}
            onChange={(e) => {
              setSupplier(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('allSuppliers')}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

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
      ) : list.orders.length === 0 ? (
        <div className="ks-state ks-empty">
          <strong>{filtered ? t('emptyFiltered') : t('empty')}</strong>
          {filtered ? null : (
            <AppLink className="btn ks-add" href="/stock/order">
              {t('toBuy')}
            </AppLink>
          )}
        </div>
      ) : (
        <>
          <ul className="ks-list">
            {list.orders.map((o) => {
              const meta = [
                t('rowMeta', { items: o.lineCount, pieces: o.units }),
                // Jira GRW-779 — "Part came — 8 still to come".
                o.state === 'part' && typeof o.stillToCome === 'number' ? tRcv('partCame', { n: o.stillToCome }) : null,
                o.sentAt ? t('sentAt', { when: formatDate(o.sentAt, session?.timezone ?? 'Asia/Kolkata', locale) }) : formatDate(o.createdAt, session?.timezone ?? 'Asia/Kolkata', locale),
                showBranch ? o.branchName : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={o.id}>
                  <AppLink className="ks-row ks-row-btn dlv-row-link" href={`/stock/orders/${o.id}`} aria-label={t('open', { n: o.number, supplier: o.supplierName })}>
                    <span className="ks-name">
                      {t('heading', { n: o.number })} · {o.supplierName}
                      <span className="ks-meta">{meta}</span>
                    </span>
                    <OrderState state={o.state} />
                  </AppLink>
                </li>
              );
            })}
          </ul>
          <Pagination page={page} total={list.total} pageSize={PAGE_SIZE} noun={t('noun')} onChange={setPage} />
        </>
      )}
      <div className="srp-links">
        <AppLink className="btn btn-ghost srp-export" href="/stock/order">
          {tTo('title')}
        </AppLink>
      </div>
    </div>
  );
}
