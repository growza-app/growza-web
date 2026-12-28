'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../lib/api';
import type { Expense, ExpensesReportPage } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import { useBranch } from '../../components/BranchProvider';
import { usePickBranch } from '../../components/usePickBranch';
import { ExpenseSheet } from '../../components/ExpenseSheet';
import { DeskLimit } from '../../components/DeskLimit';
import { useMayUse, useSession } from '../../components/SessionProvider';
import { BarList } from '../charts/BarList';
import { Bars } from '../RestaurantReports';
import { MoneyShell, useMoneyFormat, useMoneyReport } from './MoneyShell';

/** `YYYY-MM` → "November 2026", in the reader's language. */
export function monthWords(month: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month.slice(0, 7)}-01T00:00:00Z`));
}

/**
 * Every day from `from` to `to` (the API leaves out a day with nothing spent), named as the restaurant's chart names
 * them: the first and last with their month, a short window's days by date alone, else one a week.
 */
export function dayPoints(from: string, to: string, byDay: Array<{ date: string; amountMinor: number }>, locale: string) {
  const spent = new Map(byDay.map((d) => [d.date, d.amountMinor]));
  const days: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`) && days.length < 400; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  const day = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dateOnly = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', timeZone: 'UTC' });
  const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const last = days.length - 1;
  return days.map((iso, i) => ({
    key: iso,
    tick: day.format(at(iso)),
    short: i === 0 || i === last || days.length > 8 ? undefined : dateOnly.format(at(iso)),
    month: iso.slice(0, 7),
    full: weekday.format(at(iso)),
    minor: spent.get(iso) ?? 0,
    weekend: [0, 6].includes(at(iso).getUTCDay()),
  }));
}

/**
 * QA 2026-12-28 — a figure that may break after each digit group's comma ("₹1,17," / "031"), for the Spent figure at large
 * text on a phone, where the whole number is wider than its card. Unchanged wherever it fits on one line.
 */
export function breakableAmount(text: string): ReactNode[] {
  // Plain split, no look-behind regex: that is a syntax error in Safari before 16.4 and would break the whole page.
  const parts = text.split(',');
  return parts.flatMap((part, i) => {
    const piece = i < parts.length - 1 ? `${part},` : part;
    return i === 0 ? [piece] : [<wbr key={i} />, piece];
  });
}

/**
 * Code review 2026-12-28 — the figure as `breakableAmount` draws it is several text nodes, and a screen reader may read
 * "₹1,17," and "031" apart. The drawn figure is hidden from it; the whole figure is read once, from `.sr-only` text.
 */
export function BreakableFigure({ text }: { text: string }) {
  return (
    <>
      <span aria-hidden="true">{breakableAmount(text)}</span>
      <span className="sr-only">{text}</span>
    </>
  );
}

/**
 * Jira GRW-789 — Reports › Expenses: what the business spent in the chosen days, at the chosen branch.
 *
 * Owner, 2026-12-12: the amount only — no way of paying, no cash-in-hand, nothing in Profit or on Home. One tab, the same
 * in every kind of business. Totals count live expenses; a deleted one is listed under "Deleted expenses" to bring back.
 */
