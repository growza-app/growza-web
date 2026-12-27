'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '../../lib/api';
import type { ProductCategory, ReorderPage, ReorderRow, ReorderRule } from '../../lib/api-types';
import { intlLocale } from '../../lib/format';
import AppLink from '../../../shared/AppLink';
import { Pagination } from '../../components/Pagination';
import { useBranch } from '../../components/BranchProvider';
import { useAreas, useMayOpen, useSeesCost, useSession, useWritable } from '../../components/SessionProvider';
import { isStockRepeat, keyForBody } from '../../lib/request-key';
import { orderQty } from '../orders/order-text';
import { MakeOrdersSheet } from './MakeOrdersSheet';
import { shelfDaysLeft } from './days-left';
import { mayWriteOrders } from '../orders/receipt-words';

const PAGE_SIZE = 20;
/** A row's own state: what is typed, and whether it has reached the server. */
type Edit = { text: string; status: 'typing' | 'saving' | 'failed' | 'invalid'; message?: string };

/**
 * Jira GRW-633 — what to order before the season, as a worklist.
 *
 * One row per size: the suggestion as a number the owner can type over, and the two numbers it came from in small text beneath ("Sold 48
 * in the same days last year, 11 on the shelf"). Where the shop sold nothing in those days the row says there is nothing to compare and
 * the field is empty — no number is invented. What the owner types is saved as they leave the field and is what the file carries; a
 * number that has not reached the server says so, with a retry, and is never silently reverted. A size that sold out last year is marked,
 * since its sales understate what was wanted. The days a category's order has to cover are the owner's (lead time and days to cover),
 * set under "How far ahead".
 *
 * Laid out at 344px: two lines a row, the number field 44px, and a bottom bar with the total and Export.
 */
