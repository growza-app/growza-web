'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../lib/api';
import type { PayoutApp, PayoutCheckPage, PayoutGroup, PayoutOrdersPage } from '../lib/api-types';
import { formatMoney, intlLocale } from '../lib/format';
import { IconClose, IconDownload, IconUpload } from '../components/icons';
import { useDialog } from '../../shared/a11y/useDialog';
import { useAreas, useSession } from '../components/SessionProvider';
import { useBranch } from '../components/BranchProvider';
import { Pagination } from '../components/Pagination';
import { ChooseBranchHere } from '../components/ChooseBranchHere';
import { anyFileCovers, cancelledPercent, moneyParts, shortByMinor, type MoneyPartKey } from './delivery-payout-sums';

/**
 * Jira GRW-794 — Reports › Delivery apps: did Swiggy and Zomato pay for every order, at the commission agreed?
 *
 * The owner checks the app's weekly payout file; this tab answers from it and the till, and changes nothing at the till (BR-01). One
 * big number (what the apps are short by), three small figures, where the food money went, why orders were cancelled, and the orders
 * that need a look. The period is a checked file's week: picked from the strip, never typed.
 *
 * Laid out at 344px first. Plain CSS (99-delivery-payout.css), tokens only, the two app colours only in the money bar's legend dots.
 */

type AppChoice = PayoutApp | 'all';
type CancelBucket = PayoutCheckPage['reasons'][number]['reason'];
type OrdersTab = 'needs_a_look' | 'all';

