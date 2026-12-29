'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { ThrownAwayReport } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import { ReportPeriod } from '../../reports/ReportPeriod';
import { type ChangedEnd, clampReportRange, todayInZone } from '../../lib/report-dates';
import { useSession } from '../../components/SessionProvider';
import { wholeRupees } from './stock-report-view';

type ReportDates = { fromISO: string; toISO: string };

/**
 * Jira GRW-787 (FR-04) — the shop Stock report's "Thrown away": what left the shelf as a loss in the chosen days, units and value at
 * cost, split by why — Expired (thrown away from an expired batch), Damaged (typed on the product sheet), Came back damaged (a return
 * written off). The server's own sums; a unit with no cost is counted and said, never valued at zero. A viewer who is not sent the cost
 * sees the units only. Its own period (the reports' one control), the week by default, so the shelf's worth above never moves with it.
 * The report holds the days (`dates`): its file is of the same ones.
 *
 * Blind QA, 29 Dec 2026 — under it, the pieces that left with a deleted product. Never in the amount above: that product may only have
 * been typed by mistake, and the words say so.
 */
export function ThrownAwayCard({ branch, ready, dates, onDates }: { branch: string; ready: boolean; dates: ReportDates; onDates: (next: ReportDates) => void }) {
  const t = useTranslations('products.stockReport');
  const locale = useLocale();
  const session = useSession();
  const todayISO = todayInZone(session?.timezone);
  const [data, setData] = useState<ThrownAwayReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setFailed(null);
    setData(null);
    try {
      const res = await api.thrownAway({ from: dates.fromISO, to: dates.toISO, location: branch || undefined });
      if (mine === seq.current) setData(res);
    } catch (e) {
      if (mine === seq.current) setFailed(e instanceof ApiError && e.status < 500 ? e.message : 'generic');
    }
  }, [ready, dates.fromISO, dates.toISO, branch]);
  useEffect(() => {
    void load();
  }, [load]);

  const changeDates = (fromISO: string, toISO: string, changed: ChangedEnd) => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!iso.test(fromISO) || !iso.test(toISO)) return;
    onDates(clampReportRange(fromISO, toISO, todayISO, changed));
  };
  const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);
  // Owner, 2026-12-27 — whole rupees, as every amount on this tab.
  const money = (minor: number) => wholeRupees(minor, locale);
  const priced = data !== null && typeof data.valueMinor === 'number';
  const deleted = data?.deleted && data.deleted.units > 0 ? data.deleted : null;

  return (
    <section className="srp-kpi-card tha-card" aria-labelledby="tha-card-title" aria-busy={data === null && failed === null}>
      <div className="tha-card-head">
        <h2 id="tha-card-title" className="srp-worth-label tha-card-title">
          {t('thrownTitle')}
        </h2>
        <ReportPeriod from={dates.fromISO} to={dates.toISO} today={todayISO} onChange={changeDates} />
      </div>
      {failed ? (
        <div className="tha-card-state" role="alert">
          <p>{failed === 'generic' ? t('thrownFailed') : failed}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : data === null ? (
        <div className="tha-card-skeleton" aria-label={t('loading')}>
          <span />
          <span />
        </div>
      ) : data.units === 0 ? (
        <p className="srp-hint" role="status">
          {t('thrownNone')}
        </p>
      ) : (
        <>
          <p className="srp-worth">{priced && data.valueMinor! > 0 ? money(data.valueMinor!) : t('thrownUnits', { count: data.units, units: count(data.units) })}</p>
          {priced && data.valueMinor! > 0 ? <p className="srp-hint">{t('thrownUnits', { count: data.units, units: count(data.units) })}</p> : null}
          <ul className="tha-reasons">
            {data.reasons.map((r) => (
              <li key={r.reason} className="tha-reason">
                <span className="tha-reason-name">{t(`thrownReason.${r.reason}`)}</span>
                <span className="tha-reason-units">{t('thrownUnits', { count: r.units, units: count(r.units) })}</span>
                {typeof r.valueMinor === 'number' ? <span className="tha-reason-value">{money(r.valueMinor)}</span> : null}
              </li>
            ))}
          </ul>
          {priced && (data.unpricedUnits ?? 0) > 0 ? <p className="srp-warn">{t('thrownUnpriced', { count: data.unpricedUnits! })}</p> : null}
        </>
      )}
      {deleted ? (
        <div className="tha-deleted">
          <div className="tha-reason">
            <span className="tha-reason-name">{t('deletedTitle')}</span>
            <span className="tha-reason-units">{t('deletedUnits', { count: deleted.units, units: count(deleted.units) })}</span>
            {(deleted.valueMinor ?? 0) > 0 ? <span className="tha-reason-value">{money(deleted.valueMinor!)}</span> : null}
          </div>
          <p className="srp-hint">{t('deletedHint')}</p>
          {(deleted.unpricedUnits ?? 0) > 0 ? <p className="srp-warn">{t('deletedUnpriced', { count: deleted.unpricedUnits! })}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