export function OrderClient() {
  const t = useTranslations('products.reorder');
  const locale = useLocale();
  const session = useSession();
  const writable = useWritable();
  const branches = session?.branches ?? [];
  const branchContext = useBranch();
  const branch = branchContext.ready && branchContext.multi ? (branchContext.choice ?? '') : '';
  const ready = branchContext.ready || branches.length <= 1;

  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  // The branch the page number and the category were chosen under: a change of branch starts them over in the SAME render, so there is one read.
  const [scope, setScope] = useState(branch);
  const stale = scope !== branch;
  const livePage = stale ? 1 : page;
  const liveCategory = stale ? '' : categoryId;
  const [data, setData] = useState<ReorderPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Ids whose "Saved" flag is showing: a brief confirmation, never a number kept in the field.
  const [justSaved, setJustSaved] = useState<Record<string, true>>({});
  const seq = useRef(0);
  const exportBusy = useRef(false);
  // Jira GRW-778 — the rows ticked for Make orders (kept across pages, refreshed as each page is read), and the action's request id.
  const router = useRouter();
  const areas = useAreas();
  const mayOpen = useMayOpen();
  const canOrder = areas.buying === true && mayOpen('/stock/orders') && writable;
  // QA fix pass 2 (#4) — the ticks and Make orders only for a viewer who is sent the cost; the Orders link stays (reading is open).
  const canMake = mayWriteOrders(canOrder, useSeesCost());
  const [ticked, setTicked] = useState<Record<string, ReorderRow>>({});
  const [making, setMaking] = useState(false);
  const [makeError, setMakeError] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReorderRow[] | null>(null);
  const makeKey = useRef<{ key: string | null; body: string | null }>({ key: null, body: null });
  // One save per row at a time: what is typed while one is in flight is queued and sent when it lands, from the row as it is THEN.
  const inFlight = useRef(new Set<string>());
  const queued = useRef(new Map<string, string>());
  const saves = useRef(new Set<Promise<void>>());
  const dataRef = useRef<ReorderPage | null>(null);
  dataRef.current = data;
  const editsRef = useRef(edits);
  editsRef.current = edits;

  const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);
  const day = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

  const load = useCallback(async () => {
    if (!ready) return;
    const mine = ++seq.current;
    setFailed(false);
    try {
      const res = await api.reorder({ location: branch || undefined, categoryId: liveCategory || undefined, page: livePage, pageSize: PAGE_SIZE });
      if (mine !== seq.current) return;
      if (res.rows.length === 0 && res.totals.sizes > 0 && livePage > 1) setPage(Math.max(1, Math.ceil(res.totals.sizes / PAGE_SIZE)));
      else {
        setData(res);
        setTicked((cur) => {
          const fresh = res.rows.filter((r) => r.id in cur);
          return fresh.length === 0 ? cur : { ...cur, ...Object.fromEntries(fresh.map((r) => [r.id, r])) };
        });
      }
    } catch (e) {
      if (mine !== seq.current) return;
      if (e instanceof ApiError && e.field === 'categoryId') setCategoryId('');
      else setFailed(true);
    }
  }, [ready, branch, liveCategory, livePage]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (scope === branch) return;
    setScope(branch);
    // Fix pass — ticks are one branch's rows: Make orders must never order what is no longer on screen.
    setTicked({});
    makeKey.current = { key: null, body: null };
    setPage(1);
    setCategoryId('');
    setCategories([]);
    setData(null);
  }, [scope, branch]);

  // Categories belong to a branch: they are offered when exactly one branch is in view (the only one, or the one chosen).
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

  const shown = (r: ReorderRow): string => edits[r.id]?.text ?? (r.order === null ? '' : String(r.order));

  /**
   * Keep what the owner typed: a number is saved, an empty field clears theirs and brings the suggestion back. Reads the row as it is NOW
   * (not as the render that started it saw it), sends one save per row at a time, and never writes over what has been typed since.
   */
  const save = (id: string, text: string): Promise<void> => {
    if (inFlight.current.has(id)) {
      queued.current.set(id, text);
      return Promise.resolve();
    }
    const work = (async () => {
      let next: string | undefined = text;
      while (next !== undefined) {
        const typedText: string = next;
        next = undefined;
        inFlight.current.add(id);
        try {
          await saveOnce(id, typedText);
        } finally {
          inFlight.current.delete(id);
        }
        next = queued.current.get(id);
        queued.current.delete(id);
      }
    })();
    saves.current.add(work);
    void work.finally(() => saves.current.delete(work));
    return work;
  };

  const clearEdit = (id: string, onlyIfText?: string) =>
    setEdits((e) => {
      if (!(id in e) || (onlyIfText !== undefined && e[id]!.text !== onlyIfText)) return e;
      const { [id]: _gone, ...rest } = e;
      return rest;
    });

  const saveOnce = async (id: string, text: string) => {
    const r = dataRef.current?.rows.find((x) => x.id === id);
    if (!r) return;
    const trimmed = text.trim();
    if (trimmed !== '' && !/^\d{1,7}$/.test(trimmed)) {
      setEdits((e) => ({ ...e, [id]: { text, status: 'invalid', message: t('wholeNumber') } }));
      return;
    }
    const typed = trimmed === '' ? null : Number(trimmed);
    // What is kept: nothing when the field is emptied or says what the suggestion says; a number only when it differs from it. Leaving a field
    // as it was (the number already shown) changes nothing — it must not clear an override whose suggestion has since moved to meet it.
    const qty = typed === null ? null : typed === r.order ? r.override : typed === r.suggested ? null : typed;
    if (qty === r.override) {
      clearEdit(id);
      return;
    }
    setEdits((e) => ({ ...e, [id]: { text, status: 'saving' } }));
    try {
      await api.setReorderOverride({ keyId: id, from: r.from, to: r.to, qty });
      // The change in what goes on the order is worked out from the row as it is when the answer lands, so two quick saves cannot count the same
      // old number twice.
      setData((d) => {
        if (!d) return d;
        let delta = 0;
        let edited = d.totals.edited;
        const rows = d.rows.map((x) => {
          if (x.id !== id) return x;
          const order = qty ?? x.suggested;
          delta = (order ?? 0) - (x.order ?? 0);
          edited += (qty !== null ? 1 : 0) - (x.override !== null ? 1 : 0);
          return { ...x, override: qty, order };
        });
        return { ...d, rows, totals: { ...d.totals, toOrder: d.totals.toOrder + delta, edited } };
      });
      // The number now lives in the row; the field shows it from there. What was typed is dropped only if nothing newer has been typed.
      clearEdit(id, text);
      setJustSaved((j) => ({ ...j, [id]: true }));
      setTimeout(() => setJustSaved(({ [id]: _gone, ...rest }) => rest), 2000);
    } catch (e) {
      setEdits((cur) => ({ ...cur, [id]: { text, status: 'failed', message: e instanceof ApiError && e.status < 500 ? e.message : t('saveFailed') } }));
    }
  };

  const exportFile = async () => {
    if (exportBusy.current) return;
    exportBusy.current = true;
    setExporting(true);
    setExportError(null);
    try {
      // The file carries what the owner has typed, so what is still on its way is waited for first — and a number that could not be saved is said
      // so, rather than left out of the file without a word.
      await Promise.allSettled([...saves.current]);
      if (Object.values(editsRef.current).some((x) => x.status === 'failed' || x.status === 'invalid')) {
        setExportError(t('fixBeforeExport'));
        return;
      }
      const csv = await api.reorderCsv({ location: branch || undefined, categoryId: liveCategory || undefined });
      const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'what-to-order.csv';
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

  /**
   * Jira GRW-778 FR-01 — Make orders: each ticked row's number (what is typed, else what the row says), grouped by the API into one
   * draft per supplier. Rows with no supplier are asked about first ("Who do you buy this from?", AC-02). The numbers still being
   * saved are waited for, as the file's are.
   */
  const make = async (picks: Record<string, string> = {}) => {
    if (making) return;
    setMakeError(null);
    await Promise.allSettled([...saves.current]);
    const rows = Object.values(ticked);
    const lines: Array<{ keyId: string; qty: number; supplierId?: string }> = [];
    for (const r of rows) {
      const typed = editsRef.current[r.id]?.text ?? (r.order === null ? '' : String(r.order));
      const qty = orderQty(typed);
      if (qty === null) return setMakeError(t('needQty', { name: nameOf(r) }));
      lines.push({ keyId: r.id, qty, ...(picks[r.id] ? { supplierId: picks[r.id] } : {}) });
    }
    const unknown = rows.filter((r) => !r.supplierId && !picks[r.id]);
    if (unknown.length > 0) return setAsking(unknown);
    // Fix pass — the same ticks and numbers keep their id across a retry; changed ones are a new action.
    const idempotencyKey = keyForBody(makeKey.current, JSON.stringify(lines));
    setMaking(true);
    try {
      const { orders } = await api.makeSupplierOrders({ lines, idempotencyKey });
      makeKey.current = { key: null, body: null };
      setTicked({});
      setAsking(null);
      router.push(orders.length === 1 ? `/stock/orders/${orders[0]!.id}` : `/stock/orders?made=${orders.length}`);
    } catch (e) {
      // A dropped answer already made the orders: not an error — go to them.
      if (isStockRepeat(e)) {
        makeKey.current = { key: null, body: null };
        setTicked({});
        setAsking(null);
        router.push('/stock/orders');
        return;
      }
      const body = e instanceof ApiError ? (e.body as { error?: string; keys?: string[] } | undefined) : undefined;
      if (e instanceof ApiError && e.status < 500) makeKey.current = { key: null, body: null };
      // A supplier archived since the list was read: ask for those rows again.
      if (body?.error === 'supplier_needed' && body.keys) {
        setAsking(rows.filter((r) => body.keys!.includes(r.id)));
        return;
      }
      setMakeError(e instanceof ApiError && e.status < 500 ? e.message : t('makeFailed'));
    } finally {
      setMaking(false);
    }
  };
  const tickedCount = Object.keys(ticked).length;

  const nameOf = (r: ReorderRow) => (r.sizeLabel ? t('sizeOf', { name: r.name, size: r.sizeLabel }) : r.name);
  const reason = (r: ReorderRow): string =>
    // Owner, 2026-11-28 — where last year has nothing to compare, the number is from the shop's last 30 days, and the row says so.
    r.basis === 'recent'
      ? t('recentBasis', { sold: count(r.soldRecent ?? 0), stock: count(r.stock) })
      : r.soldLastYear === null
        ? t('noBasis', { stock: count(r.stock) })
        : t('basis', { sold: count(r.soldLastYear), from: day(r.lastYearFrom), to: day(r.lastYearTo), stock: count(r.stock) });
  const runsOut = (r: ReorderRow) => {
    const out = shelfDaysLeft(r);
    return out === null ? null : out === 'out' ? { text: t('outOfStock'), out: true } : { text: t('runsOut', { days: out }), out: false };
  };

  return (
    <div className="srp ro">
      {/* Owner's review 2026-11-13 — on "All branches" with the categories still loading this was an empty card. */}
      {oneBranch || categories.length > 0 ? (
        <div className="srp-toolbar">
          {oneBranch ? (
          <button type="button" className="btn btn-ghost srp-export" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((o) => !o)}>
            {t('howFarAhead')}
          </button>
        ) : null}

        {categories.length > 0 ? (
          <select
            className="input srp-select"
            aria-label={t('categoryLabel')}
            value={liveCategory}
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
        </div>
      ) : null}
      {settingsOpen && oneBranch ? <Rules branchId={oneBranch} writable={writable} onChanged={() => void load()} /> : null}

      {failed ? (
        <div className="ord-state" role="alert">
          <p>{t('loadError')}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            {t('retry')}
          </button>
        </div>
      ) : data === null || stale ? (
        <ul className="srp-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="srp-card srp-skeleton" />
          ))}
        </ul>
      ) : data.totals.sizes === 0 ? (
        <div className="srp-empty" role="status">
          <p className="srp-empty-title">{t('nothing')}</p>
          <p className="srp-hint">{t('nothingHint')}</p>
        </div>
      ) : (
        <>
          {/* Owner's review 2026-11-13 — the explanation (`model`) is the header's ⓘ now; the warning is one line. */}
          {/* One plain line saying where the numbers came from, only when it is not last year. */}
          {(data.totals.fromRecent ?? 0) > 0 ? <p className="srp-hint ro-warn">{t('fromRecent')}</p> : null}
          {data.totals.withoutBasis > 0 ? <p className="srp-warn ro-warn">{t('withoutBasis', { count: data.totals.withoutBasis })}</p> : null}
          <ul className="srp-list">
            {data.rows.map((r) => {
              const edit = edits[r.id];
              const why = runsOut(r);
              return (
                <li key={r.id} className="srp-card ro-row">
                  {canMake ? (
                    <label className="sor-tick">
                      <input
                        type="checkbox"
                        aria-label={t('tick', { name: nameOf(r) })}
                        checked={r.id in ticked}
                        onChange={(e) =>
                          setTicked((cur) => {
                            if (e.target.checked) return { ...cur, [r.id]: r };
                            const { [r.id]: _gone, ...rest } = cur;
                            return rest;
                          })
                        }
                      />
                    </label>
                  ) : null}
                  <div className="ro-main">
                    <h2 className="srp-name">
                      {nameOf(r)}
                      {/* "All branches" of a business with several: each branch reorders its own shelf (sports-shop QA). */}
                      {branchContext.ready && branchContext.multi && branchContext.choice === null && r.branchName ? (
                        <span className="srp-branch"> · {r.branchName}</span>
                      ) : null}
                    </h2>
                    <p className="srp-hint">{reason(r)}</p>
                    {/* Owner, 2026-12-27 — why order with 50 on the shelf: how long the shelf lasts at the last 30 days' pace. */}
                    {why ? <p className={`ro-runs${why.out ? ' is-out' : ''}`}>{why.text}</p> : null}
                    {/* Jira GRW-778 AC-03 — already asked for on an open order; the suggestion is already lowered by it. */}
                    {(r.onOrder ?? 0) > 0 ? <p className="sor-on-order">{t('onOrder', { n: count(r.onOrder ?? 0) })}</p> : null}
                    {r.soldOutLastYear ? <p className="srp-warn">{t('soldOut')}</p> : null}
                    {r.override !== null && r.suggested !== null && r.override !== r.suggested ? <p className="srp-hint">{t('suggestedWas', { n: count(r.suggested) })}</p> : null}
                    {edit?.status === 'failed' || edit?.status === 'invalid' ? (
                      <p className="srp-error" role="alert">
                        {edit.message}
                        {edit.status === 'failed' ? (
                          <>
                            {' '}
                            <button type="button" className="ro-retry" onClick={() => void save(r.id, edit.text)}>
                              {t('retry')}
                            </button>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <label className="ro-field">
                    <span className="ro-label">{t('orderLabel')}</span>
                    <input
                      className="input ro-input"
                      inputMode="numeric"
                      autoComplete="off"
                      value={shown(r)}
                      placeholder={r.suggested === null ? '' : String(r.suggested)}
                      disabled={!writable}
                      aria-label={t('orderFor', { name: nameOf(r) })}
                      aria-invalid={edit?.status === 'invalid' || edit?.status === 'failed'}
                      onChange={(e) => setEdits((cur) => ({ ...cur, [r.id]: { text: e.target.value.replace(/[^\d]/g, ''), status: 'typing' } }))}
                      onBlur={(e) => void save(r.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                    <span className="ro-state" aria-live="polite">
                      {edit?.status === 'typing' || edit?.status === 'saving' ? t('unsaved') : justSaved[r.id] ? t('saved') : ''}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <Pagination page={livePage} total={data.totals.sizes} pageSize={PAGE_SIZE} noun={t('nounSizes')} onChange={setPage} />
          <div className="srp-bar ro-bar">
            {exportError ? (
              <p className="srp-error" role="alert">
                {exportError}
              </p>
            ) : null}
            <p className="ro-total" role="status">
              {t('total', { units: count(data.totals.toOrder), sizes: data.totals.sizes })}
            </p>
            {canMake && tickedCount > 0 ? (
              <div className="sor-make">
                {makeError && !asking ? (
                  <p className="srp-error" role="alert">
                    {makeError}
                  </p>
                ) : null}
                <button type="button" className="btn btn-primary" disabled={making} onClick={() => void make()}>
                  {making ? t('making') : t('makeOrders', { n: tickedCount })}
                </button>
                <button type="button" className="btn btn-ghost" disabled={making} onClick={() => setTicked({})}>
                  {t('clearTicks')}
                </button>
              </div>
            ) : null}
            <button type="button" className="btn btn-primary srp-export" disabled={exporting} onClick={() => void exportFile()}>
              {exporting ? t('exporting') : t('export')}
            </button>
          </div>
        </>
      )}
      <div className="srp-links">
        <AppLink className="btn btn-ghost srp-export" href="/stock/sellers">
          {t('toSellers')}
        </AppLink>
        {canOrder ? (
          <AppLink className="btn btn-ghost srp-export" href="/stock/orders">
            {t('ordersLink')}
          </AppLink>
        ) : null}
      </div>
      {asking ? (
        <MakeOrdersSheet
          rows={asking}
          busy={making}
          error={makeError}
          onMake={(picks) => void make(picks)}
          onClose={() => {
            setAsking(null);
            setMakeError(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** How long an order takes to land, and how long it has to last, per category. Both are the owner's; unset means the platform's. */
function Rules({ branchId, writable, onChanged }: { branchId: string; writable: boolean; onChanged: () => void }) {
  const t = useTranslations('products.reorder');
  const [rules, setRules] = useState<{ defaults: { leadDays: number; coverDays: number }; rules: ReorderRule[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api
      .reorderRules(branchId)
      .then(setRules)
      .catch(() => setFailed(true));
  }, [branchId]);
  useEffect(() => {
    // The newest answer wins: a slower reply for the branch that was left must not show its categories under the one now in view.
    let live = true;
    setRules(null);
    setFailed(false);
    api
      .reorderRules(branchId)
      .then((res) => live && setRules(res))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [branchId]);
  if (failed)
    return (
      <div className="ord-state" role="alert">
        <p>{t('loadError')}</p>
        <button type="button" className="btn" onClick={load}>
          {t('retry')}
        </button>
      </div>
    );
  if (!rules) return <p className="srp-hint">{t('loading')}</p>;
  if (rules.rules.length === 0) return <p className="srp-hint">{t('noCategories', { lead: rules.defaults.leadDays, cover: rules.defaults.coverDays })}</p>;
  return (
    <section className="srp-totals" aria-label={t('howFarAhead')}>
      <p className="srp-hint">{t('rulesHint', { lead: rules.defaults.leadDays, cover: rules.defaults.coverDays })}</p>
      {rules.rules.map((r) => (
        <RuleRow
          key={r.categoryId}
          rule={r}
          writable={writable}
          onSaved={(next) => setRules((cur) => (cur ? { ...cur, rules: cur.rules.map((x) => (x.categoryId === next.categoryId ? next : x)) } : cur))}
          onChanged={onChanged}
        />
      ))}
    </section>
  );
}

function RuleRow({ rule, writable, onSaved, onChanged }: { rule: ReorderRule; writable: boolean; onSaved: (r: ReorderRule) => void; onChanged: () => void }) {
  const t = useTranslations('products.reorder');
  const [lead, setLead] = useState(String(rule.effectiveLeadDays));
  const [cover, setCover] = useState(String(rule.effectiveCoverDays));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const run = async (leadDays: number | null, coverDays: number | null) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await api.setReorderRule({ categoryId: rule.categoryId, leadDays, coverDays });
      onSaved(next);
      setLead(String(next.effectiveLeadDays));
      setCover(String(next.effectiveCoverDays));
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : t('saveFailed'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const valid = /^\d{1,3}$/.test(lead) && /^\d{1,3}$/.test(cover) && Number(cover) >= 1;
  return (
    <div className="ro-rule">
      <h3 className="ro-rule-name">{rule.name}</h3>
      <div className="ro-rule-fields">
        <label className="ro-field">
          <span className="ro-label">{t('leadLabel')}</span>
          <input className="input ro-input" inputMode="numeric" value={lead} disabled={!writable || busy} onChange={(e) => setLead(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
        <label className="ro-field">
          <span className="ro-label">{t('coverLabel')}</span>
          <input className="input ro-input" inputMode="numeric" value={cover} disabled={!writable || busy} onChange={(e) => setCover(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
      </div>
      {error ? (
        <p className="srp-error" role="alert">
          {error}
        </p>
      ) : null}
      {writable ? (
        <div className="ro-rule-actions">
          <button type="button" className="btn" disabled={busy || !valid} onClick={() => void run(Number(lead), Number(cover))}>
            {t('saveRule')}
          </button>
          {rule.leadDays !== null ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(null, null)}>
              {t('useDefaults')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
