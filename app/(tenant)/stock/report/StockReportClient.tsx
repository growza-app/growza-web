'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { ProductCategory, StockReportPage, StockReportStyle } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import AppLink from '../../../shared/AppLink';
import { Pagination } from '../../components/Pagination';
import { SearchClear } from '../../components/SearchClear';
import { useBranch } from '../../components/BranchProvider';
import { useSession } from '../../components/SessionProvider';
import { defaultReportRange, todayInZone } from '../../lib/report-dates';
import { ThrownAwayCard } from './ThrownAwayCard';
import { chipCounts, chipLabel, filterStyles, filtersOnlyThePage, foldLine, hasSizes, matchingStyles, missingCostLine, PAGE_SIZE, readStockPage, stockQuery, wholeRupees, type StockFilter } from './stock-report-view';

type StockView = 'cards' | 'table';

/**
 * Jira GRW-631 — the shelf, size by size, with what it is worth at cost.
 *
 * One card per style (the biggest value first), its sizes folded to one line under the name ("8 sizes · 2 at zero"), opened by a
 * button — a style with thirty sizes is one short card, never thirty rows. The totals sit above them and are the server's, over every
 * style the filters let through, so they do not change as the pages turn. The chips' numbers are the API's too, over every style,
 * and a chip asks the API for its own styles (`filter=`), one page at a time — never the page in hand counted. A size with no cost
 * price is SHOWN, and said to be left out of the worth ("12 sizes have no cost price"): the screen never invents a cost and never
 * hides a count. A count below zero is shown as it is. The file is the server's own answer to the same question, so the screen and
 * the file cannot disagree.
 *
 * Laid out at 344px: a column, the totals first, the filters, then the cards; the Export button is a thumb tall.
 */
