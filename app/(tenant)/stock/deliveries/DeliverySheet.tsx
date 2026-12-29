'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useBackCloses } from '../../lib/back-closes';
import { ScanBarcodeButton } from '../../components/ScanBarcode';
import { useSession } from '../../components/SessionProvider';
import { IconTrash } from '../../components/icons';
import { ReceiveDates } from '../../components/ReceiveDates';
import { DATE_REFUSALS, type DateDraftProblem } from '../../lib/receive-dates';
import { batchDate } from '../../products/expiry-words';
import { api, ApiError, formatMoney } from '../../lib/api';
import type { DeliveryDetail, DeliveryInput, Product, StockSupplier, SupplierOrderDetail, SupplierPayMode } from '../../lib/api-types';
import { useBarcodeScan } from '../../lib/barcode-scan';
import { focusLater } from '../../lib/focus-later';
import { formatDate } from '../../lib/format';
import { businessToday, parseRupees } from '../../lib/kitchen-units';
import { isStockRepeat, newRequestKey } from '../../lib/request-key';
import { defaultDue, defaultPaid, refusedWords, tillChoice } from '../to-pay/pay-words';
import type { Rounding } from '../prices/price-math';
import { costRows, gstInCostDefault, offeredPrice, offeredPrices, parseMarkup, priceCuts, pricesToSave, pricesToUse, suggestedPrice, pricesForAll } from './landed-cost';
import { addOne, allCame, findCode, groupOf, groupsFromOrder, groupsOf, isAllCame, readDraft, stillOf, withLastPrices, type DraftProblem, type GroupDraft, type SizeDraft } from './delivery-draft';

/**
 * Jira GRW-776 — "Stock came in": who from (or the market), the bill number, the day, the GST, the bill's photo, and the
 * products that came — each with a row per size, how many and the price a piece (filled with this supplier's last price, else
 * the cost). One save raises the count; a double tap saves once (one request id per opened sheet). The photo goes up after
 * the save, so a failed upload never costs the delivery. Opened on a saved delivery, the same sheet corrects it.
 *
 * A scanner adds a piece without a field being focused (UX-09); the camera's Scan button does the same on a phone.
 *
 * Jira GRW-779 — opened from an order (`order`), the same sheet receives against it: the supplier is the order's, each product on
 * the order comes filled with what is still to come and the price expected ("All came" puts that back after a change), a size
 * left at 0 did not come, and items not on the order can be added (BR-02: the shelf is the truth). Another phone receiving the
 * same order meanwhile is answered with the order as it is now, and the sheet fills itself again from it.
 *
 * Jira GRW-783 — a product with "Has an expiry date" asks, under each size that came, the date on the packs and the batch number
 * ("+ another date" splits it). Each date goes into its own batch; the same number and date adds to the batch already there.
 */
