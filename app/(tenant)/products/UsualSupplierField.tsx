'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { SearchClear } from '../components/SearchClear';
import { api } from '../lib/api';
import type { StockSupplier } from '../lib/api-types';
import { formatPhone } from '../lib/format';

export type UsualSupplier = { id: string; name: string; archived: boolean };

/**
 * Jira GRW-775 FR-03 — who a product usually comes from, on its sheet: "Usually from Sharma Traders", or "(no longer used)"
 * once that supplier is archived (the product keeps naming them). Pick from THIS branch's open suppliers only, searched on
 * the server; Clear says nobody. The choice is saved with the rest of the sheet, never on its own.
 */
export function UsualSupplierField({
  branchId,
  value,
  onChange,
  disabled = false,
}: {
  branchId: string;
  value: UsualSupplier | null;
  onChange: (next: UsualSupplier | null) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('buying.usual');
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<StockSupplier[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!picking) return;
    let live = true;
    setFailed(false);
    setRows(null);
    const id = setTimeout(() => {
      api
        .searchSuppliers(branchId, { q: q.trim(), page: 1 })
        .then((res) => live && setRows(res.suppliers))
        .catch(() => live && setFailed(true));
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [picking, q, branchId, attempt]);

  return (
    <div className="prd-field sup-usual">
      <span className="prd-field-label" id="prd-usual-label">
        {t('label')}
      </span>
      <div className="sup-usual-now">
        <span>{value ? `${t('from', { name: value.name })}${value.archived ? ` ${t('noLongerUsed')}` : ''}` : t('none')}</span>
        {disabled ? null : (
          <>
            <button type="button" className="btn btn-ghost" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
              {picking ? t('done') : value ? t('change') : t('pick')}
            </button>
            {value ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onChange(null);
                  setPicking(false);
                }}
              >
                {t('clear')}
              </button>
            ) : null}
          </>
        )}
      </div>
      {picking ? (
        <div className="sup-usual" role="group" aria-labelledby="prd-usual-label">
          <label className="search-wrap sup-search">
            <input
              type="search"
              className="search-input search-input-bare"
              placeholder={t('search')}
              aria-label={t('search')}
              maxLength={60}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SearchClear value={q} onClear={() => setQ('')} />
          </label>
          {failed ? (
            <div role="alert" className="ks-state ks-state-error">
              <p>{t('loadFailed')}</p>
              <button type="button" className="btn btn-ghost" onClick={() => setAttempt((n) => n + 1)}>
                {t('retry')}
              </button>
            </div>
          ) : rows === null ? (
            <ul className="ks-list" aria-busy="true">
              <li className="ks-row ks-skel" aria-hidden="true" />
            </ul>
          ) : rows.length === 0 ? (
            <p className="ks-hint">{q.trim() ? t('noMatch') : t('empty')}</p>
          ) : (
            <ul className="sup-usual-list">
              {rows.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="ks-row ks-row-btn"
                    aria-pressed={value?.id === s.id}
                    onClick={() => {
                      onChange({ id: s.id, name: s.name, archived: false });
                      setPicking(false);
                      setQ('');
                    }}
                  >
                    <span className="ks-name">
                      {s.name}
                      {s.phone ? <span className="ks-meta">{formatPhone(s.phone)}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
