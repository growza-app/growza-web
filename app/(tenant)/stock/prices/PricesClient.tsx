'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { PriceBatch, Product } from '../../lib/api-types';
import { formatMoney, intlLocale } from '../../lib/format';
import { useBranch } from '../../components/BranchProvider';
import { ChooseBranchHere } from '../../components/ChooseBranchHere';
import { useSession } from '../../components/SessionProvider';
import { SearchClear } from '../../components/SearchClear';
import { changesFor, marginPct, newPrice, priceRows, type PriceRule, type Rounding, type RuleKind } from './price-math';

/**
 * Owner, 2026-11-29 — "add the margin so if I want to change the pricing of the product based on the demand I can change
 * it". Choose the products (a category, a search, or by hand), a rule (up or down by % or ₹, or to a margin), a rounding;
 * every new price and margin is on screen before anything is sent. Apply changes all of them or none, and the change
 * can be undone. A past bill keeps the price it was sold at.
 */
const KINDS: RuleKind[] = ['pctUp', 'pctDown', 'rupeesUp', 'rupeesDown', 'margin'];
const ROUNDINGS: Rounding[] = ['end9', 'end49', 'rupee'];

export function PricesClient() {
  const t = useTranslations('products.prices');
  const locale = useLocale();
  const session = useSession();
  const branchContext = useBranch();
  const branch = branchContext.multi ? branchContext.choice : (session?.branches?.[0]?.id ?? null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [history, setHistory] = useState<PriceBatch[]>([]);
  const [failed, setFailed] = useState(false);
  // QA 2026-11-30 (D2) — the screen opens with no amount, so nothing will change until a number is typed: opened with
  // "Raise by 10%" and every product ticked, two taps raised the whole shop. The same empty box Apply leaves behind.
  const [rule, setRule] = useState<PriceRule>({ kind: 'pctUp', value: Number.NaN, rounding: 'end9' });
  const [valueText, setValueText] = useState('');
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; batchId?: string } | null>(null);

  const load = useCallback(async () => {
    if (!branch) return;
    setFailed(false);
    try {
      const [list, changes] = await Promise.all([api.products(branch), api.priceChanges(branch).catch(() => ({ changes: [] as PriceBatch[] }))]);
      setProducts(list);
      setHistory(changes.changes);
    } catch {
      setFailed(true);
    }
  }, [branch]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (products ? priceRows(products) : []), [products]);
  const categories = useMemo(() => [...new Set(rows.map((r) => r.category).filter((c): c is string => !!c))].sort(), [rows]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => (!category || r.category === category) && (!term || `${r.name} ${r.size ?? ''}`.toLowerCase().includes(term)));
  }, [rows, category, q]);
  // Chosen: every row on screen, less the ones the owner unticked.
  const chosen = useMemo(() => new Set(shown.filter((r) => !off.has(r.key)).map((r) => r.key)), [shown, off]);
  const changes = useMemo(() => changesFor(shown, chosen, rule), [shown, chosen, rule]);
  const money = (m: number) => formatMoney(m, 'INR', locale);
  const when = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  const setValue = (text: string) => {
    setValueText(text);
    const v = Number(text);
    setRule((r) => ({ ...r, value: text.trim() === '' || !Number.isFinite(v) ? Number.NaN : v }));
  };

  const apply = async () => {
    if (!branch || busy || changes.length === 0) return;
    setBusy(true);
    try {
      const res = await api.changePrices(branch, changes);
      setNotice({ text: t('changed', { n: res.changed }), batchId: res.batchId });
      setConfirming(false);
      // The list now holds the new prices. A rule that moves a price (up 10%, down ₹50) kept here would move them again on
      // a second Apply: ₹799 → ₹879 → ₹969. Empty it, so the next change is typed on purpose. A margin is not cleared:
      // applied again it gives the same prices, so nothing would change.
      if (rule.kind !== 'margin') setValue('');
      await load();
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { code?: string; names?: string[] } | undefined) : undefined;
      const stale = body?.code === 'stale';
      // QA 2026-11-30 (L3) — someone who is not shown the cost is told which prices would go under it, not what it is.
      const below = body?.code === 'below_cost' ? (body.names ?? []) : null;
      setNotice({
        text: stale
          ? t('stale')
          : below
            ? t('belowCostRefused', { n: below.length, names: below.slice(0, 5).join(', ') })
            : err instanceof ApiError && err.status < 500
              ? err.message
              : t('failed'),
      });
      setConfirming(false);
      if (stale) await load();
    } finally {
      setBusy(false);
    }
  };

  const undo = async (batchId: string) => {
    if (!branch || busy) return;
    setBusy(true);
    try {
      const res = await api.undoPriceChange(branch, batchId);
      setNotice({ text: `${t('undone', { n: res.restored })}${res.kept.length ? ` ${t('kept', { names: res.kept.join(', ') })}` : ''}` });
      await load();
    } catch (err) {
      setNotice({ text: err instanceof ApiError && err.status < 500 ? err.message : t('failed') });
    } finally {
      setBusy(false);
    }
  };

  if (!branch) return <ChooseBranchHere text={t('chooseBranch')} />;
  if (failed)
    return (
      <div className="ord-state" role="alert">
        <p>{t('failed')}</p>
        <button type="button" className="btn" onClick={() => void load()}>
          {t('retry')}
        </button>
      </div>
    );
  if (!products) return <div className="cr-card cr-skeleton" aria-busy="true" />;
  if (rows.length === 0) return <p className="srp-hint">{t('empty')}</p>;

  return (
    <div className="prc">
      <section className="prc-rule" aria-label={t('rule')}>
        <label className="lbl-field">
          <span>{t('rule')}</span>
          <select className="input" value={rule.kind} onChange={(e) => setRule((r) => ({ ...r, kind: e.target.value as RuleKind }))}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="lbl-field prc-value">
          <span>{t('value')}</span>
          <input className="input" type="number" inputMode="decimal" min={0} step="any" placeholder={t('valuePlaceholder')} value={valueText} onChange={(e) => setValue(e.target.value)} />
        </label>
        <label className="lbl-field">
          <span>{t('rounding')}</span>
          <select className="input" value={rule.rounding} onChange={(e) => setRule((r) => ({ ...r, rounding: e.target.value as Rounding }))}>
            {ROUNDINGS.map((k) => (
              <option key={k} value={k}>
                {t(`roundings.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </section>

      <div className="lbl-tools">
        <label className="search-wrap lbl-search">
          <input type="search" className="search-input search-input-bare" placeholder={t('search')} aria-label={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <SearchClear value={q} onClear={() => setQ('')} />
        </label>
        {categories.length > 0 ? (
          <label className="lbl-field">
            <span className="sr-only">{t('category')}</span>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t('allCategories')}</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={() => setOff(new Set())}>
          {t('selectAll')}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOff(new Set(shown.map((r) => r.key)))}>
          {t('selectNone')}
        </button>
      </div>

      {notice ? (
        <p className="prc-notice" role="status">
          {notice.text}{' '}
          {notice.batchId ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void undo(notice.batchId!)}>
              {t('undo')}
            </button>
          ) : null}
        </p>
      ) : null}

      <ul className="prc-list">
        {shown.map((r) => {
          const on = chosen.has(r.key);
          const to = newPrice(r.priceMinor, r.costMinor, rule);
          const nowMargin = marginPct(r.priceMinor, r.costMinor);
          const newMargin = to === null ? null : marginPct(to, r.costMinor);
          const below = to !== null && r.costMinor !== null && to < r.costMinor;
          return (
            <li key={r.key} className={`prc-row${on ? '' : ' is-off'}`}>
              <label className="prc-pick">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    setOff((s) => {
                      const n = new Set(s);
                      if (n.has(r.key)) n.delete(r.key);
                      else n.add(r.key);
                      return n;
                    })
                  }
                />
                <span className="prc-name">
                  {r.name}
                  {r.size ? <span className="lbl-size"> · {r.size}</span> : null}
                </span>
              </label>
              <span className="prc-now">
                <span className="prc-k">{t('now')}</span> {money(r.priceMinor)}
                <span className="prc-m">{nowMargin === null ? t('noCost') : t('margin', { pct: nowMargin })}</span>
              </span>
              <span className={`prc-new${below ? ' is-below' : ''}`}>
                <span className="prc-k">{t('new')}</span> {to === null ? '—' : money(to)}
                <span className="prc-m">
                  {to === null ? (rule.kind === 'margin' && r.costMinor === null ? t('noCost') : t('noChange')) : below ? t('belowCost') : newMargin === null ? '' : t('margin', { pct: newMargin })}
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      <div className="prc-bar">
        {/* While asking, the question carries the count; saying it twice crowded a 344px bar. */}
        {confirming ? null : <span className="prc-count">{t('count', { n: changes.length })}</span>}
        {confirming ? (
          <span className="prc-confirm">
            <span>{t('confirm', { n: changes.length })}</span>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void apply()}>
              {t('yes')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirming(false)}>
              {t('cancel')}
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-primary" disabled={changes.length === 0 || busy} onClick={() => setConfirming(true)}>
            {t('apply')}
          </button>
        )}
      </div>
      <p className="srp-hint">{t('mrpNote')}</p>

      {history.length > 0 ? (
        <section className="prc-history" aria-labelledby="prc-history-h">
          <h2 className="rr-list-title" id="prc-history-h">
            {t('history')}
          </h2>
          <ul>
            {history.map((b) => (
              <li key={b.batchId}>
                <span>
                  {t('historyRow', { count: b.count, when: when.format(new Date(b.at)) })}
                  {b.by ? ` · ${t('by', { name: b.by })}` : ''}
                </span>
                {b.undone ? (
                  <span className="prc-m">{t('wasUndone')}</span>
                ) : (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void undo(b.batchId)}>
                    {t('undo')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