export function ExpensesReport({ from, to, addSlot = null }: { from?: string; to?: string; addSlot?: HTMLElement | null } = {}) {
  const t = useTranslations('expenses');
  const locale = useLocale();
  const f = useMoneyFormat();
  const branchContext = useBranch();
  const pickBranch = usePickBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const mayManage = useMayUse('expense.manage');
  const mayAdd = useMayUse('expense.add');
  /*
   * QA 2026-12-12 — anyone but the owner sees and adds expenses at their own branch only (the API's BR-01). A manager
   * may still pick another branch in the header (to sell there), and this tab then read "could not open — try again",
   * which no retry fixes. Say why instead, and offer their own branch (`homeBranchId`, from the layout's `/me`).
   */
  const session = useSession();
  const home = session?.homeBranchId ?? null;
  const elsewhere = Boolean(home && branch && branch !== home);
  const homeName = (home && session?.branches?.find((b) => b.id === home)?.name) || null;
  const read = useCallback((q: Parameters<typeof api.expensesReport>[0]) => api.expensesReport(q), []);
  const report = useMoneyReport<ExpensesReportPage>(read, from && to ? { dates: { fromISO: from, toISO: to } } : {});
  const [sheet, setSheet] = useState<{ expense?: Expense } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<Expense[] | 'loading' | 'failed' | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);

  const readDeleted = useCallback(async () => {
    setDeleted('loading');
    try {
      const r = await api.expensesReport({
        from: report.dates.fromISO,
        to: report.dates.toISO,
        location: branch || undefined,
        deleted: true,
      });
      setDeleted(r.rows.filter((x) => x.deletedAt));
    } catch {
      setDeleted('failed');
    }
  }, [report.dates.fromISO, report.dates.toISO, branch]);
  // New dates or another branch: the deleted list, if open, is read again for them.
  useEffect(() => {
    setDeleted((d) => (d === null ? null : 'loading'));
  }, [report.dates.fromISO, report.dates.toISO, branch]);
  useEffect(() => {
    if (deleted === 'loading') void readDeleted();
  }, [deleted, readDeleted]);

  const restore = async (id: string) => {
    setRestoring(id);
    try {
      await api.restoreExpense(id);
      await report.load();
      await readDeleted();
    } catch {
      setNote(t('errors.saveFailed'));
    } finally {
      setRestoring(null);
    }
  };

  const label = (x: Expense) => {
    const what = t(`categories.${x.category}`);
    if (x.category !== 'salary') return what;
    return [x.payee?.name, x.salaryMonth ? t('salaryFor', { month: monthWords(x.salaryMonth, locale) }) : what].filter(Boolean).join(' · ');
  };
  const addButton = (
    <button type="button" className="btn exp-add" onClick={() => setSheet({})}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M12 5v14M5 12h14" />
      </svg>
      {t('add')}
    </button>
  );
  // Develop QA 2026-12-16 — a nameless login is said by its role, in the page's language ("मालिक ने जोड़ा", never "Owner ने जोड़ा").
  // Develop QA 2026-12-24 — by the business's own role name first ("Counter", "Waiter"), as Settings › Roles shows it: a
  // restaurant's counter read "Added by Desk". The API leaves `roleName` out when it is only the code's word ("Manager").
  const added = (x: Expense) =>
    x.addedBy.name
      ? t('addedBy', { name: x.addedBy.name })
      : x.addedBy.roleName
        ? t('addedBy', { name: x.addedBy.roleName })
        : x.addedBy.role
          ? t('addedBy', { name: t(`addedByRole.${x.addedBy.role}`) })
          : t('addedBySomeone');

  if (elsewhere) {
    return (
      <div className="ord-state exp-empty exp-elsewhere" role="status">
        <p>{homeName ? t('ownBranchOnly', { branch: homeName }) : t('ownBranchOnlyUnnamed')}</p>
        <button type="button" className="btn btn-primary" onClick={() => pickBranch(home)}>
          {homeName ? t('showOwnBranch', { branch: homeName }) : t('showOwnBranchUnnamed')}
        </button>
      </div>
    );
  }

  return (
    <>
      <MoneyShell
        report={report}
        toolbar={!(from && to)}
        head={
          note ? (
            <p className="exp-note" role="status">
              {note}
            </p>
          ) : null
        }
      >
        {(r) => (
          <>
            {r.rows.length === 0 ? (
              <div className="ord-state exp-empty">
                <p>{t('none')}</p>
                {mayAdd ? (
                  <>
                    <p className="exp-empty-hint">{t('noneHint')}</p>
                    {addSlot ? null : addButton}
                  </>
                ) : null}
              </div>
            ) : (
              <>
                {/* Design review 2026-12-12 — what was spent and on what, beside the days it was spent on; one column on a phone. */}
                <div className="exp-top">
                  <section className="cr-card exp-card" aria-labelledby="exp-spent-h">
                    <div className="exp-card-head">
                      <div>
                        <h2 className="cr-label" id="exp-spent-h">
                          {t('total')}
                        </h2>
                        <p className="cr-hero">
                          <BreakableFigure text={f.money(r.totalMinor)} />
                        </p>
                        <p className="srp-hint">{t('count', { count: r.rows.length })}</p>
                      </div>
                      {mayAdd && !addSlot ? addButton : null}
                    </div>
                    <BarList
                      items={r.byCategory.map((c) => ({ label: t(`categories.${c.category}`), value: c.amountMinor, display: f.money(c.amountMinor) }))}
                      emptyText={t('none')}
                    />
                    {r.salaryByPayee.length > 0 ? (
                      <>
                        <h3 className="exp-sub">{t('salaryTitle')}</h3>
                        <ul className="exp-mini">
                          {r.salaryByPayee.map((p) => (
                            <li key={p.payeeName}>
                              <span>{p.payeeName}</span>
                              <span className="exp-amt">{f.money(p.amountMinor)}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                  </section>
                  <section className="cr-card exp-card" aria-labelledby="exp-days-h">
                    <h2 className="cr-label" id="exp-days-h">
                      {t('byDayTitle')}
                    </h2>
                    <Bars
                      points={dayPoints(report.dates.fromISO, report.dates.toISO, r.byDay, locale)}
                      money={(m) => f.money(m ?? 0)}
                      label={t('byDayTitle')}
                    />
                  </section>
                </div>

                <h2 className="mr-title">{t('listTitle')}</h2>
                <ul className="srp-list exp-list">
                  {r.rows.map((x) => {
                    const body = (
                      <span className="exp-line">
                        <span className="exp-what">{label(x)}</span>
                        <span className="exp-meta">
                          {f.day(x.spentOn)} · {added(x)}
                        </span>
                        <span className="exp-amt">{f.money(x.amountMinor)}</span>
                      </span>
                    );
                    return (
                      <li key={x.id} className="srp-card exp-entry">
                        {mayManage ? (
                          <button type="button" className="exp-open" onClick={() => setSheet({ expense: x })}>
                            {body}
                          </button>
                        ) : (
                          <div className="exp-open">{body}</div>
                        )}
                        {x.photoUrl ? (
                          <a className="ks-photo-link exp-photo" href={x.photoUrl} target="_blank" rel="noreferrer">
                            {t('photoView')}
                          </a>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            <div className="exp-foot">
              <DeskLimit />
              {mayManage ? (
                <div className="exp-deleted">
                  <button type="button" className="exp-link" aria-expanded={deleted !== null} onClick={() => setDeleted(deleted === null ? 'loading' : null)}>
                    {deleted === null ? t('deletedShow') : t('deletedHide')}
                  </button>
                  {deleted === 'loading' ? (
                    <ul className="srp-list" aria-busy="true">
                      <li className="srp-card srp-skeleton" />
                    </ul>
                  ) : deleted === 'failed' ? (
                    <p className="srp-warn" role="alert">
                      {t('errors.loadFailed')}
                    </p>
                  ) : deleted && deleted.length === 0 ? (
                    <p className="srp-hint">{t('deletedNone')}</p>
                  ) : deleted ? (
                    <ul className="srp-list">
                      {deleted.map((x) => (
                        <li key={x.id} className="srp-card exp-gone">
                          <div className="srp-head">
                            <h3 className="srp-name">{label(x)}</h3>
                            <p className="srp-value">{f.money(x.amountMinor)}</p>
                          </div>
                          <p className="srp-hint">
                            {f.day(x.spentOn)} · {added(x)}
                          </p>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={restoring !== null}
                            aria-busy={restoring === x.id}
                            onClick={() => void restore(x.id)}
                          >
                            {t('restore')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          </>
        )}
      </MoneyShell>

      {/* Owner, 2026-12-12 — beside the dates, in the report's own toolbar, when the report gives a place for it. */}
      {mayAdd && addSlot ? createPortal(addButton, addSlot) : null}
      {sheet ? (
        <ExpenseSheet
          expense={sheet.expense}
          locationId={branch}
          canDelete={mayManage}
          onClose={() => setSheet(null)}
          onSaved={(n) => {
            setSheet(null);
            setNote(n ?? null);
            void report.load();
            if (deleted !== null) setDeleted('loading');
          }}
        />
      ) : null}
    </>
  );
}
