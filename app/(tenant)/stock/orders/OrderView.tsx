'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppLink from '../../../shared/AppLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SearchClear } from '../../components/SearchClear';
import { useSession, useWritable } from '../../components/SessionProvider';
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
import { OrderState } from './ShopOrders';
import { autoFocusField } from '../../../shared/a11y/soft-keyboard';

/** The API's ceiling: ₹10,00,000 a piece, in paise. */
const MAX_PRICE_MINOR = 100_000_000;

type DraftLine = {
  key: string;
  id?: string;
  productId: string;
  variantId: string | null;
  name: string;
  sizeLabel: string | null;
  qty: string;
  price: string;
  stillSold: boolean;
};

let nextKey = 0;
const draftOf = (o: SupplierOrderDetail): DraftLine[] =>
  o.lines
    .filter((l) => l.productId !== null)
    .map((l) => ({
      key: `l${++nextKey}`,
      id: l.id,
      productId: l.productId!,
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
 */
export function OrderView({ id }: { id: string }) {
  const t = useTranslations('buying.orders');
  const locale = useLocale();
  const session = useSession();
  const writable = useWritable();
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

  const seesPrice = useMemo(() => !order || order.lines.length === 0 || order.lines.some((l) => 'priceMinor' in l), [order]);
  const original = useMemo(() => (order ? draftOf(order) : []), [order]);
  const dirty = order !== null && (!sameDraft(lines, original) || note.trim() !== (order.note ?? ''));
  const editable = writable && order !== null && (order.state === 'draft' || order.state === 'sent');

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
      body.push({ ...(l.id ? { id: l.id } : {}), productId: l.productId, variantId: l.variantId, qty, ...(seesPrice ? { priceMinor } : {}) });
    }
    requestKey.current ??= newRequestKey();
    setBusy(true);
    try {
      adopt((await api.saveSupplierOrder(order.id, { note: note.trim() || null, lines: body, idempotencyKey: requestKey.current })).order);
      setNotice(t('saved'));
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : t('saveFailed'));
      if (err instanceof ApiError && err.status < 500) requestKey.current = null;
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
    } finally {
      setConfirmCancel(false);
      setBusy(false);
    }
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

      {order.changedSinceSent ? (
        <p className="sor-notice" data-tone="warn" role="status">
          {t('sendAgain')}
        </p>
      ) : null}
      {order.supplierArchived ? <p className="sor-notice" data-tone="warn">{t('supplierGone', { supplier: order.supplierName })}</p> : null}
      {!editable && order.state !== 'draft' && order.state !== 'sent' ? <p className="sor-notice">{t('closed')}</p> : null}

      <ul className="ks-list" aria-label={t('lines')}>
        {lines.map((l) => (
          <li key={l.key} className="ks-row sor-line">
            <span className="sor-line-name">
              <span className="ks-name">
                {l.name}
                {l.sizeLabel ? <span className="ks-meta">{l.sizeLabel}</span> : null}
              </span>
              {l.stillSold ? null : <span className="sor-gone">{t('noLongerSold')}</span>}
            </span>
            {editable ? (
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
              <span className="ks-meta">
                {t('qty')}: {l.qty}
              </span>
            )}
          </li>
        ))}
      </ul>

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
