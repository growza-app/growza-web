'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { newRequestKey } from '../lib/request-key';
import type { Product, Size } from '../lib/api-types';
import { IconMinus, IconPlus } from '../components/icons';
import { useSession, useWritable } from '../components/SessionProvider';
import { ReceiveDates } from '../components/ReceiveDates';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import { blankDate, DATE_REFUSALS, readDates, type DateDraft } from '../lib/receive-dates';
import { businessToday } from '../lib/kitchen-units';
import { sizeLabel } from '../lib/till-sizes';
import { notForSale, notForSaleWords, sizeTone } from './stock-tone';
import {
  addBody,
  clampRemove,
  countBody,
  readCount,
  removeBody,
  shownCount,
  SIZE_REMOVE_KINDS,
  sizesOnSale,
  splitAnswer,
  undoBody,
  withSize,
  type SizeMoveAnswer,
  type SizeMoveBody,
  type SizeRemoveKind,
} from './size-stock';

/** How long taps on + gather before they go as one line ("3 came in", not three lines of 1). */
const GATHER_MS = 700;

type Panel =
  | { id: string; mode: 'remove'; qty: number }
  | { id: string; mode: 'count'; text: string }
  | { id: string; mode: 'dated'; qty: number; dates: DateDraft[] };

type Toast = { text: string; undo?: { variantId: string; moved: number } };

/**
 * Owner, 26 Dec 2026 — the count of every size on the product's Stock tab, changed in place.
 *
 * + adds one (taps close together go as one "came in" line) and offers Undo. − opens the row: how many and why
 * (Damaged, Used in-house, Count was wrong); the reason is the tap that sends it. A tap on the number is a recount. A
 * product kept by date asks the date on the packs before stock comes in, as the API requires (Jira GRW-783). A
 * read-only viewer sees the counts and no buttons.
 */
