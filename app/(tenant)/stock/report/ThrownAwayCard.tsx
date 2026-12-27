'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { ThrownAwayReport } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import { ReportPeriod } from '../../reports/ReportPeriod';
import { type ChangedEnd, clampReportRange, defaultReportRange, todayInZone } from '../../lib/report-dates';
import { useSession } from '../../components/SessionProvider';
import { wholeRupees } from './stock-report-view';

/**
 * Jira GRW-787 (FR-04) — the shop Stock report's "Thrown away": what left the shelf as a loss in the chosen days, units and value at
 * cost, split by why — Expired (thrown away from an expired batch), Damaged (typed on the product sheet), Came back damaged (a return
 * written off). The server's own sums; a unit with no cost is counted and said, never valued at zero. A viewer who is not sent the cost
 * sees the units only. Its own period (the reports' one control), the week by default, so the shelf's worth above never moves with it.
 */
export function ThrownAwayCard({ branch, ready }: { branch: string; ready: boolean }) {
  const t = useTranslations('products.stockReport');
  const locale = useLocale();
  const session = useSession();
  const todayISO = useMemo(() => todayInZone(session?.timezone), [session?.timezone]);
  const [dates, setDates] = useState(() => defaultReportRange(todayISO));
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
    setDates(clampReportRange(fromISO, toISO, todayISO, changed));
  };
  const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);
  // Owner, 2026-12-27 — whole rupees, as every amount on this tab.
  const money = (minor: number) => wholeRupees(minor, locale);
  const priced = data !== null && typeof data.valueMinor === 'number';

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
    </section>
  );
}
