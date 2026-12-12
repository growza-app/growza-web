'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import AppLink from '../../shared/AppLink';
import { api, formatMoney } from '../lib/api';
import { formatDate } from '../lib/format';
import type { CostHistory } from '../lib/api-types';
import { costHeadline, costMove } from './cost-line';

/**
 * Jira GRW-777 (epic GRW-773) — the product sheet's cost line: "Cost ₹430 — average of what you paid", with the last three
 * deliveries and what each did to the cost ("₹400 → ₹430"). Deliveries move the cost by themselves; a cost typed in the box
 * above is "Cost you typed", and the next delivery averages from it.
 *
 * Drawn only where the person may open Stock › Deliveries and is sent what things cost (the sheet decides). `stamp` changes when
 * the sheet saves a new cost, so the line reads again. States: a skeleton while it loads; "Couldn't load past deliveries" with
 * Try again (the cost box above still shows the cost); "Cost you typed" with no deliveries yet.
 */
export function CostFromDeliveries({ productId, stamp }: { productId: string; stamp: string }) {
  const t = useTranslations('buying.cost');
  const locale = useLocale();
  const [history, setHistory] = useState<CostHistory | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');

  const load = useCallback(() => {
    let live = true;
    setState('loading');
    api
      .costHistory(productId)
      .then((r) => {
        if (!live) return;
        setHistory(r.history);
        setState('ready');
      })
      .catch(() => {
        if (live) setState('failed');
      });
    return () => {
      live = false;
    };
  }, [productId]);

  useEffect(() => load(), [load, stamp]);

  if (state === 'loading') return <div className="prd-cost-avg prd-cost-skel" aria-busy="true" aria-label={t('loading')} />;
  if (state === 'failed')
    return (
      <div className="prd-cost-avg" role="alert">
        <p className="prd-cost-head">{t('loadFailed')}</p>
        <button type="button" className="btn btn-ghost prd-cost-retry" onClick={() => load()}>
          {t('retry')}
        </button>
      </div>
    );
  // A viewer the API sends no cost to: nothing to draw.
  if (!history) return null;

  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const headline = costHeadline(history);
  return (
    <section className="prd-cost-avg" aria-label={t('title')}>
      <p className="prd-cost-head">
        {headline === 'average' ? t('average', { cost: money(history.costMinor!) }) : headline === 'sized' ? t('sized') : t('typed')}
      </p>
      {headline === 'typed' ? <p className="prd-cost-hint">{t('typedHint')}</p> : null}
      {history.lines.length > 0 ? (
        <ul className="prd-cost-lines" aria-label={t('lastDeliveries')}>
          {history.lines.map((l, i) => {
            const move = costMove(l, money);
            return (
              <li key={`${l.deliveryId}-${i}`} className="prd-cost-line">
                <AppLink href={`/stock/deliveries/${l.deliveryId}`} className="prd-cost-who">
                  {[formatDate(`${l.boughtOn}T00:00:00Z`, 'UTC', locale), l.supplierName ?? t('market'), l.sizeLabel].filter(Boolean).join(' · ')}
                </AppLink>
                <span className="prd-cost-sum">
                  <span>{typeof l.priceMinor === 'number' ? t('bought', { qty: l.qty, price: money(l.priceMinor) }) : t('pieces', { qty: l.qty })}</span>
                  {move ? <strong>{move}</strong> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* QA (loophole): a cost that moves today moves Profit for past days too — the documented "today's cost" rule, said here. */}
      <p className="prd-cost-hint">{t('todayRule')}</p>
    </section>
  );
}