export function DeliverySheet({
  branchId,
  delivery,
  order = null,
  onClose,
  onSaved,
  onOrderClosed,
}: {
  branchId: string;
  /** A saved delivery to correct; null for a new one. */
  delivery: DeliveryDetail | null;
  /** Jira GRW-779 — a new delivery received against this order. */
  order?: SupplierOrderDetail | null;
  onClose: () => void;
  /**
   * QA round 3 (#9) — the order was cancelled or closed on another phone while this sheet was open: the page closes the sheet, says
   * why, and reads the order again. Without it the refusal is said in the sheet.
   */
  onOrderClosed?: (text: string) => void;
  /**
   * Saved. `photoFailed`: the delivery is in, its photo is not. `repeat`: an earlier tap already saved it. `order`: the order it was
   * received against, as it stands after the save (Jira GRW-779).
   */
  onSaved: (saved: DeliveryDetail | null, outcome: { photoFailed: boolean; repeat: boolean; order?: SupplierOrderDetail | null; pricesFailed?: number }) => void;
}) {
  const t = useTranslations('buying.deliveries');
  const tr = useTranslations('buying.receive');
  const td = useTranslations('buying.dates');
  const tp = useTranslations('buying.pay');
  // Jira GRW-779 — the order as last read: replaced when another phone received it first.
  const [against, setAgainst] = useState<SupplierOrderDetail | null>(order);
  const locale = useLocale();
  const timezone = useSession()?.timezone;
  const today = businessToday(timezone);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [suppliers, setSuppliers] = useState<StockSupplier[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [supplierId, setSupplierId] = useState(delivery?.supplierId ?? order?.supplierId ?? '');
  const [boughtOn, setBoughtOn] = useState(delivery?.boughtOn ?? today);
  const [billNo, setBillNo] = useState(delivery?.billNo ?? '');
  const [gst, setGst] = useState(typeof delivery?.gstMinor === 'number' && delivery.gstMinor > 0 ? String(delivery.gstMinor / 100) : '');
  // Owner, 2026-12-27 — landed cost: the transport typed once on the delivery, who was paid it, and whether the GST is a cost.
  const [transport, setTransport] = useState(typeof delivery?.transportMinor === 'number' && delivery.transportMinor > 0 ? String(delivery.transportMinor / 100) : '');
  const [transportOnBill, setTransportOnBill] = useState(delivery?.transportOnBill ?? true);
  /** Null = not touched: a new delivery follows the shop's GST registration; a saved one keeps the rule it was saved under. */
  const [gstInCostChoice, setGstInCostChoice] = useState<boolean | null>(delivery ? (delivery.gstInCost ?? false) : null);
  const [shopGst, setShopGst] = useState<'regular' | 'composition' | 'unregistered' | null>(null);
  /** Code review, 2026-12-27 — the GST registration was asked for and answered (or refused): Save waits for it, so the default holds. */
  const [shopGstRead, setShopGstRead] = useState(false);
  /** The markup box ("Add 40%") and its rounding; the sell prices the owner chose to use, set after the delivery saves. */
  const [markup, setMarkup] = useState('');
  const [rounding, setRounding] = useState<Rounding>('rupee');
  const [newPrices, setNewPrices] = useState<Map<string, number>>(new Map());
  const [groups, setGroups] = useState<GroupDraft[]>([]);
  const [find, setFind] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [dupAt, setDupAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Map<string, DraftProblem>>(new Map());
  const [lineError, setLineError] = useState<{ key: string | null; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);
  const [requestId] = useState(newRequestKey);
  // Jira GRW-780 — "Paid now?" (a new delivery from a supplier) and the bill's due date. Null = not touched: follows the supplier.
  const [paidChoice, setPaidChoice] = useState<'full' | 'part' | 'none' | null>(null);
  const [paidAmount, setPaidAmount] = useState('');
  const [payMode, setPayMode] = useState<SupplierPayMode>('cash');
  /** QA round 3 (#3) — "Paid from the till's cash?" for cash paid now, as on the Pay sheet: ticked to start. */
  const [fromTill, setFromTill] = useState(true);
  const [dueTouched, setDueTouched] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const supplierRef = useRef(supplierId);
  supplierRef.current = supplierId;
  useDialog(sheetRef, { onClose: busy ? undefined : onClose });
  // QA round 3 (#8) — the phone's Back closes the sheet, not the page.
  const { leave } = useBackCloses(busy ? undefined : onClose);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [p, s] = await Promise.all([api.products(branchId), api.suppliers(branchId)]);
        if (!live) return;
        // The shop's GST registration sets whether GST counts in cost by default; not readable (or an older API) = it does not.
        void api
          .settings(branchId)
          .then((x) => live && setShopGst(x.gst?.status ?? null))
          .catch(() => {})
          .finally(() => live && setShopGstRead(true));
        setProducts(p);
        setSuppliers(s.suppliers);
        if (delivery) setGroups(groupsOf(delivery, p));
        else if (order) setGroups(groupsFromOrder(order, p));
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
    // The order is read once, when the sheet opens; a fresher one (another phone) is put in by `save`.
  }, [branchId, delivery]);

  /** FR-04 — this supplier's last price, into every price nobody typed. Asked once per product picked (and again when the supplier changes). */
  const fillLastPrices = async (targets: readonly GroupDraft[], supplier: string) => {
    if (!supplier) return;
    for (const g of targets) {
      try {
        const { prices } = await api.lastDeliveryPrices(branchId, supplier, g.productId);
        if (supplierRef.current !== supplier || prices.length === 0) continue;
        setGroups((gs) => gs.map((x) => (x.key === g.key ? withLastPrices(x, prices) : x)));
      } catch {
        // The cost price stays in the field; the owner types over it if it is wrong.
      }
    }
  };

  const pick = (p: Product) => {
    setFind('');
    const at = groups.find((g) => g.productId === p.id);
    if (at) return focusGroup(at.key);
    const g = groupOf(p);
    setGroups((gs) => [...gs, g]);
    void fillLastPrices([g], supplierId);
    focusGroup(g.key);
  };

  /** The product's first "How many", once drawn — not if the person has moved into another field by then (`focusLater`). */
  const focusGroup = (key: string) => {
    focusLater(() => document.querySelector<HTMLInputElement>(`[data-group="${key}"] input[data-qty]`));
  };

  const onCode = (code: string) => {
    if (!products) return;
    const hit = findCode(products, code);
    if (!hit) return setNote(t('noCode', { code }));
    const isNew = !groups.some((g) => g.productId === hit.product.id);
    const next = addOne(groups, hit.product, hit.variantId);
    setGroups(next);
    setNote(t('scanned', { name: hit.product.name }));
    if (isNew) void fillLastPrices([next[next.length - 1]!], supplierId);
  };
  useBarcodeScan(products !== null && !busy, onCode, { insideDialog: true });

  const changeRow = (key: string, index: number, patch: Partial<SizeDraft>) => {
    setGroups((gs) => gs.map((g) => (g.key === key ? { ...g, sizes: g.sizes.map((s, i) => (i === index ? { ...s, ...patch } : s)) } : g)));
    setShown((m) => {
      if (!m.has(key)) return m;
      const n = new Map(m);
      n.delete(key);
      return n;
    });
    if (lineError?.key === key) setLineError(null);
  };

  const draft = useMemo(() => readDraft(groups, today), [groups, today]);
  const gstMinor = gst.trim() === '' ? null : parseRupees(gst);
  const transportMinor = transport.trim() === '' ? null : parseRupees(transport);
  const gstInCost = gstInCostChoice ?? gstInCostDefault(shopGst);
  // The transport is on the bill (and the Save total) unless it went to someone else; bought from the market, it is what was paid.
  const transportOwed = supplierId && !transportOnBill ? 0 : (transportMinor ?? 0);
  const totalMinor = draft.goodsMinor + (gstMinor ?? 0) + transportOwed;
  const supplier = suppliers?.find((s) => s.id === supplierId) ?? null;
  const paidNow = paidChoice ?? defaultPaid(supplier?.paysInDays);
  // Paying is for whoever may see what it costs (the API drops it for anyone else): their products come without `costMinor`.
  const seesCost = products !== null && products.some((p) => 'costMinor' in p);
  /** Owner, 2026-12-27 — "Cost you paid": one row a product, from the bill as typed so far. */
  const costList = useMemo(
    () => (seesCost && products ? costRows(draft.lines, products, { gstMinor, transportMinor, gstInCost }, new Map(groups.map((g) => [g.productId, g.name]))) : []),
    [seesCost, products, draft.lines, gstMinor, transportMinor, gstInCost, groups],
  );
  /**
   * Bug, 2026-12-29 — a choice the piece cost has gone above (the bill price, GST tick, transport or quantity changed after
   * "Use") is not kept: the row says so and Save sends nothing below cost. Code review, 2026-12-29 — worked out here from the
   * choices as tapped, which only a tap changes: a cost that is high for one keystroke (a half-typed quantity) must not lose
   * the choice, so it is back when the cost is.
   */
  const keptPrices = useMemo(() => pricesToUse(costList, newPrices), [costList, newPrices]);
  /** Owner, 2026-12-27 — the chosen new prices that sell for less than now, and by how much ("Use for all" warns). */
  const cuts = useMemo(() => priceCuts(costList, keptPrices), [costList, keptPrices]);
  const markupPct = parseMarkup(markup);
  const suggestionFor = (costMinor: number) => (markupPct === null ? null : suggestedPrice(costMinor, markupPct, rounding));
  const paidMinor = paidAmount.trim() === '' ? null : parseRupees(paidAmount);
  // QA round 3 (#3, #16) — cash paid now asks whether it came out of the till. Asked on a back-dated bill too: cash from the till
  // left it today, so the API dates that payment today (the drawer and the Payments report agree).
  const till = tillChoice(payMode, fromTill);
  /** The due date shown: what the owner picked, else the supplier's days after the delivery date (a correction keeps its own). */
  const dueShown =
    dueTouched ??
    (delivery?.dueOn && delivery.supplierId === supplierId
      ? delivery.dueOn < boughtOn
        ? boughtOn
        : delivery.dueOn
      : boughtOn
        ? defaultDue(boughtOn, supplier?.paysInDays)
        : '');

  const matches = useMemo(() => {
    const q = find.trim().toLowerCase();
    if (!q || !products) return [];
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.barcode === q || p.sku?.toLowerCase() === q).slice(0, 8);
  }, [find, products]);

  /** A refusal that names a product ("Nike shirt is not on sale…", "5 of these are already sold…") goes under that product. */
  const groupNamed = (name: string | undefined): string | null => {
    if (!name) return null;
    const g = groups.find((x) => x.name === name || name.startsWith(`${x.name} — `));
    return g?.key ?? null;
  };

  /**
   * Owner, 2026-12-27 — the sell prices the owner chose from the markup, set once the delivery is in; how many did not change
   * (said on the page the sheet goes back to; the delivery is saved either way). Code review, 2026-12-27 — only for products still
   * on the bill: one taken off after "Use" is not changed, since nothing on the sheet says it would be.
   */
  const applyPrices = async (): Promise<number> => {
    let failed = 0;
    for (const { productId, priceMinor } of pricesToSave(costList, newPrices)) {
      try {
        await api.updateProduct(productId, { priceMinor });
      } catch {
        failed++;
      }
    }
    return failed;
  };

  const save = async (anyway = false) => {
    if (busy) return;
    setFieldError(null);
    setLineError(null);
    if (groups.length === 0) return setLineError({ key: null, text: against ? tr('nothingCame') : t('needLine') });
    if (draft.problems.size > 0) {
      setShown(new Map(draft.problems));
      focusGroup([...draft.problems.keys()][0]!);
      return;
    }
    if (draft.tooMany) return setLineError({ key: null, text: t('tooMany') });
    // Validations — every line at 0 on an order.
    if (against && draft.lines.length === 0) return setLineError({ key: null, text: tr('nothingCame') });
    if (gstMinor === null && gst.trim() !== '') return setFieldError({ field: 'gstMinor', text: t('badGst') });
    if (transportMinor === null && transport.trim() !== '') return setFieldError({ field: 'transportMinor', text: t('badTransport') });
    if (!boughtOn || boughtOn > today) return setFieldError({ field: 'boughtOn', text: t('futureDate') });
    if (supplierId && dueTouched !== null && (!dueTouched || dueTouched < boughtOn)) return setFieldError({ field: 'dueOn', text: t('dueBeforeBill') });
    const paying = !delivery && supplierId !== '' && seesCost;
    if (paying && paidNow === 'part' && (paidMinor === null || paidMinor <= 0)) return setFieldError({ field: 'paidMinor', text: t('badPaid') });
    const body: DeliveryInput = {
      ...(delivery ? {} : { locationId: branchId }),
      supplierId: supplierId || null,
      boughtOn,
      billNo: billNo.trim() || null,
      gstMinor,
      // Owner, 2026-12-27 — landed cost, for whoever may see what things cost (anyone else's save sends the bill as before).
      ...(seesCost ? { transportMinor, transportOnBill: supplierId ? transportOnBill : true, gstInCost } : {}),
      lines: draft.lines,
      ...(anyway ? { anyway: true } : {}),
      ...(against ? { orderId: against.id, orderSeen: against.receipts ?? 0 } : {}),
      ...(supplierId && dueTouched !== null ? { dueOn: dueTouched } : {}),
      ...(paying ? { paid: paidNow, payMode, ...(paidNow === 'part' ? { paidMinor: paidMinor! } : {}), ...(paidNow !== 'none' && till.send !== undefined ? { payFromTill: till.send } : {}) } : {}),
      idempotencyKey: requestId,
    };
    setBusy(true);
    try {
      const answer = await api.saveDelivery(delivery?.id ?? null, body);
      const saved = answer.delivery;
      let photoFailed = false;
      if (photo) {
        try {
          await api.uploadDeliveryPhoto(saved.id, photo);
        } catch {
          // Error Handling — the delivery is in; only the picture is missing, and its page says so.
          photoFailed = true;
        }
      }
      const pricesFailed = await applyPrices();
      await leave();
      onSaved(saved, { photoFailed, repeat: false, order: answer.order ?? null, ...(pricesFailed > 0 ? { pricesFailed } : {}) });
    } catch (err) {
      if (isStockRepeat(err)) {
        // Code review, 2026-12-27 — an earlier tap saved it: the sell prices chosen on it are set now, as on any save.
        const pricesFailed = await applyPrices();
        await leave();
        return onSaved(null, { photoFailed: false, repeat: true, ...(pricesFailed > 0 ? { pricesFailed } : {}) });
      }
      const fresh = err instanceof ApiError && err.code === 'order_moved' ? (err.body as { order?: SupplierOrderDetail } | undefined)?.order : undefined;
      if (fresh && products) {
        // Error Handling — another phone received this order first: fill again from what is still to come now, keep what was added.
        setAgainst(fresh);
        setGroups((gs) => [...groupsFromOrder(fresh, products), ...gs.filter((g) => !g.fromOrder)]);
        setLineError({ key: null, text: tr('moved') });
      } else if (err instanceof ApiError && against && onOrderClosed && (err.code === 'order_cancelled' || err.code === 'order_done')) {
        // QA round 3 (#9) — nothing more can come in on this order: the page says so and shows the order as it is now.
        await leave();
        onOrderClosed(err.message);
      } else if (err instanceof ApiError && (err.code === 'over_owed' || err.code === 'nothing_owed')) {
        // Jira GRW-780 BR-01 — more than is owed (after a credit): say what is owed, under "Paid now?".
        const body = err.body as { owedMinor?: number; name?: string } | undefined;
        const r = refusedWords(err.code, body?.owedMinor);
        const name = body?.name ?? supplier?.name ?? '';
        setFieldError({ field: 'paidMinor', text: r ? t(r.key, { name, amount: formatMoney(r.amountMinor, 'INR', locale) }) : err.message });
      } else if (err instanceof ApiError && err.code === 'paid_supplier') {
        setFieldError({ field: 'supplierId', text: t('paidSupplier', { name: (err.body as { name?: string } | undefined)?.name ?? delivery?.supplierName ?? '' }) });
      } else if (err instanceof ApiError && err.code === 'duplicate_bill') {
        setDupAt((err.body as { enteredAt?: string } | undefined)?.enteredAt ?? '');
      } else if (err instanceof ApiError && isDateRefusal(err.code)) {
        // Jira GRW-783 — a date refused (or a batch already sold): said in the reader's language, under the product it names.
        const named = groupNamed((err.body as { name?: string } | undefined)?.name);
        setLineError({ key: named, text: dateRefusal(err) });
        if (named) focusGroup(named);
      } else if (err instanceof ApiError && err.status < 500) {
        const named = groupNamed((err.body as { name?: string } | undefined)?.name);
        if (err.field && err.field !== 'lines') setFieldError({ field: err.field, text: err.message });
        else setLineError({ key: named, text: err.message });
        if (named) focusGroup(named);
      } else {
        setLineError({ key: null, text: t('saveFailed') });
      }
    } finally {
      setBusy(false);
    }
  };

  const title = delivery ? t('editTitle') : against ? tr('sheetTitle', { n: against.number }) : t('newTitle');
  const ready = products !== null && suppliers !== null && (shopGstRead || delivery !== null || !seesCost);
  const problemText = (p: DraftProblem) => (isDateProblem(p) ? td(p) : t(p));
  /** Jira GRW-783 — the API's date refusals, from their fields. */
  const dateRefusal = (err: ApiError): string => {
    const b = (err.body ?? {}) as { sum?: number; qty?: number; sold?: number; expiresOn?: string; batchNo?: string | null };
    if (err.code === 'dates_add_up' && typeof b.sum === 'number') return td('datesAddUpN', { sum: b.sum, qty: b.qty ?? 0 });
    if (err.code === 'batch_sold') {
      const date = b.expiresOn ? batchDate(b.expiresOn, locale) : '';
      return b.batchNo ? td('batchSoldNo', { sold: b.sold ?? 0, date, batch: b.batchNo }) : td('batchSold', { sold: b.sold ?? 0, date });
    }
    return td(DATE_REFUSALS[err.code ?? ''] ?? 'dateNeeded');
  };
  const fieldErr = (field: string) =>
    fieldError?.field === field ? (
      <span className="dlv-field-error" role="alert">
        {fieldError.text}
      </span>
    ) : null;

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div ref={sheetRef} className="modal sheet prd-sheet ks-sheet dlv-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button type="button" className="sheet-head-cancel" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </button>
          <span className="sheet-head-title">{title}</span>
          <span className="prd-head-spacer" aria-hidden="true" />
        </div>
        <div className="sheet-body prd-form-body">
          {failed ? (
            <div role="alert" className="ks-state ks-state-error">
              <p>{t('loadFailed')}</p>
            </div>
          ) : !ready ? (
            <ul className="ks-list" aria-busy="true" aria-label={t('loading')}>
              {[0, 1, 2].map((i) => (
                <li key={i} className="ks-row ks-skel" aria-hidden="true" />
              ))}
            </ul>
          ) : (
            <>
              {against ? (
                <div className="dlv-order-head">
                  <p className="ks-meta">{tr('from', { supplier: against.supplierName })}</p>
                  {/* "All came" — one tap puts every size back to what is still to come. */}
                  <button type="button" className="btn btn-ghost dlv-all-came" aria-pressed={isAllCame(groups)} onClick={() => setGroups((gs) => allCame(gs))}>
                    {tr('allCame')}
                  </button>
                  <span className="ks-hint">{tr('allCameHint')}</span>
                </div>
              ) : delivery?.orderId ? (
                // A delivery received against an order stays from the order's supplier.
                <p className="ks-meta">{tr('from', { supplier: delivery.supplierName ?? '' })}</p>
              ) : null}
              {against || delivery?.orderId ? null : (
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="dlv-supplier">
                    {t('supplier')}
                  </label>
                  <select
                    id="dlv-supplier"
                    className="prd-input ks-field"
                    value={supplierId}
                    aria-invalid={fieldError?.field === 'supplierId' || undefined}
                    onChange={(e) => {
                      setSupplierId(e.target.value);
                      setDupAt(null);
                      void fillLastPrices(groups, e.target.value);
                    }}
                  >
                    <option value="">{t('market')}</option>
                    {suppliers!.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                    {/* A supplier stopped since this delivery still shows on it. */}
                    {delivery?.supplierId && !suppliers!.some((s) => s.id === delivery.supplierId) ? (
                      <option value={delivery.supplierId}>{delivery.supplierName ?? ''}</option>
                    ) : null}
                  </select>
                  {suppliers!.length === 0 ? <span className="ks-hint">{t('supplierHint')}</span> : null}
                  {fieldErr('supplierId')}
                </div>
              )}
              <div className="ks-two">
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="dlv-bill">
                    {t('billNo')}
                  </label>
                  <input
                    id="dlv-bill"
                    className="prd-input ks-field"
                    value={billNo}
                    maxLength={40}
                    placeholder={t('optional')}
                    aria-invalid={fieldError?.field === 'billNo' || undefined}
                    onChange={(e) => {
                      setBillNo(e.target.value);
                      setDupAt(null);
                    }}
                  />
                  {fieldErr('billNo')}
                </div>
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="dlv-date">
                    {t('date')}
                  </label>
                  <input
                    id="dlv-date"
                    type="date"
                    className="prd-input ks-field"
                    value={boughtOn}
                    max={today}
                    aria-invalid={fieldError?.field === 'boughtOn' || undefined}
                    onChange={(e) => setBoughtOn(e.target.value)}
                  />
                  {fieldErr('boughtOn')}
                </div>
              </div>

              <div className="prd-field dlv-find">
                <label className="prd-field-label" htmlFor="dlv-find">
                  {t('findProduct')}
                </label>
                <div className="dlv-find-row">
                  <input
                    id="dlv-find"
                    className="prd-input ks-search"
                    type="search"
                    value={find}
                    maxLength={60}
                    placeholder={t('findPh')}
                    onChange={(e) => setFind(e.target.value)}
                    onKeyDown={(e) => {
                      // A scanner typing into the focused search ends with Enter: the code it read, added as a piece.
                      if (e.key === 'Enter' && find.trim()) {
                        e.preventDefault();
                        const hit = findCode(products!, find);
                        if (hit) {
                          setFind('');
                          onCode(find);
                        } else if (matches.length === 1) pick(matches[0]!);
                      }
                    }}
                  />
                  <ScanBarcodeButton className="dlv-scan" onScan={onCode} />
                </div>
                {note ? (
                  <span className="ks-hint" aria-live="polite">
                    {note}
                  </span>
                ) : null}
                {find.trim() ? (
                  matches.length === 0 ? (
                    <span className="ks-hint">{t('noProduct')}</span>
                  ) : (
                    <ul className="ks-list ks-find-list">
                      {matches.map((p) => (
                        <li key={p.id}>
                          <button type="button" className="ks-row ks-row-btn" onClick={() => pick(p)}>
                            <span className="ks-name">{p.name}</span>
                            <span className="ks-meta">+ {t('add')}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </div>

              {groups.length === 0 ? (
                <p className="ks-hint dlv-none">{t('noLines')}</p>
              ) : (
                <ul className="dlv-groups" aria-label={t('goods')}>
                  {groups.map((g) => {
                    const sized = g.sizes.some((s) => s.variantId !== null);
                    const problem = shown.get(g.key);
                    const refused = lineError && lineError.key === g.key ? lineError.text : null;
                    return (
                      <li key={g.key} className="ks-in-line dlv-group" data-group={g.key} data-bad={problem || refused ? '' : undefined}>
                        <div className="ks-in-line-head">
                          <strong className="ks-name">{g.name}</strong>
                          <button
                            type="button"
                            className="rc-remove"
                            aria-label={t('remove', { name: g.name })}
                            onClick={() => setGroups((gs) => gs.filter((x) => x.key !== g.key))}
                          >
                            <IconTrash />
                          </button>
                        </div>
                        {sized ? <span className="ks-hint">{t('sizesHint')}</span> : null}
                        <div className="dlv-rows" role="group" aria-label={g.name}>
                          {g.sizes.map((s, i) => {
                            const who = s.label ? `${g.name} ${s.label}` : g.name;
                            const came = s.qty.trim() !== '' && !/^0+$/.test(s.qty.trim());
                            return (
                              <Fragment key={`${s.variantId ?? 'p'}-${s.lineId ?? i}`}>
                              <div className="dlv-row">
                                <span className="dlv-size">
                                  {s.label ? <strong>{s.label}</strong> : null}
                                  <span className="ks-meta">{s.stock === null ? t('notOnSale') : t('stockNow', { n: s.stock })}</span>
                                  {s.ordered !== undefined ? (
                                    <span className="ks-meta dlv-still">{tr('rowStill', { ordered: s.ordered, still: stillOf({ qty: s.ordered, came: s.came }) })}</span>
                                  ) : null}
                                </span>
                                <label className="ks-in-field dlv-qty">
                                  <span>{t('qty')}</span>
                                  <input
                                    className="prd-input ks-field"
                                    inputMode="numeric"
                                    data-qty={i === 0 ? '' : undefined}
                                    value={s.qty}
                                    maxLength={7}
                                    placeholder="0"
                                    aria-label={`${who} · ${t('qty')}`}
                                    onChange={(e) => changeRow(g.key, i, { qty: e.target.value })}
                                  />
                                </label>
                                <label className="ks-in-field dlv-price">
                                  <span>{t('price')}</span>
                                  <input
                                    className="prd-input ks-field"
                                    inputMode="decimal"
                                    value={s.price}
                                    maxLength={12}
                                    aria-label={`${who} · ${t('price')}`}
                                    onChange={(e) => changeRow(g.key, i, { price: e.target.value, priceTouched: true })}
                                  />
                                </label>
                              </div>
                              {g.hasExpiry && s.dates && came ? (
                                <ReceiveDates
                                  dates={s.dates}
                                  who={who}
                                  bad={problem !== undefined && isDateProblem(problem)}
                                  onChange={(dates) => changeRow(g.key, i, { dates })}
                                />
                              ) : null}
                              {/* QA round 3 (#7) — a saved line's date can be corrected after some were sold: say what moves. */}
                              {g.hasExpiry && s.lineId && s.savedDates && s.savedDates.length > 0 && came ? <span className="ks-hint dlv-date-move">{td('moveHint')}</span> : null}
                              </Fragment>
                            );
                          })}
                        </div>
                        {problem ? (
                          <span className="dlv-field-error" role="alert">
                            {problemText(problem)}
                          </span>
                        ) : null}
                        {refused ? (
                          <span className="dlv-field-error" role="alert">
                            {refused}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="prd-field">
                <label className="prd-field-label" htmlFor="dlv-gst">
                  {t('gst')}
                </label>
                <input
                  id="dlv-gst"
                  className="prd-input ks-field"
                  inputMode="decimal"
                  value={gst}
                  maxLength={14}
                  placeholder={t('optional')}
                  aria-invalid={fieldError?.field === 'gstMinor' || undefined}
                  onChange={(e) => setGst(e.target.value)}
                />
                <span className="ks-hint">{t('gstHint')}</span>
                {fieldErr('gstMinor')}
                {seesCost ? (
                  <label className="pay-till">
                    <input type="checkbox" checked={gstInCost} onChange={(e) => setGstInCostChoice(e.target.checked)} />
                    <span>
                      <span className="pay-till-label">{t('gstInCost')}</span>
                      <span className="ks-hint">{t(gstInCost ? 'gstInCostOn' : 'gstInCostOff')}</span>
                    </span>
                  </label>
                ) : null}
              </div>

              {seesCost ? (
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="dlv-transport">
                    {t('transport')}
                  </label>
                  <input
                    id="dlv-transport"
                    className="prd-input ks-field"
                    inputMode="decimal"
                    value={transport}
                    maxLength={14}
                    placeholder={t('optional')}
                    aria-invalid={fieldError?.field === 'transportMinor' || undefined}
                    onChange={(e) => setTransport(e.target.value)}
                  />
                  <span className="ks-hint">{t('transportHint')}</span>
                  {fieldErr('transportMinor')}
                  {supplierId && (transportMinor ?? 0) > 0 ? (
                    <div role="group" aria-label={t('transportWho')}>
                      <span className="prd-field-label">{t('transportWho')}</span>
                      <div className="pay-modes">
                        <button type="button" className="btn btn-ghost pay-mode" aria-pressed={transportOnBill} onClick={() => setTransportOnBill(true)}>
                          {t('transportOnBill')}
                        </button>
                        <button type="button" className="btn btn-ghost pay-mode" aria-pressed={!transportOnBill} onClick={() => setTransportOnBill(false)}>
                          {t('transportElse')}
                        </button>
                      </div>
                      <span className="ks-hint">{t(transportOnBill ? 'transportOnBillHint' : 'transportElseHint')}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {costList.length > 0 ? (
                <section className="prd-field dlv-cost" aria-labelledby="dlv-cost-title">
                  <h3 id="dlv-cost-title" className="prd-field-label">
                    {t('costTitle')}
                  </h3>
                  <div className="dlv-markup">
                    <label className="prd-field-label" htmlFor="dlv-markup">
                      {t('markup')}
                    </label>
                    <input
                      id="dlv-markup"
                      className="prd-input ks-field dlv-markup-input"
                      inputMode="decimal"
                      value={markup}
                      maxLength={7}
                      placeholder="40"
                      aria-invalid={(markup.trim() !== '' && markupPct === null) || undefined}
                      aria-describedby="dlv-markup-hint"
                      onChange={(e) => setMarkup(e.target.value)}
                    />
                    <div className="pay-modes" role="group" aria-label={t('rounding')}>
                      {(['rupee', 'end9', 'end49'] as const).map((r) => (
                        <button key={r} type="button" className="btn btn-ghost pay-mode" aria-pressed={rounding === r} onClick={() => setRounding(r)}>
                          {t(`round.${r}`)}
                        </button>
                      ))}
                    </div>
                    <span id="dlv-markup-hint" className={markup.trim() !== '' && markupPct === null ? 'dlv-field-error' : 'ks-hint'}>
                      {markup.trim() !== '' && markupPct === null ? t('badMarkup') : t('markupHint')}
                    </span>
                  </div>
                  <ul className="dlv-cost-list">
                    {costList.map((r) => {
                      const c = r.cost;
                      const parts = [formatMoney(c.priceMinor, 'INR', locale)];
                      if (c.gstMinor > 0) parts.push(t('costGst', { amount: formatMoney(c.gstMinor, 'INR', locale) }));
                      if (c.transportMinor > 0) parts.push(t('costTransport', { amount: formatMoney(c.transportMinor, 'INR', locale) }));
                      const suggested = suggestionFor(c.costMinor);
                      const offer = offeredPrice(r, markupPct, rounding);
                      const chosen = keptPrices.get(r.productId);
                      /** Chosen, and now below the piece cost: not used while that holds (code review, 2026-12-29). */
                      const unused = chosen === undefined ? newPrices.get(r.productId) : undefined;
                      const use =
                        offer !== null && offer !== r.sellsAtMinor ? (
                          <button type="button" className={unused === undefined ? 'btn btn-ghost dlv-cost-use' : 'btn btn-ghost'} onClick={() => setNewPrices((m) => new Map(m).set(r.productId, offer))}>
                            {t('usePrice', { price: formatMoney(offer, 'INR', locale) })}
                          </button>
                        ) : null;
                      const keep = (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() =>
                            setNewPrices((m) => {
                              const n = new Map(m);
                              n.delete(r.productId);
                              return n;
                            })
                          }
                        >
                          {t('keepPrice')}
                        </button>
                      );
                      return (
                        <li key={r.productId} className="dlv-cost-row">
                          <span className="dlv-cost-name">
                            {r.name} · {t('pieces', { n: r.pieces })}
                          </span>
                          <span className="dlv-cost-sum">
                            {parts.length > 1
                              ? t('costSum', { parts: parts.join(' + '), cost: formatMoney(c.costMinor, 'INR', locale) })
                              : t('costOnly', { cost: formatMoney(c.costMinor, 'INR', locale) })}
                          </span>
                          {r.hasSizes ? <span className="ks-hint">{t('hasSizes')}</span> : null}
                          {r.sellsAtMinor !== null ? (
                            <span className={r.belowCost ? 'dlv-field-error' : 'ks-hint'}>
                              {r.belowCost
                                ? t('belowCost', { price: formatMoney(r.sellsAtMinor, 'INR', locale) })
                                : t('sellsAt', { price: formatMoney(r.sellsAtMinor, 'INR', locale), pct: r.marginPct ?? 0 })}
                            </span>
                          ) : null}
                          {chosen !== undefined ? (
                            <span className="dlv-cost-use">
                              {/* Owner, 2026-12-27 — "Use for all" warns: a new price below today's is said on its row, with the way back beside it.
                                  Inside the status, so a screen reader says the cut with the new price (review 2026-12-27). */}
                              <span role="status" className="dlv-cost-will">
                                <span>{t('willUse', { price: formatMoney(chosen, 'INR', locale) })}</span>
                                {cuts.has(r.productId) && r.sellsAtMinor !== null ? (
                                  <span className="dlv-cost-cut">{t('lowerThanNow', { amount: formatMoney(cuts.get(r.productId)!, 'INR', locale), price: formatMoney(r.sellsAtMinor, 'INR', locale) })}</span>
                                ) : null}
                              </span>
                              {keep}
                            </span>
                          ) : unused !== undefined && !r.hasSizes ? (
                            /* Code review, 2026-12-29 — the choice is still there, and is used again if the cost comes back under it. */
                            <span className="dlv-cost-use">
                              <span className="dlv-field-error" role="status">
                                {t('choiceBelowCost', { price: formatMoney(unused, 'INR', locale), cost: formatMoney(c.costMinor, 'INR', locale) })}
                              </span>
                              {use}
                              {keep}
                            </span>
                          ) : !r.hasSizes && suggested !== null && offer === null ? (
                            /* Bug, 2026-12-29 — the second guard: a price below the piece cost gets no "Use"; the row says why. */
                            <span className="dlv-field-error" role="status">
                              {t('belowPieceCost', { price: formatMoney(suggested, 'INR', locale), cost: formatMoney(c.costMinor, 'INR', locale) })}
                            </span>
                          ) : (
                            use
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {/* Owner, 2026-12-27 — and once for the whole delivery, so a cut on a row out of view is not missed. */}
                  {cuts.size > 0 ? (
                    <p className="dlv-field-error" role="alert">
                      {t('lowerCount', { n: cuts.size })}
                    </p>
                  ) : null}
                  {offeredPrices(costList, markupPct, rounding).size > 1 ? (
                    <button type="button" className="btn btn-ghost" onClick={() => setNewPrices(() => pricesForAll(costList, markupPct, rounding))}>
                      {t('useAll')}
                    </button>
                  ) : null}
                </section>
              ) : null}

              {supplierId ? (
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="dlv-due">
                    {t('dueOn')}
                  </label>
                  <input
                    id="dlv-due"
                    type="date"
                    className="prd-input ks-field"
                    value={dueShown}
                    min={boughtOn}
                    aria-invalid={fieldError?.field === 'dueOn' || undefined}
                    onChange={(e) => setDueTouched(e.target.value)}
                  />
                  <span className="ks-hint">{t('dueHint')}</span>
                  {fieldErr('dueOn')}
                </div>
              ) : null}

              {!delivery && supplierId && seesCost ? (
                <div className="prd-field" role="group" aria-label={t('paidNow')}>
                  <span className="prd-field-label">{t('paidNow')}</span>
                  <div className="pay-modes">
                    {(['full', 'part', 'none'] as const).map((k) => (
                      <button key={k} type="button" className="btn btn-ghost pay-mode" aria-pressed={paidNow === k} onClick={() => setPaidChoice(k)}>
                        {t(k === 'full' ? 'paidFull' : k === 'part' ? 'paidPart' : 'paidNone')}
                      </button>
                    ))}
                  </div>
                  {paidNow === 'part' ? (
                    <>
                      <label className="prd-field-label" htmlFor="dlv-paid">
                        {t('paidAmount')}
                      </label>
                      <input
                        id="dlv-paid"
                        className="prd-input ks-field"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={12}
                        value={paidAmount}
                        aria-invalid={fieldError?.field === 'paidMinor' || undefined}
                        onChange={(e) => setPaidAmount(e.target.value)}
                      />
                    </>
                  ) : null}
                  {paidNow !== 'none' ? (
                    <>
                      <span className="prd-field-label">{t('payMode')}</span>
                      <div className="pay-modes">
                        {(['cash', 'upi', 'bank', 'cheque'] as const).map((m) => (
                          <button key={m} type="button" className="btn btn-ghost pay-mode" aria-pressed={payMode === m} onClick={() => setPayMode(m)}>
                            {t(`modes.${m}`)}
                          </button>
                        ))}
                      </div>
                      {till.ask ? (
                        <label className="pay-till">
                          <input type="checkbox" checked={fromTill} onChange={(e) => setFromTill(e.target.checked)} />
                          <span>
                            <span className="pay-till-label">{tp('fromTill')}</span>
                            <span className="ks-hint">{tp('fromTillHint')}</span>
                          </span>
                        </label>
                      ) : till.earlier ? (
                        <span className="ks-hint">{tp('notTillEarlier')}</span>
                      ) : null}
                    </>
                  ) : null}
                  {fieldErr('paidMinor')}
                </div>
              ) : null}

              <div className="prd-field">
                <span className="prd-field-label">{t('photo')}</span>
                <label className="btn btn-ghost ks-photo">
                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                    <circle cx="12" cy="13" r="3.5" />
                  </svg>
                  <span>{photo ? photo.name : delivery?.photoUrl ? t('photoChange') : t('photoAdd')}</span>
                  <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
                </label>
              </div>

              {dupAt !== null ? (
                <div className="rc-warn ks-dup" role="alert">
                  <span>{dupAt ? t('duplicate', { date: formatDate(dupAt, timezone, locale) }) : t('duplicateNoDate')}</span>
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(true)}>
                    {t('saveAnyway')}
                  </button>
                </div>
              ) : null}
              {lineError && lineError.key === null ? (
                <div role="alert" className="sheet-foot sheet-foot-error">
                  {lineError.text}
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="prd-sheet-footer dlv-bar">
          {/* The bar is the one thing this sheet is for: the bill's total, lines and GST, on the button that saves it. */}
          <button type="button" className="btn prd-footer-save" disabled={busy || !ready} onClick={() => void save()}>
            {busy ? t('saving') : t('save', { total: formatMoney(totalMinor, 'INR', locale) })}
          </button>
        </div>
      </div>
    </div>
  );
}

const DATE_PROBLEMS: ReadonlySet<string> = new Set<DateDraftProblem>(['dateNeeded', 'badDate', 'tooFar', 'expired', 'datesAddUp', 'badDateQty', 'longBatch']);
const isDateProblem = (p: DraftProblem): p is DateDraftProblem => DATE_PROBLEMS.has(p);
const isDateRefusal = (code: string | undefined): boolean => code !== undefined && (Object.hasOwn(DATE_REFUSALS, code) || code === 'batch_sold');