export function StockReportClient() {
  const t = useTranslations('products.stockReport');
  const locale = useLocale();
  const session = useSession();
  const branches = session?.branches ?? [];
  // The header's branch picker is the one choice of branch; an owner's "all branches" reads the whole shop.
  const branchContext = useBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const ready = branchContext.ready || branches.length <= 1;
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [view, setView] = useState<StockView>('cards');
  // The branch the page number and the category were chosen under: a change of branch starts them over in the SAME render, so there is one read.
  const [scope, setScope] = useState(branch);
  const stale = scope !== branch;
  const livePage = stale ? 1 : page;
  const liveCategory = stale ? '' : categoryId;
  const [data, setData] = useState<StockReportPage | null>(null);
  const [failed, setFailed] = useState(false);
  // The days of the "Thrown away" card: the file says what was deleted in them too.
  const [lostDates, setLostDates] = useState(() => defaultReportRange(todayInZone(session?.timezone)));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const seq = useRef(0);
  const exportBusy = useRef(false);

  // Owner rule — whole rupees on every report: "₹8,32,674", never "₹8,32,673.77".
  const money = (minor: string | number | null) => wholeRupees(minor, locale);
  const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);

  const load = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setFailed(false);
    try {
      const res = await readStockPage(api.stockReport, stockQuery({ branch, categoryId: liveCategory, q, page: livePage, filter: stockFilter }), stockFilter);
      if (mine !== seq.current) return;
      // A page that emptied under the person (a sale, or a filter narrowed it) steps back rather than showing nothing.
      if ('stepBackTo' in res) setPage(res.stepBackTo);
      else setData(res.data);
    } catch (e) {
      // A category that was removed meanwhile is the server's plain sentence, not a fault: drop the filter and read again.
      if (mine !== seq.current) return;
      if (e instanceof ApiError && e.field === 'categoryId') setCategoryId('');
      else setFailed(true);
    }
  }, [ready, branch, liveCategory, q, livePage, stockFilter]);
  useEffect(() => {
    void load();
  }, [load]);

  // Typing searches after a short pause, on the server; the first page of the new search.
  useEffect(() => {
    const id = setTimeout(() => {
      if (typed.trim() !== q) {
        setQ(typed.trim());
        setPage(1);
      }
    }, 300);
    return () => clearTimeout(id);
  }, [typed, q]);

  // Categories belong to a branch: they are offered when exactly one branch is in view (the only one, or the one chosen).
  useEffect(() => {
    if (scope === branch) return;
    setScope(branch);
    setPage(1);
    setCategoryId('');
    setCategories([]);
    setData(null);
  }, [scope, branch]);
  const oneBranch = branch || (branches.length === 1 ? (branches[0]?.id ?? '') : '');
  useEffect(() => {
    if (!oneBranch) {
      setCategories([]);
      return;
    }
    let live = true;
    api
      .productCategories(oneBranch)
      .then((rows) => live && setCategories(rows))
      .catch(() => live && setCategories([]));
    return () => {
      live = false;
    };
  }, [oneBranch]);

  const exportFile = async () => {
    if (exportBusy.current) return;
    exportBusy.current = true;
    setExporting(true);
    setExportError(null);
    try {
      const csv = await api.stockReportCsv({ location: branch || undefined, categoryId: liveCategory || undefined, q, from: lostDates.fromISO, to: lostDates.toISO });
      const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'stock-on-the-shelf.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof ApiError && e.status < 500 ? e.message : t('exportFailed'));
    } finally {
      exportBusy.current = false;
      setExporting(false);
    }
  };

  // Owner, 2026-12-27 — the chips counted the page in hand ("Missing cost (0)" beside "11 sizes have no cost price"): now the API's
  // count over every style, and no number at all from an older API that does not send one.
  const counts = data ? chipCounts(data.totals) : { all: null, missing_cost: null, zero_or_neg: null };
  // The chips' words (t('filterAll'), t('filterMissingCost'), t('filterZeroOrNeg'), t('filterAllPlain'), t('filterMissingCostPlain'),
  // t('filterZeroOrNegPlain')) are picked in `chipLabel`.
  const chip = (f: StockFilter) => chipLabel(f, counts[f], (key, values) => t(key as 'filterAll', values));
  const visibleStyles = filterStyles(data?.styles ?? [], stockFilter);
  // Re-review 2026-12-27 — an older API ignores `filter=`: page 1 is the top 20 by worth, and filtering it alone often leaves
  // nothing. Then the chip says it is showing this page's matches, and the pages stay, rather than "nothing matches".
  const pageOnly = data ? filtersOnlyThePage(data.totals, stockFilter) : false;
  const chooseFilter = (f: StockFilter) => {
    setStockFilter(f);
    setPage(1);
  };

  const filtered = q !== '' || liveCategory !== '' || stockFilter !== 'all';
  const showBranch = branches.length > 1 && !branch;

  return (
    <div className="srp srp-stock">
      {data ? <Totals data={data} money={money} count={count} /> : null}
      {/* Jira GRW-787 (FR-04) — what left the shelf as a loss, by why, for its own chosen days. */}
      <ThrownAwayCard branch={branch} ready={ready} dates={lostDates} onDates={setLostDates} />

      {/*
        Owner, 2026-11-28 — "taking too much space": search, filters, layout and export stood in a 280px card on a
        phone. Now two lines and no card: search with the layout and export as icon buttons (their words stay for a
        screen reader, and show on a laptop), then the filters on one line that scrolls sideways.
      */}
      <div className="srp-toolbar">
        <div className="srp-toolbar-row">
          <label className="search-wrap srp-search">
            <input
              type="search"
              className="search-input search-input-bare"
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchLabel')}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <SearchClear value={typed} onClear={() => setTyped('')} />
          </label>

          <div className="srp-view-toggle" role="group" aria-label={t('viewGroup')}>
            <button
              type="button"
              className={`srp-view-btn${view === 'cards' ? ' is-active' : ''}`}
              aria-pressed={view === 'cards'}
              title={t('viewCards')}
              onClick={() => setView('cards')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
              </svg>
              <span className="srp-tool-word">{t('viewCards')}</span>
            </button>
            <button
              type="button"
              className={`srp-view-btn${view === 'table' ? ' is-active' : ''}`}
              aria-pressed={view === 'table'}
              title={t('viewTable')}
              onClick={() => setView('table')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="4" y2="6" />
                <line x1="3" y1="12" x2="4" y2="12" />
                <line x1="3" y1="18" x2="4" y2="18" />
              </svg>
              <span className="srp-tool-word">{t('viewTable')}</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn-ghost srp-export srp-export-tool"
            disabled={exporting}
            title={exporting ? t('exporting') : t('export')}
            onClick={() => void exportFile()}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span className="srp-tool-word">{exporting ? t('exporting') : t('export')}</span>
          </button>
        </div>

        <div className="srp-filter-pills" role="group" aria-label={t('filterGroup')}>
          {categories.length > 0 ? (
            <select
              className="input srp-select"
              aria-label={t('categoryLabel')}
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t('allCategories')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className={`srp-filter-pill${stockFilter === 'all' ? ' is-active' : ''}`}
            aria-pressed={stockFilter === 'all'}
            onClick={() => chooseFilter('all')}
          >
            {chip('all')}
          </button>
          <button
            type="button"
            className={`srp-filter-pill${stockFilter === 'missing_cost' ? ' is-active' : ''}`}
            aria-pressed={stockFilter === 'missing_cost'}
            onClick={() => chooseFilter('missing_cost')}
          >
            {chip('missing_cost')}
          </button>
          <button
            type="button"
            className={`srp-filter-pill${stockFilter === 'zero_or_neg' ? ' is-active' : ''}`}
            aria-pressed={stockFilter === 'zero_or_neg'}
            onClick={() => chooseFilter('zero_or_neg')}
          >
            {chip('zero_or_neg')}
          </button>
        </div>
      </div>

      {exportError ? (
        <p className="srp-error" role="alert">
          {exportError}
        </p>
      ) : null}

      {failed ? (
        <div className="ord-state" role="alert">
          <p>{t('loadError')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : data === null ? (
        <ul className="srp-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="srp-card srp-skeleton" />
          ))}
        </ul>
      ) : data.totals.styles === 0 || data.neverCounted || (visibleStyles.length === 0 && !pageOnly) ? (
        <div className="srp-empty" role="status">
          <p className="srp-empty-title">
            {data.totals.styles === 0 || visibleStyles.length === 0 ? (filtered ? t('noMatch') : t('nothing')) : t('neverCounted')}
          </p>
          {!filtered ? (
            <>
              <p className="srp-hint">{data.totals.styles === 0 ? t('nothingHint') : t('neverCountedHint')}</p>
              <AppLink className="btn" href="/stock">
                {t('goToStock')}
              </AppLink>
            </>
          ) : null}
        </div>
      ) : (
        <>
          {pageOnly ? (
            <p className="srp-hint" role="status">
              {t('pageOnlyNote')}
            </p>
          ) : null}
          {visibleStyles.length === 0 ? null : view === 'table' ? (
            <div className="srp-table-card" role="region" aria-label={t('tableLabel')} tabIndex={0}>
              <table className="srp-table">
                <thead>
                  <tr>
                    <th scope="col">{t('colStyle')}</th>
                    {showBranch ? <th scope="col">{t('colBranch')}</th> : null}
                    <th scope="col" className="is-num">{t('colUnits')}</th>
                    <th scope="col" className="is-num">{t('colWorth')}</th>
                    <th scope="col">{t('colSizes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleStyles.map((s) => (
                    <tr key={s.id}>
                      <td className="srp-td-name">
                        <strong>{s.name}</strong>
                      </td>
                      {showBranch ? (
                        <td className="srp-td-branch">
                          <span className="srp-branch-pill">{s.branchName}</span>
                        </td>
                      ) : null}
                      <td className="is-num">
                        <span className="srp-units-pill">{t('units', { count: s.units, units: count(s.units) })}</span>
                      </td>
                      <td className="is-num">
                        <span className={`srp-value${s.valueMinor === null ? ' is-no-cost' : ''}`}>
                          {s.valueMinor === null ? t('noCost') : money(s.valueMinor)}
                        </span>
                      </td>
                      <td className="srp-td-sizes">
                        {/* A product with no sizes keeps its one count pill (and its no-cost flag); one with sizes folds. */}
                        {hasSizes(s) ? <SizeFold style={s} count={count} /> : <SizeList style={s} count={count} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="srp-list">
              {visibleStyles.map((s) => (
                <StyleCard key={s.id} style={s} showBranch={showBranch} money={money} count={count} />
              ))}
            </ul>
          )}
          <Pagination page={livePage} total={matchingStyles(data.totals, stockFilter)} pageSize={PAGE_SIZE} noun={t('nounStyles')} onChange={setPage} />
        </>
      )}

      {/* Owner, 2026-11-28 — "remove the link from stock report": the other reports are the tabs above it. */}
    </div>
  );
}

function Totals({ data, money, count }: { data: StockReportPage; money: (m: string | number | null) => string; count: (n: number) => string }) {
  const t = useTranslations('products.stockReport');
  const { totals } = data;
  if (data.neverCounted || totals.styles === 0) return null;
  const hasGaps = totals.sizesWithoutCost > 0 || totals.negativeSizes > 0;
  return (
    <section className={`srp-totals srp-kpi-grid${hasGaps ? '' : ' is-one'}`} aria-label={t('totalsLabel')}>
      <div className="srp-kpi-card is-primary">
        <p className="srp-worth-label">{t('worth')}</p>
        <p className="srp-worth">{totals.sizesWithCost === 0 ? t('noCost') : money(totals.valueMinor)}</p>
        <p className="srp-hint">{t('totalsLine', { styles: totals.styles, sizes: totals.sizes, units: count(totals.units) })}</p>
      </div>

      {/*
        Owner, 2026-11-28 ("too much noise") — four tiles said three things twice: "Units on the shelf 1,917" and "Styles &
        sizes 69" are the line under the worth above, and "100% costed" is the absence of a problem. The worth, and a second
        tile only when something needs the owner (a size with no cost, a count below zero).
      */}
      {hasGaps ? (
        <div className="srp-kpi-card is-warn">
          <p className="srp-worth-label">{t('kpiHealthLabel')}</p>
          <p className="srp-kpi-num">{count(totals.sizesWithoutCost + totals.negativeSizes)}</p>
          <div className="srp-kpi-warns">
            {totals.sizesWithoutCost > 0 ? <p className="srp-warn">{missingCostLine(totals, (key, values) => t(key as 'withoutCost', values))}</p> : null}
            {totals.negativeSizes > 0 ? <p className="srp-warn srp-warn-danger">{t('negative', { count: totals.negativeSizes })}</p> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SizeList({ style, count }: { style: StockReportStyle; count: (n: number) => string }) {
  const t = useTranslations('products.stockReport');
  return (
    <ul className="srp-sizes" aria-label={t('sizesLabel', { name: style.name })}>
      {style.sizes.map((z) => (
        <li key={z.id} className={`srp-size ${z.stock < 0 ? 'srp-size-negative' : z.stock === 0 ? 'srp-size-zero' : ''}`}>
          <span className="srp-size-label">{z.label}</span>
          <span className="srp-size-count">{count(z.stock)}</span>
          {z.costMinor === null && z.stock !== 0 ? <span className="srp-size-flag">{t('noCostShort')}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Owner, 2026-12-27 — every size of every style made the page very long. One line per style ("8 sizes · 2 at zero"), the
 * missing cost still said on it ("1 size has no cost price"), and a 44px button that opens the full list of sizes.
 */
function SizeFold({ style, count }: { style: StockReportStyle; count: (n: number) => string }) {
  const t = useTranslations('products.stockReport');
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!hasSizes(style)) return null;
  // The words of the line are the screen's own keys (t('foldSizes'), t('foldZero'), t('foldNegative'), t('foldNoCost')).
  const fold = foldLine(style, (key, values) => t(key as 'foldSizes', values));
  return (
    <div className="srp-fold">
      <div className="srp-fold-row">
        <p className="srp-fold-line">
          <span>{fold.line}</span>
          {fold.noCost ? <span className="srp-fold-flag">{fold.noCost}</span> : null}
        </p>
        <button type="button" className="srp-fold-btn" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
          <span>{open ? t('hideSizes') : t('showSizes')}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>
      <div id={listId} hidden={!open}>
        {open ? <SizeList style={style} count={count} /> : null}
      </div>
    </div>
  );
}

function StyleCard({ style, showBranch, money, count }: { style: StockReportStyle; showBranch: boolean; money: (m: string | number | null) => string; count: (n: number) => string }) {
  const t = useTranslations('products.stockReport');
  return (
    <li className="srp-card">
      <div className="srp-head">
        <div className="srp-title-stack">
          <h2 className="srp-name">{style.name}</h2>
          <div className="srp-meta-row">
            {showBranch ? <span className="srp-branch-pill">{style.branchName}</span> : null}
            <span className="srp-units-pill">{t('units', { count: style.units, units: count(style.units) })}</span>
          </div>
        </div>
        <p className={`srp-value${style.valueMinor === null ? ' is-no-cost' : ''}`}>
          {style.valueMinor === null ? t('noCost') : money(style.valueMinor)}
        </p>
      </div>
      <SizeFold style={style} count={count} />
    </li>
  );
}
