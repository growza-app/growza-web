'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SearchClear } from '../../components/SearchClear';
import { useSeesCost, useSession, useWritable } from '../../components/SessionProvider';
import { IconTrash } from '../../components/icons';
import { api, ApiError } from '../../lib/api';
import type { Product, SupplierOrderDetail } from '../../lib/api-types';
import { copyToClipboard } from '../../lib/copy-to-clipboard';
import { formatDate } from '../../lib/format';
import { parseRupees, rupeesText } from '../../lib/kitchen-units';
import { newRequestKey } from '../../lib/request-key';
import { sizeLabel } from '../../lib/till-sizes';
import { waLink } from '../../inventory/buy-list';
import { orderQty, orderText, printPages } from './order-text';
import { DeliverySheet } from '../deliveries/DeliverySheet';
import { stillOf } from '../deliveries/delivery-draft';
import { billDay } from '../deliveries/ShopDeliveries';
import { doneSummary, goneLine, mayReopenOrder, mayWriteOrders, orderMoved, settleKey } from './receipt-words';
import { OrderState } from './ShopOrders';
import { autoFocusField } from '../../../shared/a11y/soft-keyboard';

/** The API's ceiling: ₹10,00,000 a piece, in paise. */
const MAX_PRICE_MINOR = 100_000_000;

type DraftLine = {
  key: string;
  id?: string;
  /** Null = the product was deleted since the order was made: shown, never sent back as an edit (fix pass). */
  productId: string | null;
  variantId: string | null;
  name: string;
  sizeLabel: string | null;
  qty: string;
  price: string;
  stillSold: boolean;
};

let nextKey = 0;
const draftOf = (o: SupplierOrderDetail): DraftLine[] =>
  // Fix pass — a line whose product was deleted is KEPT on the page (it used to vanish, and a Save then took it off the order unsaid).
  o.lines.map((l) => ({
    key: `l${++nextKey}`,
    id: l.id,
    productId: l.productId,
    variantId: l.variantId,
    name: l.name,
    sizeLabel: l.sizeLabel,
    qty: String(l.qty),
    price: typeof l.priceMinor === 'number' ? rupeesText(l.priceMinor) : '',
    stillSold: l.stillSold,
  }));
