'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { api } from '../../lib/api';
import type { ReorderRow, StockSupplier } from '../../lib/api-types';

/**
 * Jira GRW-778 AC-02 — "Who do you buy this from?": the ticked rows whose product names no supplier (or one no longer on the
 * list) each get a supplier picked here, from that row's own branch's list, before any draft is made. The pick is for this order
 * only; the product's usual supplier is not changed.
 */
export function MakeOrdersSheet({
  rows,
  busy,
  error,
  onMake,
  onClose,
}: {
  rows: ReorderRow[];
  busy: boolean;
  error: string | null;
  onMake: (picks: Record<string, string>) => void;
  onClose: () => void;
}) {
  const t = useTranslations('products.reorder');
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, { onClose });
  const [suppliers, setSuppliers] = useState<Record<string, StockSupplier[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const branchKey = [...new Set(rows.map((r) => r.locationId ?? ''))].sort().join(',');

  useEffect(() => {
    let live = true;
    const branches = branchKey.split(',').filter(Boolean);
    Promise.all(branches.map((b) => api.suppliers(b).then((r) => [b, r.suppliers.filter((s) => !s.archived)] as const)))
      .then((pairs) => live && setSuppliers(Object.fromEntries(pairs)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [branchKey]);

  const nameOf = (r: ReorderRow) => (r.sizeLabel ? t('sizeOf', { name: r.name, size: r.sizeLabel }) : r.name);
  const ready = rows.every((r) => picks[r.id]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={sheetRef} className="modal sheet prd-sheet ks-sheet" role="dialog" aria-modal="true" aria-label={t('whoTitle')} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="sheet-head-cancel" onClick={onClose}>
            {t('whoBack')}
          </button>
          <span className="sheet-head-title">{t('whoTitle')}</span>
          <span className="prd-head-spacer" aria-hidden="true" />
        </div>
        <div className="sheet-body prd-form-body">
          <p className="ks-hint">{t('whoHint')}</p>
          {failed ? (
            <p className="srp-error" role="alert">
              {t('loadError')}
            </p>
          ) : suppliers === null ? (
            <p className="ks-hint" aria-busy="true">
              {t('loading')}
            </p>
          ) : (
            <ul className="sor-who-list">
              {rows.map((r) => {
                const list = suppliers[r.locationId ?? ''] ?? [];
                return (
                  <li key={r.id} className="sor-who-row">
                    <label className="sor-who-name" htmlFor={`sor-who-${r.id}`}>
                      {nameOf(r)}
                    </label>
                    {list.length === 0 ? (
                      <p className="ks-hint">{t('whoNone', { branch: r.branchName })}</p>
                    ) : (
                      <select id={`sor-who-${r.id}`} className="prd-input" value={picks[r.id] ?? ''} onChange={(e) => setPicks((p) => ({ ...p, [r.id]: e.target.value }))}>
                        <option value="">{t('whoPick')}</option>
                        {list.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {error ? (
            <div role="alert" className="sheet-foot sheet-foot-error">
              {error}
            </div>
          ) : null}
        </div>
        <div className="prd-sheet-footer">
          <button type="button" className="btn prd-footer-save" disabled={!ready || busy} onClick={() => onMake(picks)}>
            {busy ? t('making') : t('whoContinue')}
          </button>
        </div>
      </div>
    </div>
  );
}