export function DeliveryPayoutReport() {
  const t = useTranslations('deliveryPayout');
  const locale = useLocale();
  const session = useSession();
  const areas = useAreas();
  const apps = (areas.deliveryApps ?? []).filter((a): a is PayoutApp => a === 'swiggy' || a === 'zomato');
  const branchContext = useBranch();
  const branches = session?.branches ?? [];
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : (branches[0]?.id ?? '');
  const ready = branchContext.ready || branches.length <= 1;
  /*
   * Review 2026-12-17 — only someone the API lets upload is offered "Check a file": the owner, a manager, or a role that MANAGES Reports.
   * One that may only view Reports reads the checks and is never handed a button that ends in "Only the owner or a manager can do this".
   */
  const grid = session?.areas?.pages;
  const mayCheck = session?.role === 'owner' || (grid ? grid.reports === 'manage' : session?.role === 'manager');
  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const n = (v: number) => v.toLocaleString(intlLocale(locale));

  const [app, setApp] = useState<AppChoice>('all');
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null);
  const [page, setPage] = useState<PayoutCheckPage | 'failed' | null>(null);
  const [uploading, setUploading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setPage(null);
    try {
      const res = await api.payoutCheck({ ...(period ?? {}), location: branch || null, app });
      if (mine === seq.current) setPage(res);
    } catch {
      if (mine === seq.current) setPage('failed');
    }
  }, [ready, period, branch, app]);
  useEffect(() => {
    void load();
  }, [load]);

  const afterUpload = (from: string, to: string) => {
    setUploading(false);
    setPeriod({ from, to });
    // The same period again still reads afresh: the file just checked is what the page must show.
    void load();
  };

  const onlyBranch = branches.length <= 1 || !!branch;
  const weeks = page && page !== 'failed' ? weekChoices(page, app) : [];

  return (
    <div className="dp">
      <div className="dp-bar">
        {apps.length > 1 ? (
          <div className="page-tabs dp-apps" role="group" aria-label={t('appLabel')}>
            {(['all', ...apps] as AppChoice[]).map((a) => (
              <button key={a} type="button" className={`page-tab${a === app ? ' active' : ''}`} aria-pressed={a === app} onClick={() => setApp(a)}>
                {t(`app.${a}`)}
              </button>
            ))}
          </div>
        ) : null}
        {/* UI 2026-12-17 — the checked weeks share the bar's row with the button, never a row of their own. One line each; the app is named only under "Both". */}
        {weeks.length > 0 ? (
          <div className="dp-weeks" role="group" aria-label={t('weeksLabel')}>
            {weeks.map((w) => {
              const on = page && page !== 'failed' && page.from === w.from && page.to === w.to;
              return (
                <button key={`${w.from}|${w.to}`} type="button" className={`dp-week${on ? ' is-on' : ''}`} aria-pressed={!!on} onClick={() => setPeriod(w)}>
                  <span className="dp-week-days">{dayRange(w.from, w.to, locale)}</span>
                  {app === 'all' ? <span className="dp-week-apps">{w.apps.map((a) => t(`app.${a}`)).join(' · ')}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        {mayCheck ? (
          <button type="button" className="btn btn-primary dp-check" onClick={() => setUploading(true)} disabled={!onlyBranch} aria-describedby={onlyBranch ? undefined : 'dp-pick-branch'}>
            <IconUpload />
            <span>{t('check')}</span>
          </button>
        ) : null}
      </div>
      {/* QA 2026-12-12 — no branch chosen: the branches as buttons in place, never "at the top". */}
      {onlyBranch || !mayCheck ? null : (
        <div id="dp-pick-branch">
          <ChooseBranchHere text={t('pickBranch')} />
        </div>
      )}


      {page === 'failed' ? (
        <div className="ord-state" role="alert">
          <p>{t('error')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : page === null ? (
        <div className="cr-card cr-skeleton" aria-busy="true" />
      ) : page.files.length === 0 ? (
        <FirstVisit onCheck={mayCheck ? () => setUploading(true) : undefined} disabled={!onlyBranch} />
      ) : !anyFileCovers(page.files, app, page.from, page.to) ? (
        <NotChecked app={app} days={dayRange(page.from, page.to, locale)} onCheck={mayCheck ? () => setUploading(true) : undefined} disabled={!onlyBranch} />
      ) : (
        <Answer page={page} money={money} n={n} branch={branch || null} app={app} />
      )}

      {uploading && branch && mayCheck ? (
        <UploadSheet apps={apps} first={app === 'all' ? undefined : app} branch={branch} onClose={() => setUploading(false)} onDone={afterUpload} />
      ) : null}
    </div>
  );
}

/** The weeks the strip offers: every checked file's days, newest first, with the apps checked for them. With one app chosen, only
 *  that app's files (QA 2026-12-15 #3): a Swiggy week offered on the Zomato filter leads to a page with nothing checked. */
function weekChoices(page: PayoutCheckPage, app: AppChoice): Array<{ from: string; to: string; apps: PayoutApp[] }> {
  const by = new Map<string, { from: string; to: string; apps: PayoutApp[] }>();
  for (const f of page.files) {
    if (app !== 'all' && f.app !== app) continue;
    const k = `${f.from}|${f.to}`;
    const w = by.get(k) ?? { from: f.from, to: f.to, apps: [] };
    if (!w.apps.includes(f.app)) w.apps.push(f.app);
    by.set(k, w);
  }
  return [...by.values()].sort((a, b) => (a.to < b.to ? 1 : -1)).slice(0, 8);
}

function dayRange(from: string, to: string, locale: string): string {
  const f = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const a = f.format(new Date(`${from}T00:00:00Z`));
  return from === to ? a : `${a} – ${f.format(new Date(`${to}T00:00:00Z`))}`;
}

/* ───────────────────────────── First visit ───────────────────────────── */

function FirstVisit({ onCheck, disabled }: { onCheck?: () => void; disabled: boolean }) {
  const t = useTranslations('deliveryPayout');
  return (
    <section className="cr-card dp-first" aria-labelledby="dp-first-h">
      <h2 id="dp-first-h" className="dp-first-title">
        {t('first.title')}
      </h2>
      <p className="dp-first-why">{t('first.why')}</p>
      <ol className="dp-steps">
        <li>{t('first.step1')}</li>
        <li>{t('first.step2')}</li>
        <li>{t('first.step3')}</li>
      </ol>
      {onCheck ? (
        <button type="button" className="btn btn-primary" onClick={onCheck} disabled={disabled}>
          <IconUpload />
          <span>{t('check')}</span>
        </button>
      ) : null}
    </section>
  );
}

/* ───────────────────────────── Not checked ───────────────────────────── */

/** QA 2026-12-15 #2 — files exist, but none of the chosen app covers these days: say so, never "All paid". */
function NotChecked({ app, days, onCheck, disabled }: { app: AppChoice; days: string; onCheck?: () => void; disabled: boolean }) {
  const t = useTranslations('deliveryPayout');
  return (
    <section className="cr-card dp-first" aria-labelledby="dp-unchecked-h">
      <h2 id="dp-unchecked-h" className="dp-first-title">
        {app === 'all' ? t('unchecked.titleAny', { days }) : t('unchecked.title', { app: t(`app.${app}`), days })}
      </h2>
      <p className="dp-first-why">{t('unchecked.why')}</p>
      {onCheck ? (
        <button type="button" className="btn btn-primary" onClick={onCheck} disabled={disabled}>
          <IconUpload />
          <span>{t('check')}</span>
        </button>
      ) : null}
    </section>
  );
}

/* ───────────────────────────── The answer ───────────────────────────── */

const PART_ORDER: readonly MoneyPartKey[] = ['bank', 'commission', 'gst', 'ads', 'tds', 'other'];

function Answer({ page, money, n, branch, app }: { page: PayoutCheckPage; money: (m: number) => string; n: (v: number) => string; branch: string | null; app: AppChoice }) {
  const t = useTranslations('deliveryPayout');
  const short = shortByMinor(page.apps);
  const orders = page.apps.reduce((a, x) => a + x.orders, 0);
  const cancelled = page.apps.reduce((a, x) => a + x.cancelled, 0);
  const needs = page.apps.reduce((a, x) => a + x.chargedMore.orders + x.notInFile.orders + x.notAtTill + x.checkNumber + x.soldButCancelled, 0);
  const bank = page.apps.reduce((a, x) => a + x.money.bankMinor, 0);
  const unrated = page.apps.reduce((a, x) => a + x.unrated, 0);
  const pct = cancelledPercent(cancelled, orders);
  const prevPct = cancelledPercent(page.previous.cancelled, page.previous.orders);
  const parts = moneyParts(page.apps);
  const food = parts.reduce((a, p) => a + p.minor, 0);

  return (
    <>
      <section className="cr-card rr-card" aria-labelledby="dp-answer-h">
        <div className="rr-lead">
          <h2 className="cr-label" id="dp-answer-h">
            {short > 0 ? t('answer.short') : t('answer.right')}
          </h2>
          <p className={`cr-hero${short > 0 ? ' dp-short' : ' dp-right'}`}>{short > 0 ? money(short) : t('answer.allPaid')}</p>
          <p className="rr-delta">{t('answer.bank', { amount: money(bank) })}</p>
        </div>
        <dl className="dp-smalls">
          <div>
            <dt>{t('answer.orders')}</dt>
            <dd>{n(orders)}</dd>
          </div>
          <div>
            <dt>{t('answer.cancelled')}</dt>
            <dd>
              {pct === null ? '—' : `${pct}%`}
              {pct !== null && prevPct !== null && pct !== prevPct ? (
                <span className={`dp-was${pct > prevPct ? ' is-worse' : ' is-better'}`}>{t('answer.was', { pct: prevPct })}</span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>{t('answer.needs')}</dt>
            <dd>{n(needs)}</dd>
          </div>
        </dl>
        {unrated > 0 ? <p className="dp-hint">{t('answer.unrated', { n: unrated })}</p> : null}
      </section>

      {/* UI 2026-12-17 — where the money went and why orders were cancelled sit side by side on a laptop: the second is short. */}
      <div className="dp-pair">
      {food > 0 ? (
        <section className="cr-card rr-card dp-money" aria-labelledby="dp-money-h">
          <h2 className="cr-label" id="dp-money-h">
            {t('money.title', { amount: money(food) })}
          </h2>
          <div className="dp-moneybar" role="img" aria-label={parts.map((p) => `${t(`money.${p.key}`)} ${money(p.minor)}`).join(', ')}>
            {PART_ORDER.map((k) => {
              const p = parts.find((x) => x.key === k)!;
              return p.minor > 0 ? <span key={k} className={`dp-part dp-part-${k}`} style={{ flexGrow: p.minor }} /> : null;
            })}
          </div>
          <ul className="dp-legend">
            {PART_ORDER.map((k) => {
              const p = parts.find((x) => x.key === k)!;
              return (
                <li key={k}>
                  <span className={`dp-dot dp-part-${k}`} aria-hidden="true" />
                  <span className="dp-legend-name">{t(`money.${k}`)}</span>
                  <span className="dp-legend-value">{money(p.minor)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {page.reasons.length > 0 ? (
        <section className="cr-card rr-card dp-why" aria-labelledby="dp-why-h">
          <h2 className="cr-label" id="dp-why-h">
            {t('why.title', { n: cancelled })}
          </h2>
          <ul className="dp-reasons">
            {page.reasons.slice(0, 5).map((r) => (
              <li key={r.reason}>
                <span>{t(`why.${r.reason}`)}</span>
                <span className="dp-reason-n">{n(r.orders)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      </div>

      <Orders page={page} money={money} branch={branch} app={app} />
    </>
  );
}

/* ───────────────────────────── The orders ───────────────────────────── */

function Orders({ page, money, branch, app }: { page: PayoutCheckPage; money: (m: number) => string; branch: string | null; app: AppChoice }) {
  const t = useTranslations('deliveryPayout');
  const locale = useLocale();
  const [tab, setTab] = useState<OrdersTab>('needs_a_look');
  const [num, setNum] = useState(1);
  const [list, setList] = useState<PayoutOrdersPage | 'failed' | null>(null);
  const [saving, setSaving] = useState(false);
  const q = { from: page.from, to: page.to, location: branch, app, group: tab };

  useEffect(() => setNum(1), [tab, page.from, page.to, branch, app]);
  useEffect(() => {
    let gone = false;
    setList(null);
    api
      .payoutOrders({ ...q, page: num })
      .then((r) => !gone && setList(r))
      .catch(() => !gone && setList('failed'));
    return () => {
      gone = true;
    };
    // `q` is rebuilt each render from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.from, page.to, branch, app, tab, num]);

  const download = async () => {
    setSaving(true);
    try {
      const csv = await api.payoutOrdersCsv(q);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `delivery-payout-${page.from}-to-${page.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setSaving(false);
    }
  };

  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <section className="cr-card rr-card" aria-labelledby="dp-orders-h">
      <div className="dp-orders-head">
        <h2 className="cr-label" id="dp-orders-h">
          {t('orders.title')}
        </h2>
        <button type="button" className="btn dp-download" onClick={() => void download()} disabled={saving || list === null || list === 'failed' || list.total === 0}>
          <IconDownload />
          <span>{t('orders.download')}</span>
        </button>
      </div>
      <div className="page-tabs dp-orders-tabs" role="group" aria-label={t('orders.title')}>
        {(['needs_a_look', 'all'] as OrdersTab[]).map((k) => (
          <button key={k} type="button" className={`page-tab${k === tab ? ' active' : ''}`} aria-pressed={k === tab} onClick={() => setTab(k)}>
            {t(`orders.${k}`)}
          </button>
        ))}
      </div>
      {list === 'failed' ? (
        <p className="dp-hint" role="alert">
          {t('error')}
        </p>
      ) : list === null ? (
        <div className="cr-skeleton dp-list-skeleton" aria-busy="true" />
      ) : list.total === 0 ? (
        <p className="dp-empty">{tab === 'needs_a_look' ? t('orders.noneToLook') : t('orders.none')}</p>
      ) : (
        <>
          <ul className="dp-list">
            {list.orders.map((o) => (
              <li key={`${o.kind}|${o.app}|${o.orderRef}|${o.saleId ?? ''}`} className="dp-row">
                <span className="dp-row-main">
                  <span className="dp-row-ref">{o.orderRef || t('orders.noNumber')}</span>
                  <span className="dp-row-meta">
                    {t(`app.${o.app}`)} · {day.format(new Date(`${o.day}T00:00:00Z`))} · {money(o.billMinor)}
                  </span>
                </span>
                <span className="dp-row-end">
                  <span className={`dp-chip dp-chip-${o.group}`}>{t(`group.${o.group}`)}</span>
                  {o.shortMinor > 0 ? <span className="dp-row-short">{t('orders.shortBy', { amount: money(o.shortMinor) })}</span> : null}
                  {o.group === 'charged_more' && o.chargedBp !== null && o.agreedBp !== null ? (
                    <span className="dp-row-why">{t('orders.rate', { charged: o.chargedBp / 100, agreed: o.agreedBp / 100 })}</span>
                  ) : null}
                  {o.group === 'check_number' ? <span className="dp-row-why">{o.orderRef ? t('orders.usedTwice') : t('orders.typeNumber')}</span> : null}
                  {o.group === 'sold_but_cancelled' ? <span className="dp-row-why">{t('orders.soldButCancelled')}</span> : null}
                  {o.group === 'cancelled' && (o.cancelWords || o.cancelReason) ? <span className="dp-row-why">{o.cancelWords ?? t(`why.${(o.cancelReason ?? 'other') as CancelBucket}`)}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {list.total > list.pageSize ? <Pagination page={num} total={list.total} pageSize={list.pageSize} noun={t('orders.noun')} onChange={setNum} /> : null}
        </>
      )}
    </section>
  );
}

/* ───────────────────────────── Upload ───────────────────────────── */

function UploadSheet({ apps, first, branch, onClose, onDone }: { apps: PayoutApp[]; first?: PayoutApp; branch: string; onClose: () => void; onDone: (from: string, to: string) => void }) {
  const t = useTranslations('deliveryPayout');
  const panel = useRef<HTMLDivElement>(null);
  useDialog(panel, { onClose, initialFocus: 'container' });
  const [app, setApp] = useState<PayoutApp>(first && apps.includes(first) ? first : (apps[0] ?? 'swiggy'));
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!file) return setError(t('upload.chooseFile'));
    setBusy(true);
    setError(null);
    try {
      const res = await api.uploadPayoutFile(app, branch, file);
      onDone(res.periodFrom, res.periodTo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('error'));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={busy ? undefined : onClose} />
      <div className="sheet td-sheet dp-sheet" role="dialog" aria-modal="true" aria-labelledby="dp-up-h" ref={panel} tabIndex={-1}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <h2 className="sheet-title" id="dp-up-h">
            {t('upload.title')}
          </h2>
          <button type="button" className="td-sheet-close" onClick={onClose} aria-label={t('upload.close')} disabled={busy}>
            <IconClose />
          </button>
        </div>
        <div className="dp-sheet-body">
          {apps.length > 1 ? (
            <fieldset className="dp-field">
              <legend>{t('upload.which')}</legend>
              <div className="page-tabs">
                {apps.map((a) => (
                  <button key={a} type="button" className={`page-tab${a === app ? ' active' : ''}`} aria-pressed={a === app} onClick={() => setApp(a)}>
                    {t(`app.${a}`)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <p className="dp-hint">{t('upload.where', { app: t(`app.${app}`) })}</p>
          <label className="dp-file">
            <input
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
            />
            <span className="dp-file-name">{file ? file.name : t('upload.pick')}</span>
          </label>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="button" className="btn btn-primary dp-send" onClick={() => void send()} disabled={busy || !file} aria-busy={busy}>
            {busy ? t('upload.reading') : t('upload.send')}
          </button>
        </div>
      </div>
    </>
  );
}
