'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { StockMovement } from '../lib/api-types';
import { intlLocale } from '../lib/format';
import { ledgerKindKey } from './throw-away-words';

/**
 * Every change of a product's count, newest first, with who and when: under the count of a product, and (QA, 29 Dec 2026) under the
 * sizes of one that has them, each line with its size. Read again whenever `stamp` changes.
 */
export function StockHistory({ productId, stamp }: { productId: string; stamp?: unknown }) {
  const t = useTranslations('products.ledger');
  const tc = useTranslations('common');
  const [rows, setRows] = useState<StockMovement[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let current = true;
    api.productMovements(productId).then(
      (all) => {
        if (!current) return;
        setLoadFailed(false);
        setRows(all);
      },
      // Said, not shown as an empty history: "Nothing has happened" is a claim a failed load cannot make.
      () => {
        if (current) setLoadFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [productId, stamp]);

  return (
    <>
      <h3 className="prd-ledger-h">{t('history')}</h3>
      {loadFailed ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {t('loadFailed')}
        </div>
      ) : rows === null ? (
        <div className="sheet-foot">{tc('loading')}</div>
      ) : rows.length === 0 ? (
        <div className="sheet-foot">{t('noHistory')}</div>
      ) : (
        <StockHistoryList rows={rows} />
      )}
    </>
  );
}

export function StockHistoryList({ rows }: { rows: readonly StockMovement[] }) {
  const t = useTranslations('products.ledger');
  const locale = useLocale();
  // Retail QA, 25 Dec 2026 — Hindi read "7:45 pm": the hour is said the Hindi way, "शाम 7:45", from the locale's own day periods.
  const when = new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(locale === 'hi' ? { dayPeriod: 'short' as const } : {}),
  });
  return (
    <ul className="prd-ledger">
      {rows.map((m) => (
        <li key={m.id} className="prd-ledger-row">
          {/* Retail QA, 25 Dec 2026 — a sale is the shelf doing its job, not a loss: red is kept for damaged and thrown away. */}
          <span className={`prd-ledger-qty ${m.qty > 0 ? 'prd-ledger-in' : m.kind === 'damaged' ? 'prd-ledger-loss' : 'prd-ledger-out'}`}>
            {m.qty > 0 ? '+' : m.qty < 0 ? '−' : ''}
            {Math.abs(m.qty)}
          </span>
          <span className="prd-ledger-what">
            {m.variantLabel ? <span className="prd-ledger-size">{m.variantLabel}</span> : null}
            <span className={`prd-ledger-kind${m.shortQty ? ' is-short' : ''}`}>{m.shortQty ? t('soldShort', { n: m.shortQty }) : t(`kind.${ledgerKindKey(m)}`)}</span>
            {m.note ? <span className="prd-ledger-note">{m.note}</span> : null}
          </span>
          <span className="prd-ledger-when">
            {/* Jira GRW-804 — a bill kept offline is dated by its sale, with when it came beside it: "Sold 11:00 am · came 1:00 pm". */}
            {m.happenedAt && Math.abs(Date.parse(m.happenedAt) - Date.parse(m.createdAt)) >= 60_000
              ? t('soldThenCame', { sold: when.format(new Date(m.happenedAt)), came: when.format(new Date(m.createdAt)) })
              : when.format(new Date(m.createdAt))}
            {m.byName ? ` · ${m.byName}` : ''}
          </span>
          <span className="prd-ledger-after">{t('afterShort', { n: m.stockAfter })}</span>
        </li>
      ))}
    </ul>
  );
}