const sameDraft = (a: DraftLine[], b: DraftLine[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.qty.trim() === b[i]!.qty.trim() && x.price.trim() === b[i]!.price.trim());

/**
 * Jira GRW-778 — one order's own page: the supplier, its state ("Sent 5 Dec" / "Not sent yet"), its lines to edit (how many, the
 * price expected, add or take off, a note), and at the bottom (UX-02) "Send on WhatsApp", "Copy text" and "Print". Send opens a
 * manual `wa.me` link to the supplier's phone (the kitchen's own `waLink`); nothing is sent by Growza. After any of the three the
 * page asks "Did you send it?", and only "I sent it" marks the order Sent (Error Handling: WhatsApp Web, or no WhatsApp at all).
 * A supplier with no phone gets Copy text and Print only (BR-02). A sent order that is changed says "Send again" (BR-04).
 *
 * Jira GRW-779 — and receiving against it: "Stock came in" opens the delivery sheet filled with what is still to come; each line
 * reads "Ordered 20 · came 12 · 8 still to come" (an extra "+2"), items that came but were not asked for are listed "Not on the
 * order", and the deliveries made from it link to their own pages. After a save with something short the page asks "Wait for the
 * rest" or "Close — the rest won't come"; a Done order reads what came and what did not, and the owner may open it again once.
 */
export function OrderView({ id }: { id: string }) {
  const t = useTranslations('buying.orders');
  const tr = useTranslations('buying.receive');
  const tDel = useTranslations('buying.deliveries');
  const locale = useLocale();
  const session = useSession();
  const canWrite = useWritable();
  const seesCostHere = useSeesCost();
  // QA fix pass 2 (#4) — no Edit, Send, Cancel, Close or Re-open for a role that is not sent the cost (the API says 403 to each).
  const writable = mayWriteOrders(canWrite, seesCostHere);
  const tz = session?.timezone ?? 'Asia/Kolkata';
  const [order, setOrder] = useState<SupplierOrderDetail | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'missing' | 'ready'>('loading');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [finding, setFinding] = useState(false);
  const [find, setFind] = useState('');
  const [products, setProducts] = useState<Product[] | null>(null);
  const [picked, setPicked] = useState<Product | null>(null);
  const requestKey = useRef<string | null>(null);
  // Jira GRW-779 — receiving.
  const [receiving, setReceiving] = useState(false);
  const [askRest, setAskRest] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const actionKey = useRef<{ what: 'close' | 'reopen'; key: string } | null>(null);

  const adopt = useCallback((o: SupplierOrderDetail) => {
    setOrder(o);
    setLines(draftOf(o));
    setNote(o.note ?? '');
    requestKey.current = null;
  }, []);

  const load = useCallback(async () => {
    setState('loading');
    try {
      adopt((await api.supplierOrder(id)).order);
      setState('ready');
    } catch (err) {
      setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    }
  }, [id, adopt]);
  useEffect(() => {
    void load();
  }, [load]);
  /**
   * QA round 3 (#9) — a refusal because the order moved on another phone (cancelled, closed, some came, sent): the page reads the order
   * again beside the refusal, so its state and buttons are the ones that work now. Never the skeleton, never what was typed over a
   * state that no longer takes it.
   */
  const showLatest = useCallback(async () => {
    try {
      adopt((await api.supplierOrder(id)).order);
    } catch {
      // The refusal stays on screen; the next tap or a reload reads it again.
    }
  }, [id, adopt]);
  const refusedFor = (err: unknown): boolean => err instanceof ApiError && orderMoved(err.status);

  // Products to add from: this order's branch, loaded when "Add an item" is first opened.
  useEffect(() => {
    if (!finding || products !== null || !order) return;
    let live = true;
    api
      .products(order.locationId)
      .then((p) => live && setProducts(p.filter((x) => x.active)))
      .catch(() => live && setProducts([]));
    return () => {
      live = false;
    };
  }, [finding, products, order]);

  // Fix pass (D16) — Re-open is the owner's and a manager's.
  const mayReopen = mayReopenOrder(session?.role, session?.areas?.pages);
  const seesPrice = useMemo(() => !order || order.lines.length === 0 || order.lines.some((l) => 'priceMinor' in l), [order]);
  const original = useMemo(() => (order ? draftOf(order) : []), [order]);
  const dirty = order !== null && (!sameDraft(lines, original) || note.trim() !== (order.note ?? ''));
  const editable = writable && order !== null && (order.state === 'draft' || order.state === 'sent');
  // Jira GRW-779 — stock comes in against a draft, a sent or a part-came order; the sheet needs the prices (D9: hidden from a role
  // that is not sent the cost).
  const receivable = writable && seesPrice && order !== null && (order.state === 'draft' || order.state === 'sent' || order.state === 'part');

  const back = (
    <AppLink className="ks-quiet-link inv-back" href="/stock/orders">
      ← {t('title')}
    </AppLink>
  );
  if (state === 'loading')
    return (
      <div className="ks-body dlv-page">
        {back}
        <ul className="ks-list" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="ks-row ks-skel" aria-hidden="true" />
          ))}
        </ul>
      </div>
    );
  if (state !== 'ready' || !order)
    return (
      <div className="ks-body dlv-page">
        {back}
        <div role="alert" className="ks-state ks-state-error">
          <p>{state === 'missing' ? t('notFound') : t('loadFailed')}</p>
          {state === 'failed' ? (
            <button type="button" className="btn btn-ghost" onClick={() => void load()}>
              {t('retry')}
            </button>
          ) : null}
        </div>
      </div>
    );

  const words = {
    heading: (n: number) => t('messageHeading', { n }),
    size: (size: string) => t('messageSize', { size }),
    note: (n: string) => t('messageNote', { note: n }),
  };
  const today = formatDate(new Date(), tz, locale);
  const head = { business: session?.businessName ?? '', branch: order.branchName, date: today };
  const text = orderText(head, order, words);
  const phone = order.supplierPhone;

  const findQ = find.trim().toLowerCase();
  const results = products && findQ ? products.filter((p) => p.name.toLowerCase().includes(findQ) || p.barcode === find.trim() || p.sku?.toLowerCase() === findQ).slice(0, 8) : [];
  const has = (productId: string, variantId: string | null) => lines.some((l) => l.productId === productId && l.variantId === variantId);
  const addLine = (p: Product, variantId: string | null) => {
    if (has(p.id, variantId)) {
      setNotice(t('onOrder'));
      return;
    }
    const size = variantId ? p.sizes?.find((s) => s.id === variantId) : undefined;
    const cost = size?.costMinor ?? p.costMinor;
    setLines((ls) => [
      ...ls,
      {
        key: `l${++nextKey}`,
        productId: p.id,
        variantId,
        name: p.name,
        sizeLabel: size ? sizeLabel(size) : null,
        qty: '1',
        price: seesPrice && cost ? rupeesText(Number(cost)) : '',
        stillSold: true,
      },
    ]);
    setPicked(null);
    setFind('');
    setNotice(null);
  };

  const save = async () => {
    setError(null);
    if (lines.length === 0) return setError(t('needLine'));
    // Fix pass — the API cannot keep a line whose product is gone, and dropping it silently changes what was asked for: say so.
    const gone = goneLine(lines);
    if (gone) return setError(t('goneLine', { name: gone }));
    const body = [];
    for (const l of lines) {
      const qty = orderQty(l.qty);
      if (qty === null) return setError(`${l.name}${l.sizeLabel ? ` · ${l.sizeLabel}` : ''}: ${t('badQty')}`);
      let priceMinor: number | null | undefined;
      if (seesPrice) {
        priceMinor = l.price.trim() === '' ? null : parseRupees(l.price);
        if (priceMinor === null && l.price.trim() !== '') return setError(t('badPrice'));
        if (priceMinor !== null && priceMinor > MAX_PRICE_MINOR) return setError(t('badPrice'));
      }
      body.push({ ...(l.id ? { id: l.id } : {}), productId: l.productId!, variantId: l.variantId, qty, ...(seesPrice ? { priceMinor } : {}) });
    }
    requestKey.current ??= newRequestKey();
    setBusy(true);
    try {
      adopt((await api.saveSupplierOrder(order.id, { note: note.trim() || null, lines: body, idempotencyKey: requestKey.current })).order);
      setNotice(t('saved'));
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('saveFailed'));
      if (err instanceof ApiError && err.status < 500) requestKey.current = null;
      if (refusedFor(err)) void showLatest();
    } finally {
      setBusy(false);
    }
  };

  const markSent = async () => {
    setBusy(true);
    setError(null);
    try {
      adopt((await api.markSupplierOrderSent(order.id)).order);
      setAsking(false);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('markFailed'));
      if (refusedFor(err)) {
        setAsking(false);
        void showLatest();
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      adopt((await api.cancelSupplierOrder(order.id)).order);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('saveFailed'));
      if (refusedFor(err)) void showLatest();
    } finally {
      setConfirmCancel(false);
      setBusy(false);
    }
  };

  /** Close (the rest won't come) or open again: one request id per confirmed tap, kept for a retry after a dropped answer. */
  const settle = async (what: 'close' | 'reopen') => {
    const slot = settleKey(actionKey.current, what, newRequestKey);
    actionKey.current = slot;
    setBusy(true);
    setError(null);
    try {
      const next = (what === 'close' ? await api.closeSupplierOrder(order.id, slot.key) : await api.reopenSupplierOrder(order.id, slot.key)).order;
      adopt(next);
      actionKey.current = null;
      setAskRest(false);
      setNotice(what === 'close' ? tr('closed') : null);
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) actionKey.current = null;
      setError(err instanceof ApiError && err.status < 500 ? err.message : tr('actionFailed'));
      if (refusedFor(err)) {
        setAskRest(false);
        void showLatest();
      }
    } finally {
      setConfirmClose(false);
      setConfirmReopen(false);
      setBusy(false);
    }
  };

  const received = async (next: SupplierOrderDetail | null | undefined) => {
    setReceiving(false);
    const now = next ?? (await api.supplierOrder(order.id).then((r) => r.order).catch(() => null));
    if (!now) return void load();
    adopt(now);
    // Done: the status line says it ("Everything came…" or what came and what did not).
    if (now.state === 'part') setAskRest(true);
    setNotice(null);
  };

  const copy = async () => {
    const ok = await copyToClipboard(text);
    setNotice(ok ? t('copied') : t('copyFailed'));
    if (ok) setAsking(true);
  };
  const print = () => {
    window.print();
    setAsking(true);
  };

  const pages = printPages(order.lines);
  const pieces = order.lines.reduce((n, l) => n + l.qty, 0);

  return (
    <div className="ks-body dlv-page">
      {back}
      <section className="dlv-head" aria-label={t('heading', { n: order.number })}>
        <div className="sor-head">
          <h2 className="dlv-who">
            {t('heading', { n: order.number })} · {order.supplierName}
          </h2>
          <OrderState state={order.state} />
        </div>
        <p className="ks-meta">
          {[order.branchName, order.sentAt ? t('sentAt', { when: formatDate(order.sentAt, tz, locale) }) : order.state === 'draft' ? t('notSent') : null, order.createdBy ? t('madeBy', { name: order.createdBy }) : null]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </section>

      {/* Jira GRW-779 — where the order stands: "Part came — 8 still to come", "Nothing has come yet", or what came of a Done one. */}
      {order.state === 'part' ? (
        <p className="sor-notice rcv-status" role="status">
          {tr('partCame', { n: order.stillToCome })}
        </p>
      ) : order.state === 'sent' && !order.hasDelivery ? (
        <p className="ks-hint rcv-status">{tr('nothingYet')}</p>
      ) : order.state === 'done' ? (
        <p className="sor-notice rcv-status" role="status">
          {doneSummary(order, tr) || tr('doneAll', { n: order.number })}
        </p>
      ) : null}

      {order.changedSinceSent ? (
        <p className="sor-notice" data-tone="warn" role="status">
          {t('sendAgain')}
        </p>
      ) : null}
      {order.supplierArchived ? <p className="sor-notice" data-tone="warn">{t('supplierGone', { supplier: order.supplierName })}</p> : null}
      {!editable && order.state === 'cancelled' ? <p className="sor-notice">{t('closed')}</p> : null}

      <ul className="ks-list" aria-label={t('lines')}>
        {lines.map((l) => (
          <li key={l.key} className="ks-row sor-line">
            <span className="sor-line-name">
              <span className="ks-name">
                {l.name}
                {l.sizeLabel ? <span className="ks-meta">{l.sizeLabel}</span> : null}
              </span>
              {l.stillSold ? null : <span className="sor-gone">{t('noLongerSold')}</span>}
              {l.id ? <ReceiptLine order={order} lineId={l.id} /> : null}
            </span>
            {editable && l.productId !== null ? (
              <span className={`sor-line-fields${seesPrice ? '' : ' is-qty-only'}`}>
                <label className="prd-field">
                  <span className="prd-field-label">{t('qty')}</span>
                  <input
                    className="prd-input"
                    inputMode="numeric"
                    autoComplete="off"
                    value={l.qty}
                    aria-invalid={orderQty(l.qty) === null || undefined}
                    onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: e.target.value.replace(/[^\d]/g, '') } : x)))}
                  />
                </label>
                {seesPrice ? (
                  <label className="prd-field">
                    <span className="prd-field-label">{t('price')}</span>
                    <input
                      className="prd-input"
                      inputMode="decimal"
                      autoComplete="off"
                      value={l.price}
                      onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, price: e.target.value } : x)))}
                    />
                  </label>
                ) : null}
                <button type="button" className="sor-remove" aria-label={t('remove', { name: l.sizeLabel ? `${l.name} ${l.sizeLabel}` : l.name })} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                  <IconTrash />
                </button>
              </span>
            ) : (
              <span className="sor-line-fields is-qty-only">
                <span className="ks-meta">
                  {t('qty')}: {l.qty}
                </span>
                {editable ? (
                  <button type="button" className="sor-remove" aria-label={t('remove', { name: l.sizeLabel ? `${l.name} ${l.sizeLabel}` : l.name })} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    <IconTrash />
                  </button>
                ) : null}
              </span>
            )}
          </li>
        ))}
      </ul>

      {order.extras && order.extras.length > 0 ? (
        <section className="rcv-extras" aria-label={tr('notOnOrder')}>
          <h3 className="ks-meta rcv-subhead">{tr('notOnOrder')}</h3>
          <ul className="ks-list">
            {order.extras.map((e) => (
              <li key={`${e.productId}|${e.variantId ?? ''}`} className="ks-row sor-line">
                <span className="ks-name">
                  {e.name}
                  {e.sizeLabel ? <span className="ks-meta">{e.sizeLabel}</span> : null}
                </span>
                <span className="ks-meta">{tr('extraCame', { n: e.came })}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {order.deliveries && order.deliveries.length > 0 ? (
        <section className="rcv-deliveries" aria-label={tr('deliveries')}>
          <h3 className="ks-meta rcv-subhead">{tr('deliveries')}</h3>
          <ul className="ks-list">
            {order.deliveries.map((d) => {
              const date = billDay(d.boughtOn, locale);
              return (
                <li key={d.id}>
                  <AppLink className="ks-row ks-row-btn rcv-delivery" href={`/stock/deliveries/${d.id}`} aria-label={tr('openDelivery', { date })}>
                    <span className="ks-name">{tr('deliveryRow', { date, pieces: d.units })}</span>
                    {d.billNo ? <span className="ks-meta">{tr('deliveryBill', { bill: d.billNo })}</span> : null}
                  </AppLink>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Jira GRW-779 — after a delivery with something short: wait for the rest, or close the order. */}
      {askRest && order.state === 'part' ? (
        <div className="sor-ask" role="group" aria-label={tr('askTitle', { n: order.stillToCome })}>
          <p>{tr('askTitle', { n: order.stillToCome })}</p>
          <div className="sor-send">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAskRest(false)}>
              {tr('wait')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmClose(true)}>
              {tr('close')}
            </button>
          </div>
        </div>
      ) : null}

      {(receivable || (writable && order.state === 'done' && mayReopen && !order.reopenedAt)) && !dirty ? (
        <div className="sor-send rcv-actions">
          {receivable ? (
            <button type="button" className="btn btn-primary sor-send-main" disabled={busy} onClick={() => setReceiving(true)}>
              {tr('stockCameIn')}
            </button>
          ) : null}
          {writable && order.state === 'part' && !askRest ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmClose(true)}>
              {tr('close')}
            </button>
          ) : null}
          {writable && order.state === 'done' && mayReopen && !order.reopenedAt ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmReopen(true)}>
              {tr('reopen')}
            </button>
          ) : null}
        </div>
      ) : null}
      {order.state === 'done' && order.reopenedAt ? <p className="ks-hint">{tr('reopenedOnce')}</p> : null}

      {editable ? (
        <div className="sor-find">
          {finding ? (
            <>
              <label className="search-wrap sup-search">
                <input
                  type="search"
                  className="search-input search-input-bare ks-search"
                  placeholder={t('findPh')}
                  aria-label={t('addItem')}
                  autoFocus={autoFocusField()}
                  value={find}
                  onChange={(e) => {
                    setFind(e.target.value);
                    setPicked(null);
                  }}
                />
                <SearchClear value={find} onClear={() => setFind('')} />
              </label>
              {picked ? (
                <div role="group" aria-label={t('pickSize', { name: picked.name })}>
                  <p className="ks-hint">{t('pickSize', { name: picked.name })}</p>
                  <div className="sor-sizes">
                    {(picked.sizes ?? []).map((s) => (
                      <button key={s.id} type="button" className="btn btn-ghost" onClick={() => addLine(picked, s.id)}>
                        {sizeLabel(s)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : findQ && products !== null && results.length === 0 ? (
                <p className="ks-hint">{t('noProduct')}</p>
              ) : (
                <ul className="sor-results">
                  {results.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="btn btn-ghost" onClick={() => (p.sizes && p.sizes.length > 0 ? setPicked(p) : addLine(p, null))}>
                        {p.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setFinding(true)}>
              + {t('addItem')}
            </button>
          )}
          <label className="prd-field">
            <span className="prd-field-label">{t('note')}</span>
            <input className="prd-input sor-note" maxLength={200} placeholder={t('notePh')} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
      ) : order.note ? (
        <p className="ks-meta">{words.note(order.note)}</p>
      ) : null}

      {notice ? (
        <p className="ks-hint" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="sheet-foot sheet-foot-error">
          {error}
        </div>
      ) : null}

      {editable && dirty ? (
        <div className="sor-send">
          <button type="button" className="btn btn-primary sor-send-main" disabled={busy} onClick={() => void save()}>
            {busy ? t('saving') : t('save')}
          </button>
          <p className="ks-hint">{t('saveFirst')}</p>
        </div>
      ) : editable ? (
        <>
          <label className="prd-field">
            <span className="prd-field-label">{t('preview')}</span>
            <textarea className="prd-input sor-message" readOnly rows={Math.min(12, text.split('\n').length + 1)} value={text} />
          </label>
          {phone ? null : <p className="ks-hint">{t('noPhone', { supplier: order.supplierName })}</p>}
          {asking ? (
            <div className="sor-ask" role="group" aria-label={t('didSend', { supplier: order.supplierName })}>
              <p>{t('didSend', { supplier: order.supplierName })}</p>
              <div className="sor-send">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void markSent()}>
                  {t('iSent')}
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setAsking(false)}>
                  {t('notYet')}
                </button>
              </div>
            </div>
          ) : null}
          <div className="sor-send">
            {phone ? (
              <a className="btn btn-primary sor-send-main" href={waLink(text, phone)} target="_blank" rel="noreferrer" onClick={() => setAsking(true)}>
                {t('send')}
              </a>
            ) : null}
            <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
              {t('copy')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={print}>
              {t('print')}
            </button>
            <button type="button" className="btn btn-ghost btn-danger" disabled={busy || order.hasDelivery} onClick={() => setConfirmCancel(true)}>
              {t('cancel')}
            </button>
          </div>
        </>
      ) : null}

      {confirmClose ? (
        <ConfirmDialog
          title={tr('closeTitle', { n: order.number })}
          body={tr('closeBody', { n: order.stillToCome })}
          confirmLabel={tr('closeYes')}
          cancelLabel={tr('closeKeep')}
          busy={busy}
          onConfirm={() => void settle('close')}
          onCancel={() => setConfirmClose(false)}
        />
      ) : null}
      {confirmReopen ? (
        <ConfirmDialog
          title={tr('reopenTitle', { n: order.number })}
          body={tr('reopenBody')}
          confirmLabel={tr('reopenYes')}
          cancelLabel={tr('reopenKeep')}
          busy={busy}
          onConfirm={() => void settle('reopen')}
          onCancel={() => setConfirmReopen(false)}
        />
      ) : null}
      {receiving ? (
        <DeliverySheet
          branchId={order.locationId}
          delivery={null}
          order={order}
          onClose={() => setReceiving(false)}
          onSaved={(_saved, outcome) => {
            void received(outcome.order);
            // Owner, 2026-12-27 — sell prices chosen on the delivery that did not change.
            if (outcome.pricesFailed) setError(tDel('pricesFailed', { n: outcome.pricesFailed }));
          }}
          onOrderClosed={(text) => {
            setReceiving(false);
            setNotice(null);
            setError(text);
            void showLatest();
          }}
        />
      ) : null}

      {confirmCancel ? (
        <ConfirmDialog
          tone="danger"
          title={t('cancelTitle', { n: order.number })}
          body={t('cancelBody', { supplier: order.supplierName })}
          confirmLabel={t('cancelYes')}
          cancelLabel={t('cancelKeep')}
          busy={busy}
          onConfirm={() => void cancel()}
          onCancel={() => setConfirmCancel(false)}
        />
      ) : null}

      {/* FR-04 — the printed order: the same content as the message, 40 lines a page, no price (BR-05). */}
      <style>
        {/* i18n-ok: CSS for the printer, not words. Here, not in the sheet: an @page there would set every screen's paper. */}
        {'@media print { @page { size: A4; margin: 15mm; } }'}
      </style>
      <div className="sor-print" aria-hidden="true">
        {pages.map((page, i) => (
          <section key={i} className="sor-print-page">
            <h1>
              {head.business} · {words.heading(order.number)}
            </h1>
            <p>
              {order.branchName} · {today}
            </p>
            <p>{t('printTo', { supplier: order.supplierName })}</p>
            <table>
              <thead>
                <tr>
                  <th>{t('printItem')}</th>
                  <th>{t('printSize')}</th>
                  <th className="sor-print-qty">{t('printQty')}</th>
                </tr>
              </thead>
              <tbody>
                {page.map((l) => (
                  <tr key={l.id}>
                    <td>{l.name}</td>
                    <td>{l.sizeLabel ?? ''}</td>
                    <td className="sor-print-qty">{l.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {i === pages.length - 1 ? (
              <>
                <p>{t('printTotal', { pieces })}</p>
                {order.note ? <p>{words.note(order.note)}</p> : null}
              </>
            ) : null}
            {pages.length > 1 ? <p>{t('printPage', { page: i + 1, pages: pages.length })}</p> : null}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Jira GRW-779 — what came of one line: "Ordered 20 · came 12 · 8 still to come", an extra "+2", or what did not come of a Done order. */
function ReceiptLine({ order, lineId }: { order: SupplierOrderDetail; lineId: string }) {
  const tr = useTranslations('buying.receive');
  const l = order.lines.find((x) => x.id === lineId);
  if (!l || typeof l.came !== 'number' || (!order.hasDelivery && order.state !== 'done')) return null;
  const still = stillOf(l);
  const extra = Math.max(0, l.came - l.qty);
  return (
    <span className="rcv-line">
      <span className="ks-meta">{still === 0 ? tr('lineAllCame', { ordered: l.qty }) : tr('lineCame', { ordered: l.qty, came: l.came, still })}</span>
      {extra > 0 ? <span className="rcv-pill" data-tone="extra">{tr('extra', { n: extra })}</span> : null}
      {order.state === 'done' && still > 0 ? <span className="rcv-pill" data-tone="short">{tr('didntCome', { n: still })}</span> : null}
    </span>
  );
}