export function SizeStockRows({ product, onChanged, reread = 0 }: { product: Product; onChanged: (p: Product) => void; /** Goes up when the counts changed outside these rows. */ reread?: number }) {
  const t = useTranslations('products.sizeStock');
  const tp = useTranslations('products');
  const tk = useTranslations('products.ledger.kind');
  const td = useTranslations('buying.dates');
  const tc = useTranslations('common');
  const session = useSession();
  const writable = useWritable();

  const [sizes, setSizes] = useState<Size[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<Record<string, number>>({});
  /** The rows with a request in flight (code review: one shared value re-enabled row 7 when row 6 answered). */
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  /** + taps sent and not answered yet: still shown on the row, so it never drops back while the request is out. */
  const [flying, setFlying] = useState<Record<string, number>>({});
  const [panel, setPanel] = useState<Panel | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState<{ id: string | null; text: string } | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const load = () => {
    setLoadFailed(false);
    return api
      .productSizes(product.id)
      .then((r) => setSizes(sizesOnSale(r.variants)))
      .catch(() => setLoadFailed(true));
  };
  useEffect(() => {
    void load();
    const pendingTimers = timers.current;
    return () => {
      Object.values(pendingTimers).forEach(clearTimeout);
      // Code review, 26 Dec 2026 — taps gathered in the last 700 ms were dropped when the sheet closed or the tab
      // changed. They go now; the sheet is gone, so only the list hears the answer.
      for (const [variantId, n] of Object.entries(pendingRef.current)) {
        if (n <= 0) continue;
        void api
          .moveStock(product.id, addBody(variantId, n, newRequestKey()))
          .then((a) => onChangedRef.current(splitAnswer(a as SizeMoveAnswer).product))
          .catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  useEffect(() => {
    if (reread > 0) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reread]);

  const nameOf = (s: Size) => `${product.name} ${sizeLabel(s)}`;

  /** One movement: the row's size and the product's total come back; the list hears the new total. */
  const send = async (s: Size, body: SizeMoveBody): Promise<Size | null> => {
    setBusy((b) => ({ ...b, [s.id]: true }));
    setError((e) => (e?.id === s.id ? null : e));
    try {
      const answer = (await api.moveStock(product.id, body)) as SizeMoveAnswer;
      const { product: next, variant } = splitAnswer(answer);
      if (variant) setSizes((cur) => (cur ? withSize(cur, variant) : cur));
      onChanged(next);
      return variant;
    } catch (err) {
      const reason = err instanceof ApiError ? (err.body as { reason?: string } | undefined)?.reason : undefined;
      const text =
        reason && Object.hasOwn(DATE_REFUSALS, reason) ? td(DATE_REFUSALS[reason]!) : err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed');
      setError({ id: s.id, text });
      // The count may have moved under us (a sale, another phone): show it as it is now.
      void load();
      return null;
    } finally {
      setBusy((b) => ({ ...b, [s.id]: false }));
    }
  };

  const flushAdd = async (s: Size) => {
    const n = pendingRef.current[s.id] ?? 0;
    delete timers.current[s.id];
    if (n <= 0) return;
    setPending((p) => ({ ...p, [s.id]: 0 }));
    setFlying((f) => ({ ...f, [s.id]: (f[s.id] ?? 0) + n }));
    const after = await send(s, addBody(s.id, n, newRequestKey()));
    setFlying((f) => ({ ...f, [s.id]: Math.max(0, (f[s.id] ?? 0) - n) }));
    if (after) setToast({ text: t('added', { name: sizeLabel(s), n, count: after.stock }), undo: { variantId: s.id, moved: n } });
  };

  const tapPlus = (s: Size) => {
    if (product.hasExpiry) {
      setPanel({ id: s.id, mode: 'dated', qty: 1, dates: [blankDate()] });
      return;
    }
    setPanel(null);
    setToast(null);
    setPending((p) => ({ ...p, [s.id]: (p[s.id] ?? 0) + 1 }));
    if (timers.current[s.id]) clearTimeout(timers.current[s.id]);
    timers.current[s.id] = setTimeout(() => void flushAdd(s), GATHER_MS);
  };

  /** After a save closes the row's panel, the reader's place is the row's count, not the top of the page (code review). */
  const backToRow = (s: Size) => setTimeout(() => document.getElementById(`pss-count-${s.id}`)?.focus(), 0);

  const remove = async (s: Size, kind: SizeRemoveKind, qty: number) => {
    const n = clampRemove(qty, s.stock);
    const after = await send(s, removeBody(s.id, kind, n, newRequestKey()));
    if (!after) return;
    setPanel(null);
    setToast({ text: t('removed', { name: sizeLabel(s), n, count: after.stock }), undo: { variantId: s.id, moved: -n } });
    backToRow(s);
  };

  const recount = async (s: Size, text: string) => {
    const n = readCount(text);
    if (n === null || n === s.stock) return;
    const after = await send(s, countBody(s.id, n, newRequestKey()));
    if (!after) return;
    setPanel(null);
    setToast({ text: t('counted', { name: sizeLabel(s), count: after.stock }) });
    backToRow(s);
  };

  const addDated = async (s: Size, qty: number, dates: DateDraft[]) => {
    const read = readDates({ dates }, qty, businessToday(session?.timezone));
    if (!read.ok) {
      // Code review, 26 Dec 2026 — a missing or past date did nothing and said nothing.
      setError({ id: s.id, text: td(read.problem) });
      return;
    }
    setError((e) => (e?.id === s.id ? null : e));
    const after = await send(s, addBody(s.id, qty, newRequestKey(), read.batches ?? undefined));
    if (!after) return;
    setPanel(null);
    setToast({ text: t('added', { name: sizeLabel(s), n: qty, count: after.stock }) });
    backToRow(s);
  };

  const undo = async () => {
    const u = toast?.undo;
    const s = u && sizes?.find((x) => x.id === u.variantId);
    if (!u || !s) return;
    setToast(null);
    const after = await send(s, undoBody(s.id, u.moved, t('undoNote'), newRequestKey()));
    if (after) setToast({ text: t('undone', { name: sizeLabel(s), count: after.stock }) });
  };

  if (loadFailed) {
    return (
      <div className="pss" role="alert">
        <p className="pss-msg">{t('loadFailed')}</p>
        <button type="button" className="btn btn-ghost" onClick={() => void load()}>
          {t('retry')}
        </button>
      </div>
    );
  }
  if (sizes === null) {
    return (
      <ul className="pss-rows" aria-busy="true" aria-label={t('loading')}>
        {[0, 1, 2].map((i) => (
          <li key={i} className="pss-row pss-skel hm-skeleton" />
        ))}
      </ul>
    );
  }
  if (sizes.length === 0) return <p className="pss-msg">{t('none')}</p>;

  const waiting = (id: string) => (pending[id] ?? 0) + (flying[id] ?? 0);
  const total = sizes.reduce((n, s) => n + Math.max(shownCount(s, waiting(s.id)), 0), 0);
  return (
    <div className="pss">
      <div className="pss-head">
        <h3 className="pss-title">{t('title')}</h3>
        <span className="pss-total" aria-live="polite">
          {t('total', { count: total })}
        </span>
      </div>
      <ul className="pss-rows">
        {sizes.map((s) => {
          const n = shownCount(s, waiting(s.id));
          const tone = sizeTone(n - notForSale(s), product.lowStockAt);
          const why = tone === 'ok' ? '' : notForSaleWords(s, tp);
          // "3 out of stock" reads as nonsense when the 3 are there and expired: the reason stands in its place.
          const state = tone === 'out' ? (why && n > 0 ? why : t('out')) : tone === 'low' ? [t('low'), why].filter(Boolean).join(' · ') : t('left');
          const name = nameOf(s);
          const open = panel?.id === s.id ? panel : null;
          const rowBusy = busy[s.id] === true;
          // Code review — a recount or a take-off while + taps are still out would count those taps twice.
          const tapsOut = waiting(s.id) > 0;
          return (
            <li key={s.id} className={`pss-row is-${tone}${open ? ' is-open' : ''}`}>
              <div className="pss-line">
                <span className="pss-size">{sizeLabel(s)}</span>
                {writable ? (
                  <button
                    type="button"
                    id={`pss-count-${s.id}`}
                    className="pss-count"
                    aria-label={t('countOf', { name, n })}
                    aria-expanded={open?.mode === 'count'}
                    disabled={tapsOut || rowBusy}
                    onClick={() => setPanel(open?.mode === 'count' ? null : { id: s.id, mode: 'count', text: String(Math.max(n, 0)) })}
                  >
                    <strong>{n}</strong>
                    <span>{state}</span>
                  </button>
                ) : (
                  <span className="pss-count">
                    <strong>{n}</strong>
                    <span>{state}</span>
                  </span>
                )}
                {writable ? (
                  <span className="pss-step" role="group" aria-label={name}>
                    <button
                      type="button"
                      className="pss-btn"
                      aria-label={t('less', { name })}
                      aria-expanded={open?.mode === 'remove'}
                      disabled={n <= 0 || rowBusy || tapsOut}
                      onClick={() => setPanel(open?.mode === 'remove' ? null : { id: s.id, mode: 'remove', qty: 1 })}
                    >
                      <IconMinus />
                    </button>
                    <button type="button" className="pss-btn is-plus" aria-label={t('more', { name })} disabled={rowBusy && !tapsOut} onClick={() => tapPlus(s)}>
                      <IconPlus />
                    </button>
                  </span>
                ) : null}
              </div>

              {open?.mode === 'remove' ? (
                <div className="pss-panel">
                  <div className="pss-qty">
                    <span>{t('howMany')}</span>
                    <span className="pss-step">
                      <button
                        type="button"
                        className="pss-btn"
                        aria-label={t('removeLess')}
                        disabled={open.qty <= 1}
                        onClick={() => setPanel({ ...open, qty: clampRemove(open.qty - 1, s.stock) })}
                      >
                        <IconMinus />
                      </button>
                      <strong aria-live="polite">{open.qty}</strong>
                      <button
                        type="button"
                        className="pss-btn"
                        aria-label={t('removeMore')}
                        disabled={open.qty >= s.stock}
                        onClick={() => setPanel({ ...open, qty: clampRemove(open.qty + 1, s.stock) })}
                      >
                        <IconPlus />
                      </button>
                    </span>
                  </div>
                  <p className="pss-why">{t('why')}</p>
                  <div className="pss-reasons">
                    {SIZE_REMOVE_KINDS.map((k) => (
                      <button key={k} type="button" className="btn btn-ghost pss-reason" disabled={rowBusy} onClick={() => void remove(s, k, open.qty)}>
                        {k === 'adjusted' ? t('countWrong') : tk(k)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : open?.mode === 'count' ? (
                <form
                  className="pss-panel pss-recount"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void recount(s, open.text);
                  }}
                >
                  <label className="pss-field">
                    <span>{t('countIs')}</span>
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      // The reader just asked to type the count (code review: focus stayed on the button) — but never raise
                      // a phone's keyboard by itself (the house rule: autoFocusField decides).
                      autoFocus={autoFocusField()}
                      value={open.text}
                      onChange={(e) => setPanel({ ...open, text: e.target.value })}
                      aria-invalid={open.text.trim() !== '' && readCount(open.text) === null}
                    />
                  </label>
                  {open.text.trim() !== '' && readCount(open.text) === null ? <p className="pss-err">{t('wholeOnly')}</p> : null}
                  <div className="pss-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => setPanel(null)}>
                      {t('cancel')}
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={rowBusy || readCount(open.text) === null || readCount(open.text) === s.stock}>
                      {t('saveCount')}
                    </button>
                  </div>
                </form>
              ) : open?.mode === 'dated' ? (
                <div className="pss-panel">
                  <p className="pss-why">{t('datedNote')}</p>
                  <div className="pss-qty">
                    <span>{t('howManyCame')}</span>
                    <span className="pss-step">
                      <button type="button" className="pss-btn" aria-label={t('removeLess')} disabled={open.qty <= 1} onClick={() => setPanel({ ...open, qty: open.qty - 1 })}>
                        <IconMinus />
                      </button>
                      <strong aria-live="polite">{open.qty}</strong>
                      <button type="button" className="pss-btn" aria-label={t('removeMore')} onClick={() => setPanel({ ...open, qty: open.qty + 1 })}>
                        <IconPlus />
                      </button>
                    </span>
                  </div>
                  <ReceiveDates
                    dates={open.dates.map((d, i) => (i === 0 && open.dates.length === 1 ? { ...d, qty: String(open.qty) } : d))}
                    onChange={(dates) => setPanel({ ...open, dates })}
                    who={name}
                    bad={error?.id === s.id}
                  />
                  <div className="pss-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => setPanel(null)}>
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={rowBusy}
                      onClick={() => void addDated(s, open.qty, open.dates.length === 1 ? [{ ...open.dates[0]!, qty: String(open.qty) }] : open.dates)}
                    >
                      {t('addN', { n: open.qty })}
                    </button>
                  </div>
                </div>
              ) : null}

              {error?.id === s.id ? (
                <p className="pss-err" role="alert">
                  {error.text}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {toast ? (
        <div className="pss-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo ? (
            <button type="button" className="pss-undo" disabled={toast.undo ? busy[toast.undo.variantId] === true : false} onClick={() => void undo()}>
              {t('undo')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
