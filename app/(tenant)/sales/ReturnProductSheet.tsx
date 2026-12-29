'use client';

import { useLocale, useTranslations } from 'next-intl';
import { billGoesByNumber } from '../lib/bill-number';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { api, ApiError, formatMoney, formatTime, type ReturnReason, type ReturnSaleProductsResponse, type VisitProductLine } from '../lib/api';
import { issuedDocKind, type IssuedDocKind } from '../lib/issued-document';

/** Jira GRW-635 — the small set a return's reason is chosen from (the words are `orders.returnReasons`). */
const RETURN_REASONS: readonly ReturnReason[] = ['size', 'not_as_described', 'faulty', 'wrong_item', 'changed_mind', 'other'];
import { formatDate } from '../lib/format';
import { useBarcodeScan } from '../lib/barcode-scan';
import { useNouns } from '../lib/use-nouns';
import { groupBookings, initials } from '../lib/appointment-display';
import { useAreas, useSession } from '../components/SessionProvider';
import { useDialog } from '../../shared/a11y/useDialog';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import {
  IconAlert,
  IconArrowLeft,
  IconBarcode,
  IconCheck,
  IconClose,
  IconInfo,
  IconMinus,
  IconPackages,
  IconPayCard,
  IconPayCash,
  IconPayOther,
  IconPayUpi,
  IconPlus,
  IconPrint,
  IconProducts,
  IconReceipt,
  IconReturn,
  IconSearch,
} from '../components/icons';
import {
  buildSelectAllQtyMap,
  computeReturnSelection,
  computeReturnWindow,
  defaultRefundMode,
  findBillByRef,
  findProductLineByCode,
  formatBillRef,
  itemLines,
  lineRemainingQty,
  lineReturnId,
  cameBack,
  goesBack,
  nothingWentBack,
  REFUND_MODES,
  requestIdFor,
  visitKeyFromGroupKey,
  type RefundMode,
} from './sales-helpers';
import { moneyWorkedOutHere } from './return-money';
import { useReturnQuote } from './use-return-quote';

export interface ReturnableSaleBill {
  key: string;
  startAt: string;
  dayISO: string;
  locationId: string | null;
  clientName: string;
  clientPhone: string | null;
  /** Jira GRW-745 FR-08 — where it was eaten: a table's bill names its table, a takeaway its token. */
  tableName?: string | null;
  tokenNo?: number | null;
  /** Owner, 2026-12-02 — the bill's own number ("SSH/2026-27/0042"): what a shop's customer brings back. */
  billNo?: string | null;
  products: VisitProductLine[];
  /** What was paid for the products, the GST added on top and the service charge with them. Absent: the products' own. */
  productsPaidMinor?: number;
  totalMinor: number;
  /** How the bill was paid, for the refund's default. */
  paymentModes?: string[];
}

/** QA, 2026-12-29 — "GST" and the service charge stood among the products, and could be returned alone. Only what was bought is offered. */
const withItemsOnly = (b: ReturnableSaleBill): ReturnableSaleBill => ({ ...b, products: itemLines(b.products) });

function buildInitialQtyMap(bill: ReturnableSaleBill | null, scannedCode?: string): Record<string, number> {
  if (!bill) return {};
  if (scannedCode) {
    const matched = findProductLineByCode(bill.products, scannedCode);
    if (matched && lineRemainingQty(matched) > 0) return { [lineReturnId(matched)]: 1 };
  }
  const returnable = itemLines(bill.products).filter((p) => lineRemainingQty(p) > 0);
  if (returnable.length === 1 && lineRemainingQty(returnable[0]!) === 1) {
    return { [lineReturnId(returnable[0]!)]: 1 };
  }
  return {};
}

function RefundModeIcon({ mode }: { mode: RefundMode }) {
  if (mode === 'cash') return <IconPayCash />;
  if (mode === 'upi') return <IconPayUpi />;
  if (mode === 'card') return <IconPayCard />;
  return <IconPayOther />;
}

/** The bill's lines as they are now: the order's own, or — for a visit, which is no order — the day's. */
async function billLinesNow(bill: ReturnableSaleBill): Promise<VisitProductLine[]> {
  const key = visitKeyFromGroupKey(bill.key);
  try {
    const lines = itemLines((await api.order(key)).lines).filter((l) => !l.cancelReason);
    if (lines.every((l) => l.paidMinor !== undefined)) return lines.map((l) => ({ ...l, priceMinor: l.priceMinor ?? '0', paidMinor: l.paidMinor! }));
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err;
  }
  const day = await api.appointments(bill.dayISO, bill.dayISO, undefined, undefined, { includeSales: true });
  const visit = day.filter((a) => (a.bookingGroupId ?? a.id) === key);
  if (visit.length === 0) throw new Error('not in the day');
  // Every leg of a visit carries all of its products: they are read once, as the lists read them.
  return itemLines(groupBookings(visit)[0]!.products ?? []);
}

export function ReturnProductSheet({
  bills,
  initialBill = null,
  timezone,
  todayISO,
  returnWindowDays,
  onClose,
  onViewBill,
  onReturned,
  onBillChanged,
}: {
  bills: readonly ReturnableSaleBill[];
  initialBill?: ReturnableSaleBill | null;
  timezone: string;
  todayISO: string;
  returnWindowDays: number;
  onClose: () => void;
  onViewBill?: (billKey: string) => void;
  onReturned: (res: ReturnSaleProductsResponse) => void;
  /** Another screen returned some of the bill first: what is behind this sheet is old too. */
  onBillChanged?: () => void;
}) {
  const t = useTranslations('sales.returnSheet');
  const tReasons = useTranslations('orders.returnReasons');
  const tc = useTranslations('chrome');
  // Restaurant QA 2026-10-24 — "Return dish" at a kitchen, "Return product" at a shop.
  const nouns = useNouns();
  const locale = useLocale();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialog(dialogRef, { onClose });

  // QA, 2026-12-29 — a bill read again here, because another screen returned some of it: by its key, over the one this sheet came with.
  const [readAgain, setReadAgain] = useState<Record<string, VisitProductLine[]>>({});
  const productBills = useMemo(
    () => bills.map(withItemsOnly).map((b) => (readAgain[b.key] ? { ...b, products: readAgain[b.key]! } : b)).filter((b) => b.products.length > 0),
    [bills, readAgain],
  );

  const defaultBill = useMemo(
    () =>
      (initialBill ? withItemsOnly(initialBill) : null) ??
      productBills.find(
        (b) =>
          computeReturnWindow(b.dayISO, todayISO, returnWindowDays).eligible &&
          b.products.some((p) => lineRemainingQty(p) > 0),
      ) ??
      productBills[0] ??
      null,
    [initialBill, productBills, todayISO, returnWindowDays],
  );

  const [step, setStep] = useState<1 | 2 | 'done'>(1);
  const [selectedBill, setSelectedBill] = useState<ReturnableSaleBill | null>(defaultBill);
  /*
   * Whether somebody CHOSE the open bill (tapped it, scanned or typed into it, or arrived with it). The newest bill is open
   * beside the list on a wide screen only so the pane is not empty — QA 2026-10-23 found a typed bill number thrown away and
   * that newest bill's one line ticked for a refund, ready to confirm. A bill nobody chose takes no scan and has nothing ticked.
   */
  const [billPicked, setBillPicked] = useState<boolean>(Boolean(initialBill));
  const [mobileStep, setMobileStep] = useState<'list' | 'bill'>(initialBill ? 'bill' : 'list');
  const [query, setQuery] = useState<string>('');
  const [qtyByLine, setQtyByLine] = useState<Record<string, number>>(() => buildInitialQtyMap(initialBill));
  const [restock, setRestock] = useState(true);
  // A kitchen (`catalog.stock_counted` off) has no shelf: "Put it back" and "Damaged" are the same thing there, so
  // the choice is not offered and the API ignores it. The refund, the reason and the record are unchanged.
  const counted = useAreas().stock;
  // Owner, 2026-12-02 — a shop's bills are listed by their own number, not a token (billGoesByNumber).
  const shopBills = billGoesByNumber(useAreas());
  // QA, 2026-12-29 — a bill goes by the number on its paper wherever it has one: that is what the customer holds.
  const billName = (b: { key: string; billNo?: string | null }) =>
    b.billNo ? t('billNo', { no: b.billNo }) : t('billPrefix', { ref: formatBillRef(b.key) });
  const [refundMode, setRefundMode] = useState<RefundMode>(() => defaultRefundMode(defaultBill?.paymentModes));
  const [reason, setReason] = useState('');
  // Jira GRW-635 — why it came back, from the small set. Optional at the counter, where the shopkeeper is standing in front of the customer.
  const [reasonCode, setReasonCode] = useState<ReturnReason | null>(null);
  /*
   * Restaurant QA 2026-10-24 — a reason is offered where it can be true: "Size did not fit" only on a bill that sold a size,
   * and the code column only when a line on the bill has a code. A kitchen's bill has neither, and showed both.
   */
  const billHasSizes = Boolean(selectedBill?.products.some((p) => p.variantId));
  const showCodes = Boolean(selectedBill?.products.some((p) => p.sku || p.barcode));
  const [completedResult, setCompletedResult] = useState<ReturnSaleProductsResponse | null>(null);
  // The invoice already handed over for this bill, once the server has said so: the desk is asked before going ahead.
  const [issuedDocument, setIssuedDocument] = useState<string | null>(null);
  const [issuedKind, setIssuedKind] = useState<IssuedDocKind>('tax_invoice');
  const requestRef = useRef<{ sig: string; id: string } | null>(null);
  const warningRef = useRef<HTMLDivElement>(null);
  // The warning sits under the lines in a scrolling sheet: bring it into view, or the press of Confirm looks like it did nothing.
  useEffect(() => {
    if (issuedDocument !== null) warningRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [issuedDocument]);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  /** What another screen did to this bill meanwhile, and what to do now. Stays until something else is ticked or opened. */
  const [changedNote, setChangedNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Review, 29 Dec 2026 — the same for a refusal: on a phone Confirm is always in view, and its reason was above or below what was.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== null) errorRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [error]);
  const [busy, setBusy] = useState(false);

  const matchingBills = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, '');
    if (!q) return productBills.slice(0, 20);
    const digits = q.replace(/\D/g, '');
    return productBills
      .filter((b) => {
        const ref = formatBillRef(b.key).toLowerCase();
        if (ref.includes(q) || b.clientName.toLowerCase().includes(q) || b.key.toLowerCase().includes(q)) return true;
        // Owner, 2026-12-02 — the number printed on the customer's bill, typed whole ("SSH/2026-27/0042") or in part ("0042").
        if (b.billNo && b.billNo.toLowerCase().includes(q)) return true;
        // Jira GRW-745 FR-08 — the desk knows a bill by its table ("T4") or its token ("#08", "8").
        if (b.tableName && b.tableName.toLowerCase().includes(q)) return true;
        // A token is typed as a number ("8", "#08"); "T1" is a table, not token 1.
        // Not at a shop (review 2026-12-03): its bills show no token, so "42" matching token 42 listed a bill under some
        // other bill number — the wrong one to refund.
        if (!shopBills && typeof b.tokenNo === 'number' && /^\d+$/.test(q) && b.tokenNo === Number(q)) return true;
        if (b.clientPhone && b.clientPhone.toLowerCase().includes(q)) return true;
        if (digits.length >= 2 && (b.clientPhone ?? '').replace(/\D/g, '').includes(digits)) return true;
        return b.products.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            Boolean(p.barcode && p.barcode.toLowerCase().includes(q)) ||
            Boolean(p.sku && p.sku.toLowerCase().includes(q)),
        );
      })
      .slice(0, 20);
  }, [productBills, query]);

  const selectBill = (bill: ReturnableSaleBill, scannedCode?: string) => {
    setChangedNote(null);
    setSelectedBill(bill);
    setBillPicked(true);
    setStep(1);
    setMobileStep('bill');
    setRefundMode(defaultRefundMode(bill.paymentModes));
    setIssuedDocument(null);
    setQtyByLine(buildInitialQtyMap(bill, scannedCode));
    setScanNotice(null);
    setError(null);
  };

  const applyBarcodeToSelectedBill = (rawCode: string) => {
    if (!selectedBill) return;
    const code = rawCode.trim();
    if (!code) return;
    // One product on two lines: the line with some left to tick, else the first, which says there is no more.
    const withSomeLeft = selectedBill.products.filter((p) => (qtyByLine[lineReturnId(p)] ?? 0) < lineRemainingQty(p));
    const line = findProductLineByCode(withSomeLeft, code) ?? findProductLineByCode(selectedBill.products, code);
    if (!line) {
      setScanNotice(t('scannedNotFound', { code }));
      return;
    }
    const id = lineReturnId(line);
    const rem = lineRemainingQty(line);
    const current = qtyByLine[id] ?? 0;
    if (current >= rem) {
      setScanNotice(t('scannedMaxReached', { n: rem, name: line.name }));
      return;
    }
    setQtyByLine((prev) => ({ ...prev, [id]: Math.min(rem, (prev[id] ?? 0) + 1) }));
    setScanNotice(t('scannedAdded', { name: line.name }));
    setError(null);
  };

  const session = useSession();
  const viewerIsOwner = !session || session.role === null || session.role === 'owner';
  /*
   * Security audit 2026-11-14 (#3) — the server refunds anyone but the owner only in a way the bill was paid, and asks them
   * why a unit is not going back on the shelf. The sheet offers exactly that, so the refusal is never met: a manager sees
   * the bill's own ways (all four when the bill recorded none), and "Damaged" needs a reason before Confirm lights up.
   */
  const paidWays = (selectedBill?.paymentModes ?? []).map((m) => (m === 'cash' || m === 'upi' || m === 'card' ? m : 'other'));
  const offeredRefundModes = viewerIsOwner || paidWays.length === 0 ? REFUND_MODES : REFUND_MODES.filter((m) => paidWays.includes(m));
  const needsWriteOffReason = !viewerIsOwner && counted && !restock && reasonCode === null;
  useEffect(() => {
    if (!offeredRefundModes.includes(refundMode)) setRefundMode(offeredRefundModes[0] ?? 'cash');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offeredRefundModes.join(','), refundMode]);

  /**
   * What a scanned or typed code does: with a bill open it adds a unit of that product; with none it opens the one
   * bill that sold it, or leaves the code in the box to narrow the list. True when the code was used up.
   */
  const takeCode = (raw: string): boolean => {
    const code = raw.trim();
    if (!code) return false;
    if (selectedBill && billPicked && findProductLineByCode(selectedBill.products, code)) {
      applyBarcodeToSelectedBill(code);
      return true;
    }
    const exactEligible = productBills.filter((b) => {
      const win = computeReturnWindow(b.dayISO, todayISO, returnWindowDays);
      const line = findProductLineByCode(b.products, code);
      return (win.eligible || viewerIsOwner) && Boolean(line && lineRemainingQty(line) > 0);
    });
    if (exactEligible.length === 1) {
      selectBill(exactEligible[0]!, code);
      return true;
    }
    // Owner, 2026-12-02 — the bill number off the customer's bill, typed whole and Enter: that bill, at once.
    const typedNo = code.trim().toLowerCase();
    const byNumber = typedNo ? productBills.filter((b) => b.billNo?.toLowerCase() === typedNo) : [];
    // Review 2026-12-03 — a customer often reads out only the end of it ("0042"): three digits or more that end exactly
    // one bill's number open that bill too. Two bills ending the same way are left in the list for the desk to choose.
    const byEnd =
      byNumber.length === 0 && /^\d{3,}$/.test(typedNo)
        ? productBills.filter((b) => b.billNo?.toLowerCase().endsWith(typedNo))
        : [];
    const one = byNumber.length === 1 ? byNumber[0]! : byEnd.length === 1 ? byEnd[0]! : null;
    const byRef = one ?? findBillByRef(productBills, code);
    if (byRef) {
      selectBill(byRef);
      return true;
    }
    if (selectedBill && billPicked) {
      applyBarcodeToSelectedBill(code);
      return true;
    }
    setQuery(code);
    return false;
  };
  // The scanner types wherever focus is. On a phone the box is not focused (that would raise the keyboard), so the
  // sheet listens itself rather than wait for a tap into the box. The "Scanner ready" badge is true because of this.
  useBarcodeScan(step === 1, (code) => void takeCode(code), { insideDialog: true });

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const code = query.trim();
    if (!code) return;
    e.preventDefault();
    if (takeCode(code)) setQuery('');
  };

  const billWindow = useMemo(
    () =>
      selectedBill
        ? computeReturnWindow(selectedBill.dayISO, todayISO, returnWindowDays)
        : { eligible: true, daysElapsed: 0, daysLeft: returnWindowDays, windowDays: returnWindowDays },
    [selectedBill, todayISO, returnWindowDays],
  );
  const mayReturnBill = billWindow.eligible || viewerIsOwner;

  const returnableLines = useMemo(
    () => (selectedBill ? selectedBill.products.filter((p) => lineRemainingQty(p) > 0) : []),
    [selectedBill],
  );

  const { selectedItemsCount, totalSelectedUnits, selectedLines } = useMemo(
    () => computeReturnSelection(selectedBill?.products ?? [], qtyByLine),
    [selectedBill, qtyByLine],
  );
  /*
   * QA, 2026-12-29 — what goes back is the server's figure, the one the return records: worked out here it said ₹20 for one of a
   * buy-1-get-1 pair that gives back ₹0, and left out the GST on top and the service charge. `null` while it is asked: no figure is said.
   */
  const items = selectedLines.map(({ id, qty }) => ({ productId: id, qty }));
  const quote = useReturnQuote(selectedBill ? visitKeyFromGroupKey(selectedBill.key) : null, items);
  const money = items.length === 0 || quote.older ? moneyWorkedOutHere(selectedLines) : quote.money;
  const say = (minor: number | undefined) => (minor === undefined ? '…' : formatMoney(String(minor)));
  const gstWords = (minor: number) => (minor > 0 ? t('withGst', { amount: formatMoney(String(minor)) }) : null);
  /** What is in the total besides the prices: the GST added on top, the service charge. */
  const alsoInTotal = money ? [gstWords(money.taxMinor), money.chargeMinor > 0 ? t('withServiceCharge', { amount: formatMoney(String(money.chargeMinor)) }) : null].filter(Boolean).join(' · ') : '';
  const whyLess = (id: string) => {
    const row = money?.rows[id];
    return row && row.onlyWith !== null ? t('offerKept', { free: row.free, n: row.onlyWith }) : null;
  };
  /*
   * QA, 2026-12-29 — another screen returned some of this bill first. "Already returned in full" stayed beside the old sum, with nothing
   * to press. The bill is read again and drawn as it is now, what is ticked is cut to what is left, and the note says what to do.
   */
  // The bill on the sheet at this moment, for an answer that comes late; none once the return is done or the sheet is closed.
  const openBill = useRef<string | null>(null);
  useEffect(() => {
    openBill.current = step === 'done' ? null : (selectedBill?.key ?? null);
    return () => {
      openBill.current = null;
    };
  }, [step, selectedBill?.key]);
  const readBillAgain = async () => {
    if (!selectedBill) return;
    const { key } = selectedBill;
    const now = await billLinesNow(selectedBill).catch(() => null);
    if (openBill.current !== key) return;
    if (now) {
      setReadAgain((was) => ({ ...was, [key]: now }));
      setSelectedBill((b) => (b?.key === key ? { ...b, products: now } : b));
    }
    // What is ticked NOW, cut to what is left: a tick taken off while the bill was read stays off.
    setQtyByLine((ticked) => Object.fromEntries((now ?? []).map((p) => [lineReturnId(p), Math.min(ticked[lineReturnId(p)] ?? 0, lineRemainingQty(p))])));
    setStep(1);
    setIssuedDocument(null);
    setError(null);
    setScanNotice(null);
    setChangedNote(!now ? t('openBillAgain') : now.some((p) => lineRemainingQty(p) > 0) ? t('someBackNow') : t('allBackNow'));
    onBillChanged?.();
  };
  useEffect(() => {
    if (quote.stale) void readBillAgain();
    // Once for each answer that says so.
  }, [quote.stale]);
  const quoteProblem =
    quote.problem !== null && !quote.stale ? (
      <div className="sls-ret-error" role="alert">
        <p>{quote.problem || t('quoteFailed')}</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={quote.askAgain}>
          {t('tryAgain')}
        </button>
      </div>
    ) : null;

  // QA judge, 29 Dec 2026 — a line whose product was deleted puts nothing back, nor do units the sale never took from the stock (an offline
  // bill, Jira GRW-798): the condition and the counts leave them out, and the line says so.
  const comingBack = selectedLines.map(({ line, qty }) => ({ line, qty: goesBack(line, qty) })).filter(({ qty }) => qty > 0);
  const notTaken = (line: VisitProductLine, qty: number) => {
    const back = goesBack(line, qty);
    return line.productGone || back === qty ? null : back === 0 ? t('notTaken') : t('someNotTaken', { back, qty });
  };
  /** What a returned item did to the count. */
  const wentBack = (it: { productId: string; lineId?: string; qty: number; restocked: boolean }) => {
    const line = selectedBill?.products.find((p) => cameBack(selectedBill.products, p, it));
    const back = line ? goesBack(line, it.qty) : it.qty;
    if (it.restocked) return back < it.qty ? t('someWentBack', { back, qty: it.qty }) : t('restockShelf');
    if (line && !line.productGone && back === 0) return t('notTakenDone');
    return nothingWentBack(selectedBill?.products ?? [], it, restock) ? t('productGoneDone') : t('damagedOpened');
  };

  const setLineQty = (p: VisitProductLine, next: number) => {
    const clamped = Math.max(0, Math.min(lineRemainingQty(p), Math.trunc(next)));
    setQtyByLine((prev) => ({ ...prev, [lineReturnId(p)]: clamped }));
    setBillPicked(true);
    setScanNotice(null);
    setChangedNote(null);
    setError(null);
  };

  const selectAllProducts = () => {
    if (!selectedBill) return;
    setQtyByLine(buildSelectAllQtyMap(selectedBill.products));
    setBillPicked(true);
    setScanNotice(null);
    setChangedNote(null);
    setError(null);
  };

  const clearSelectedProducts = () => {
    setQtyByLine({});
    setScanNotice(null);
    setChangedNote(null);
    setError(null);
  };

  const allEligibleSelected = returnableLines.length > 0 && selectedItemsCount === returnableLines.length;
  const someEligibleSelected = selectedItemsCount > 0 && !allEligibleSelected;

  const goToReviewStep = () => {
    if (!selectedBill || totalSelectedUnits <= 0 || !mayReturnBill) return;
    setChangedNote(null);
    setError(null);
    setIssuedDocument(null);
    // Nothing to put back or write off: the choice is not drawn, so an earlier "Damaged" does not stay behind it.
    if (comingBack.length === 0) setRestock(true);
    setStep(2);
  };

  const submitReturn = async (acknowledgeIssuedDocument = false) => {
    if (!selectedBill || totalSelectedUnits <= 0 || !mayReturnBill || busy || money === null) return;
    // "Something else" is a reason only with words; every way to confirm (including "Return anyway") stops here without them.
    if (reasonCode === 'other' && !reason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const overrideReturnWindow = !billWindow.eligible && viewerIsOwner;
      // One id per return as the desk has it on screen: pressing Return again (or a retry after a lost answer) sends the
      // same id and the server returns nothing more; changing a line, the condition, the way or the note makes a new one.
      requestRef.current = requestIdFor(
        requestRef.current,
        JSON.stringify({ bill: selectedBill.key, items, restock, refundMode, reason: reason.trim(), reasonCode, overrideReturnWindow }),
      );
      const res = await api.returnSaleProducts(visitKeyFromGroupKey(selectedBill.key), {
        items,
        // An older API has not been asked, and takes no notice of it.
        expectedRefundMinor: money.totalMinor,
        restock,
        refundMode,
        reason: reason.trim() || undefined,
        // "Other" is a reason only with words: the note is them.
        // The note is the reason's words only for "something else"; for the others it stays the shopkeeper's own note.
        ...(reasonCode ? { reasonCode, ...(reasonCode === 'other' && reason.trim() ? { reasonText: reason.trim() } : {}) } : {}),
        idempotencyKey: requestRef.current.id,
        ...(acknowledgeIssuedDocument ? { acknowledgeIssuedDocument: true } : {}),
        ...(overrideReturnWindow ? { overrideReturnWindow: true } : {}),
      });
      requestRef.current = null;
      setCompletedResult(res);
      setStep('done');
      onReturned(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'document_issued') {
        // An issued invoice is not changed by a return: say so, and let the desk decide.
        const number = (err.body as { documentNumber?: unknown } | undefined)?.documentNumber;
        setIssuedKind(issuedDocKind(err.body));
        setIssuedDocument(typeof number === 'string' ? number : '');
      } else if (err instanceof ApiError && err.code === 'refund_changed') {
        // Somebody else returned a piece of this bill since: nothing was recorded, and the new figure is confirmed again.
        quote.askAgain();
        setIssuedDocument(null);
        setError(t('refundChanged'));
      } else if (err instanceof ApiError && err.code === 'return_qty_exceeded') {
        await readBillAgain();
      } else {
        setError(err instanceof ApiError ? err.message : tc('sheet.saveFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  // What the items recorded do not come to is the service charge's; an older API does not say what each took with it.
  const doneChargeMinor =
    completedResult && completedResult.items.every((it) => it.taxMinor !== undefined)
      ? completedResult.refundMinor - completedResult.items.reduce((n, it) => n + it.refundMinor + (it.taxMinor ?? 0), 0)
      : 0;

  const goBackFromHeader = () => {
    if (step === 2) {
      setStep(1);
      setIssuedDocument(null);
      setError(null);
      return;
    }
    if (typeof window !== 'undefined' && window.innerWidth <= 860 && mobileStep === 'bill') {
      setMobileStep('list');
      setIssuedDocument(null);
      setScanNotice(null);
      setError(null);
      return;
    }
    onClose();
  };

  const formatBillWhen = (b: ReturnableSaleBill) =>
    `${formatDate(new Date(`${b.dayISO}T12:00:00`), undefined, locale)}, ${formatTime(b.startAt, timezone)}`;

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div
        className={`sheet sls-return-sheet is-step-${step} is-mobile-${mobileStep}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('title', { product: nouns.product })}
        ref={dialogRef}
      >
        <div className="sheet-grab" />

        {/* Header with Back button, title, 2-step progress indicator, Scanner ready pill, and Close */}
        <div className="sls-ret-head">
          {step !== 'done' ? (
            <button
              type="button"
              className="icon-btn sls-ret-back-btn"
              onClick={goBackFromHeader}
              disabled={busy}
              aria-label={tc('back')}
            >
              <IconArrowLeft />
            </button>
          ) : null}
          <span className="sls-ret-head-icon" aria-hidden="true">
            <IconReturn />
          </span>
          <div className="sls-ret-head-copy">
            <h2 className="sls-ret-title">{t('title', { product: nouns.product })}</h2>
            <p className="sls-ret-sub">
              {step === 2 ? t('subtitleReview') : step === 'done' ? t('subtitleDone') : t('subtitle')}
            </p>
          </div>

          <div className="sls-ret-steps" aria-label={t('title', { product: nouns.product })}>
            <button
              type="button"
              className={`sls-ret-step-pill ${step === 1 ? 'is-active' : 'is-done'}`}
              disabled={step !== 2 || busy}
              onClick={() => {
                if (step === 2 && !busy) setStep(1);
              }}
            >
              <span className="sls-ret-step-num" aria-hidden="true">
                {step === 1 ? '1' : <IconCheck />}
              </span>
              <span className="sls-ret-step-lbl">{t('stepSelect')}</span>
            </button>
            <span className={`sls-ret-step-line ${step !== 1 ? 'is-done' : ''}`} aria-hidden="true" />
            <div className={`sls-ret-step-pill ${step === 2 ? 'is-active' : step === 'done' ? 'is-done' : ''}`}>
              <span className="sls-ret-step-num" aria-hidden="true">
                {step === 'done' ? <IconCheck /> : '2'}
              </span>
              <span className="sls-ret-step-lbl">{t('stepReview')}</span>
            </div>
          </div>

          {step === 1 ? (
            <span className="sls-ret-scan-ready">
              <IconBarcode />
              <span>{t('scanReady')}</span>
            </span>
          ) : null}
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tc('close')}>
            <IconClose />
          </button>
        </div>

        {/* STEP 1: SELECT ITEMS */}
        {step === 1 ? (
          <div className="sls-ret-split is-step-1">
            {/* Left column: Search + Recent bills */}
            <div className="sls-ret-left">
              <div className="sls-ret-search-box">
                <label className="search-wrap sls-ret-search">
                  <IconSearch />
                  <input
                    type="search"
                    className="search-input search-input-bare"
                    placeholder={t('scanPlaceholder')}
                    value={query}
                    autoFocus={autoFocusField()}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setScanNotice(null);
                    }}
                    onKeyDown={handleSearchKeyDown}
                  />
                  <span className="sls-ret-search-barcode" aria-hidden="true">
                    <IconBarcode />
                  </span>
                </label>
              </div>

              <div className="sls-ret-sec-head sls-ret-left-head">
                <span className="sls-ret-sec-title is-sentence">
                  {query.trim() ? t('matchingBills') : t('recentProductBills')}
                </span>
                <span className="sls-ret-sec-meta">{t('windowPolicy', { window: returnWindowDays })}</span>
              </div>

              {matchingBills.length === 0 ? (
                <div className="sls-ret-empty">
                  {query.trim() ? t('noMatchingBills', { q: query.trim() }) : t('noProductBills')}
                </div>
              ) : (
                <div className="sls-ret-bill-list">
                  {matchingBills.map((b) => {
                    const win = computeReturnWindow(b.dayISO, todayISO, returnWindowDays);
                    const remUnits = b.products.reduce((s, p) => s + lineRemainingQty(p), 0);
                    const totalUnits = b.products.reduce((s, p) => s + Number(p.qty || 0), 0);
                    const prdPaidMinor = b.productsPaidMinor ?? b.products.reduce((s, p) => s + Number(p.paidMinor || 0), 0);
                    const disabled = (!win.eligible && !viewerIsOwner) || remUnits <= 0;
                    const active = selectedBill?.key === b.key;
                    return (
                      <button
                        key={b.key}
                        type="button"
                        className={`sls-ret-bill-card ${active ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                        onClick={() => selectBill(b, query.trim())}
                      >
                        <span className="sls-ret-bill-doc-icon" aria-hidden="true">
                          <IconReceipt />
                        </span>
                        <div className="sls-ret-bill-body">
                          {/* Jira GRW-745 FR-08 — a table's bill and a takeaway no longer look alike: named by table or token first. */}
                          {/* Owner, 2026-12-02 — a shop's bill is named by its own number, the one on the customer's bill. */}
                          {shopBills && b.billNo ? (
                            <span className="sls-ret-bill-place is-token">{t('billNo', { no: b.billNo })}</span>
                          ) : b.tableName || typeof b.tokenNo === 'number' ? (
                            <span className={`sls-ret-bill-place ${b.tableName ? 'is-table' : 'is-token'}`}>
                              {b.tableName ? `${t('dineIn')} · ${b.tableName}` : `${t('takeaway')} · ${t('tokenNo', { n: String(b.tokenNo).padStart(2, '0') })}`}
                            </span>
                          ) : null}
                          <strong className="sls-ret-bill-client">{b.clientName}</strong>
                          <span className="sls-ret-bill-when">
                            {/* A shop's card is already headed by the bill's number. */}
                            {shopBills && b.billNo ? '' : `${b.billNo ? billName(b) : `#${formatBillRef(b.key)}`} · `}
                            {formatBillWhen(b)}
                          </span>
                          <span className="sls-ret-bill-count">{t('itemsCount', { n: totalUnits })}</span>
                        </div>
                        <div className="sls-ret-bill-aside">
                          <strong className="sls-ret-bill-amt">{formatMoney(String(prdPaidMinor))}</strong>
                          <span
                            className={`sls-ret-win-pill ${
                              remUnits <= 0 ? 'is-muted' : win.eligible ? 'is-ok' : 'is-expired'
                            }`}
                          >
                            {remUnits <= 0
                              ? t('allReturned')
                              : win.eligible
                                ? t('windowDaysShort', { left: win.daysLeft })
                                : t('windowEnded', { window: win.windowDays })}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right column: Selected bill details + Items table + Step 1 footer */}
            <div className="sls-ret-right">
              {!selectedBill ? (
                <div className="sls-ret-right-empty">
                  <p>{t('noProductBills')}</p>
                </div>
              ) : (
                <>
                  <div className="sls-ret-scroll">
                    <div className="sls-ret-selected-bill">
                      <span className="sls-avatar">{initials(selectedBill.clientName)}</span>
                      <div className="sls-ret-selected-meta">
                        <strong>{selectedBill.clientName}</strong>
                        <span>
                          {billName(selectedBill)} · {formatBillWhen(selectedBill)}
                        </span>
                      </div>
                      <div className="sls-ret-bulk-btns">
                        {mayReturnBill && returnableLines.length > 0 ? (
                          <>
                            {totalSelectedUnits > 0 ? (
                              <button
                                type="button"
                                className="sls-ret-link-btn is-muted"
                                onClick={clearSelectedProducts}
                              >
                                {t('clearSelection')}
                              </button>
                            ) : null}
                            <button type="button" className="sls-ret-link-btn" onClick={selectAllProducts}>
                              {t('returnAll')}
                            </button>
                          </>
                        ) : (
                          <span className="sls-ret-win-pill is-expired">
                            {!billWindow.eligible
                              ? t('windowEnded', { window: billWindow.windowDays })
                              : t('allReturned')}
                          </span>
                        )}
                        {onViewBill ? (
                          <button
                            type="button"
                            className="sls-ret-view-bill-btn"
                            onClick={() => onViewBill(selectedBill.key)}
                          >
                            <span>{t('viewBill')}</span>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                              <polyline points="15 3 21 3 21 9" />
                              <line x1="10" y1="14" x2="21" y2="3" />
                            </svg>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {!billWindow.eligible && viewerIsOwner && returnableLines.length > 0 ? (
                      <div className="sls-ret-owner-override" role="status">
                        <IconAlert />
                        <span>{t('ownerOverrideBanner', { window: billWindow.windowDays })}</span>
                      </div>
                    ) : null}

                    {selectedLines.map(({ line, id }) =>
                      whyLess(id) ? (
                        <div key={id} className="sls-ret-scan-notice" role="status">
                          {line.name}: {whyLess(id)}
                        </div>
                      ) : null,
                    )}
                    {quoteProblem}

                    {changedNote ? (
                      <div className="sls-ret-error" role="alert">
                        {changedNote}
                      </div>
                    ) : null}
                    {scanNotice ? (
                      <div className="sls-ret-scan-notice" role="status">
                        {scanNotice}
                      </div>
                    ) : null}

                    <div className="sls-ret-table-wrap">
                      <table className="sls-ret-table">
                        <thead>
                          <tr>
                            <th>
                              <label className="sls-ret-th-check">
                                <input
                                  type="checkbox"
                                  className="sls-ret-checkbox"
                                  aria-label={t('returnAll')}
                                  disabled={!mayReturnBill || returnableLines.length === 0 || busy}
                                  checked={allEligibleSelected}
                                  ref={(el) => {
                                    if (el) el.indeterminate = someEligibleSelected;
                                  }}
                                  onChange={() => {
                                    if (allEligibleSelected) clearSelectedProducts();
                                    else selectAllProducts();
                                  }}
                                />
                                <span>{t('colProduct', { product: nouns.Product })}</span>
                              </label>
                            </th>
                            {showCodes ? <th>{t('colSku')}</th> : null}
                            <th className="is-num">{t('colPurchased')}</th>
                            <th className="is-num">{t('colAlreadyReturned')}</th>
                            <th className="is-center">{t('colReturnNow')}</th>
                            <th className="is-right">{t('colRefundAmount')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedBill.products.map((p, idx) => {
                            const id = lineReturnId(p);
                            const remaining = lineRemainingQty(p);
                            const alreadyRet = Number(p.returnedQty || 0);
                            const selectedQty = Math.min(remaining, Math.max(0, qtyByLine[id] ?? 0));
                            const lineRefund = selectedQty > 0 ? money?.rows[id]?.minor : 0;
                            const skuOrCode = p.sku ?? p.barcode ?? '—';
                            const canPickRow = mayReturnBill && remaining > 0 && !busy;
                            return (
                              <tr
                                key={`${id}-${idx}`}
                                className={`sls-ret-tr ${selectedQty > 0 ? 'is-picked' : ''} ${
                                  remaining <= 0 ? 'is-exhausted' : ''
                                }`}
                              >
                                <td data-label={t('colProduct', { product: nouns.Product })}>
                                  <div className="sls-ret-prd-cell">
                                    <label className="sls-ret-pick">
                                      <input
                                        type="checkbox"
                                        className="sls-ret-checkbox"
                                        aria-label={p.name}
                                        disabled={!canPickRow}
                                        checked={selectedQty > 0}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            setLineQty(p, remaining);
                                          } else {
                                            setLineQty(p, 0);
                                          }
                                        }}
                                      />
                                    </label>
                                    <span className="sls-ret-prd-thumb" aria-hidden="true">
                                      <IconProducts />
                                    </span>
                                    <strong className="sls-ret-line-name" title={p.name}>
                                      {p.name}
                                    </strong>
                                  </div>
                                </td>
                                {showCodes ? (
                                  <td data-label={t('colSku')} className="sls-ret-sku-cell">
                                    {skuOrCode}
                                  </td>
                                ) : null}
                                <td data-label={t('colPurchased')} className="is-num">
                                  {p.qty}
                                </td>
                                <td data-label={t('colAlreadyReturned')} className="is-num">
                                  {alreadyRet}
                                </td>
                                <td data-label={t('colReturnNow')} className="is-center">
                                  {remaining <= 0 ? (
                                    <span className="sls-ret-exhausted-pill">
                                      <IconMinus />
                                      <span>{t('allReturned')}</span>
                                    </span>
                                  ) : mayReturnBill ? (
                                    <div className="sls-ret-stepper">
                                      <button
                                        type="button"
                                        className="sls-ret-step-btn"
                                        aria-label={t('lessAria', { name: p.name })}
                                        disabled={selectedQty <= 0 || busy}
                                        onClick={() => setLineQty(p, selectedQty - 1)}
                                      >
                                        <IconMinus />
                                      </button>
                                      <span className="sls-ret-step-val" aria-live="polite">
                                        {selectedQty}
                                      </span>
                                      <button
                                        type="button"
                                        className="sls-ret-step-btn"
                                        aria-label={t('moreAria', { name: p.name })}
                                        disabled={selectedQty >= remaining || busy}
                                        onClick={() => setLineQty(p, selectedQty + 1)}
                                      >
                                        <IconPlus />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="sls-ret-win-pill is-expired">
                                      {t('windowEnded', { window: billWindow.windowDays })}
                                    </span>
                                  )}
                                </td>
                                <td data-label={t('colRefundAmount')} className="is-right">
                                  <strong className="sls-ret-line-refund">{say(lineRefund)}</strong>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="modal-actions sls-ret-foot">
                    <div className="sls-ret-foot-summary">
                      <span className="sls-ret-foot-label">
                        {t('itemsSelectedSummary', { items: selectedItemsCount })}
                      </span>
                      <strong className="sls-ret-foot-amount">{say(money?.totalMinor)}</strong>
                      {alsoInTotal ? <span className="sls-ret-foot-label">{alsoInTotal}</span> : null}
                    </div>
                    <div className="sls-ret-foot-btns">
                      <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
                        {t('cancelBtn')}
                      </button>
                      <button
                        type="button"
                        className="btn sls-ret-continue-btn"
                        disabled={totalSelectedUnits <= 0 || !mayReturnBill || busy}
                        onClick={goToReviewStep}
                      >
                        {t('continueBtn')}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}

        {/* STEP 2: REVIEW & REFUND */}
        {step === 2 && selectedBill ? (
          <div className="sls-ret-split is-step-2">
            {/* Left column: Bill details + Items being returned + Total refund */}
            <div className="sls-ret-left is-review-left">
              <div className="sls-ret-review-sec">
                <h3 className="sls-ret-review-heading">{t('billDetails')}</h3>
                <div className="sls-ret-review-bill-card">
                  <span className="sls-avatar sls-ret-review-avatar">{initials(selectedBill.clientName)}</span>
                  <div className="sls-ret-review-bill-meta">
                    <strong>{selectedBill.clientName}</strong>
                    <span>{billName(selectedBill)}</span>
                    <span>{formatBillWhen(selectedBill)}</span>
                  </div>
                </div>
              </div>

              <div className="sls-ret-review-sec sls-ret-review-items-sec">
                <h3 className="sls-ret-review-heading">{t('itemsBeingReturned', { n: selectedLines.length })}</h3>
                <div className="sls-ret-review-items-list">
                  {selectedLines.map(({ line, id, qty, unitMinor }) => (
                    <div key={id} className="sls-ret-review-item">
                      <span className="sls-ret-prd-thumb is-lg" aria-hidden="true">
                        <IconProducts />
                      </span>
                      <div className="sls-ret-review-item-info">
                        <strong>{line.name}</strong>
                        {line.sku || line.barcode ? (
                          <span>{t('skuLabel', { sku: line.sku ?? line.barcode ?? '' })}</span>
                        ) : null}
                        <span>{t('eachPrice', { price: formatMoney(String(unitMinor)) })}</span>
                        {gstWords(money?.rows[id]?.taxMinor ?? 0) ? <span>{gstWords(money?.rows[id]?.taxMinor ?? 0)}</span> : null}
                        {whyLess(id) ? <span className="sls-ret-gone-note">{whyLess(id)}</span> : null}
                        {counted && line.productGone ? <span className="sls-ret-gone-note">{t('productGone')}</span> : null}
                        {counted && notTaken(line, qty) ? <span className="sls-ret-gone-note">{notTaken(line, qty)}</span> : null}
                      </div>
                      <div className="sls-ret-review-item-right">
                        <span>{t('qtyShort', { n: qty })}</span>
                        <strong>{say(money?.rows[id]?.minor)}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sls-ret-review-total">
                <span>{t('totalRefundLabel')}</span>
                <strong>{say(money?.totalMinor)}</strong>
                {alsoInTotal ? <span>{alsoInTotal}</span> : null}
              </div>
            </div>

            {/* Right column: Condition + Refund method + Reason + Confirm footer */}
            <div className="sls-ret-right">
              <div className="sls-ret-scroll">
                {/*
                  * NOT `hidden={!counted}`: `.sls-ret-condition { display: flex }` in 99-sales.css outranks the user
                  * agent's `[hidden] { display: none }`, so the attribute was set and the block drawn anyway — a
                  * kitchen was still asked to put a dish back on a shelf it does not have, and a source-reading
                  * test for the attribute passed the whole time. Found by opening the sheet. Not rendered at all,
                  * which is what the rest of this vertical does and what no stylesheet can undo.
                  */}
                {!counted || comingBack.length === 0 ? null : (
                <div className="sls-ret-condition">
                  <div className="sls-ret-field-head">
                    <span className="sls-ret-field-title">{t('conditionLabel')}</span>
                    <span className="sls-ret-info-icon" aria-hidden="true">
                      <IconInfo />
                    </span>
                  </div>
                  <div className="sls-ret-cond-grid" role="radiogroup" aria-label={t('conditionLabel')}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={restock}
                      className={`sls-ret-cond-opt ${restock ? 'is-on' : ''}`}
                      onClick={() => setRestock(true)}
                    >
                      <span className="sls-ret-cond-icon" aria-hidden="true">
                        <IconPackages />
                      </span>
                      <div className="sls-ret-cond-copy">
                        <strong>{t('restockShelf')}</strong>
                        {/* Returns QA 13 Nov 2026 — "that size's count" only when a size is coming back; a plain product goes back on the shelf. */}
                        <span>{t(comingBack.some(({ line }) => line.variantId) ? 'restockShelfHint' : 'restockShelfHintPlain')}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!restock}
                      className={`sls-ret-cond-opt ${!restock ? 'is-on is-damaged' : ''}`}
                      onClick={() => setRestock(false)}
                    >
                      <span className="sls-ret-cond-icon" aria-hidden="true">
                        <IconAlert />
                      </span>
                      <div className="sls-ret-cond-copy">
                        <strong>{t('damagedOpened')}</strong>
                        <span>{t('damagedOpenedHint')}</span>
                      </div>
                    </button>
                  </div>
                  {/* The size beside the choice, so nobody puts back — or writes off — the wrong one (the line's name carries its size). */}
                  <span className="sls-ret-reason-count" role="status">
                    {restock ? t('puttingBack', { items: comingBack.map(({ line, qty }) => `${line.name} × ${qty}`).join(', ') }) : t('writingOff', { items: comingBack.map(({ line, qty }) => `${line.name} × ${qty}`).join(', ') })}
                  </span>
                </div>
                )}

                <div className="sls-ret-condition">
                  <span className="sls-ret-field-title">{t('refundModeLabel')}</span>
                  <div className="sls-ret-mode-grid" role="radiogroup" aria-label={t('refundModeLabel')}>
                    {offeredRefundModes.map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={refundMode === m}
                        className={`sls-ret-mode-opt ${refundMode === m ? 'is-on' : ''}`}
                        onClick={() => {
                          setRefundMode(m);
                          setIssuedDocument(null);
                        }}
                      >
                        <RefundModeIcon mode={m} />
                        <strong>{t(`refundModes.${m}`)}</strong>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sls-ret-condition">
                  <span className="sls-ret-field-title">{t('whyLabel')}</span>
                  <div className="pf-chips sls-ret-why" role="group" aria-label={t('whyLabel')}>
                    {RETURN_REASONS.filter((c) => c !== 'size' || billHasSizes || reasonCode === 'size').map((c) => (
                      <button key={c} type="button" className={`pf-chip ${reasonCode === c ? 'pf-chip-on' : ''}`} aria-pressed={reasonCode === c} disabled={busy} onClick={() => {
                          setReasonCode((cur) => (cur === c ? null : c));
                          setIssuedDocument(null);
                        }}>
                        {tReasons(c)}
                      </button>
                    ))}
                  </div>
                  {reasonCode === 'other' && !reason.trim() ? <span className="sls-ret-reason-count">{t('whyOtherNeeds')}</span> : null}
                  {needsWriteOffReason ? <span className="sls-ret-reason-count">{t('whyWriteOffNeeds')}</span> : null}
                </div>

                <label className="sls-ret-reason-field">
                  <span className="sls-ret-field-title">{t(reasonCode === 'other' ? 'reasonNeeded' : 'reasonLabel')}</span>
                  <textarea
                    className="sls-ret-reason-textarea"
                    placeholder={t('reasonPlaceholder')}
                    maxLength={200}
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <span className="sls-ret-reason-count">{reason.length}/200</span>
                </label>

                {issuedDocument !== null ? (
                  <div className="sls-ret-error" role="alert" ref={warningRef}>
                    <p>
                      {issuedDocument
                        ? t('documentIssuedBody', { number: issuedDocument, doc: issuedKind })
                        : t('documentIssuedBodyNoNumber', { doc: issuedKind })}
                    </p>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={busy || (reasonCode === 'other' && !reason.trim())}
                      onClick={() => void submitReturn(true)}
                    >
                      {t('documentIssuedGo')}
                    </button>
                  </div>
                ) : null}

                {quoteProblem}
                {error ? (
                  <div className="sls-ret-error" role="alert" ref={errorRef}>
                    {error}
                  </div>
                ) : null}
              </div>

              <div className="modal-actions sls-ret-foot is-step-2-foot">
                <div className="sls-ret-foot-btns">
                  <button
                    type="button"
                    className="btn btn-ghost sls-ret-foot-back"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setIssuedDocument(null);
                      setStep(1);
                    }}
                  >
                    <IconArrowLeft />
                    <span>{t('backBtn')}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={totalSelectedUnits <= 0 || !mayReturnBill || busy || money === null || (reasonCode === 'other' && !reason.trim()) || needsWriteOffReason}
                    onClick={() => void submitReturn()}
                  >
                    {busy
                      ? t('saving')
                      : money !== null && money.totalMinor > 0
                        ? t('confirmWithAmount', { amount: formatMoney(String(money.totalMinor)) })
                        : t('confirm')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* POST-CONFIRMATION RECEIPT VIEW (only shown after backend transaction succeeds) */}
        {step === 'done' && completedResult && selectedBill ? (
          <div className="sls-ret-done-wrap">
            <div className="sls-ret-done-card">
              <div className="sls-ret-done-head">
                <span className="sls-ret-done-badge" aria-hidden="true">
                  <IconCheck />
                </span>
                <div>
                  <h3 className="sls-ret-done-title">{t('doneTitle')}</h3>
                  <p className="sls-ret-done-sub">
                    {selectedBill.billNo ? billName(selectedBill) : t('doneRef', { ref: formatBillRef(completedResult.visitKey) })} · {selectedBill.clientName} ·{' '}
                    {t(`refundModes.${completedResult.refundMode}`)}
                  </p>
                </div>
                <strong className="sls-ret-done-total">{formatMoney(String(completedResult.refundMinor))}</strong>
              </div>

              <div className="sls-ret-done-items">
                {completedResult.items.map((it) => (
                  <div key={it.lineId ?? it.productId} className="sls-ret-done-item">
                    <div>
                      <strong>{it.name}</strong>
                      <span>
                        {t('qtyShort', { n: it.qty })}
                        {/* The condition is a count's word. A kitchen was never asked it, and the API answers
                            `restocked: false` for want of a shelf — saying "Damaged" there would be untrue. */}
                        {counted ? <> · {wentBack(it)}</> : null}
                      </span>
                    </div>
                    <strong>{formatMoney(String(it.refundMinor + (it.taxMinor ?? 0)))}</strong>
                  </div>
                ))}
                {doneChargeMinor > 0 ? (
                  <div className="sls-ret-done-item">
                    <div>
                      <strong>{t('serviceCharge')}</strong>
                    </div>
                    <strong>{formatMoney(String(doneChargeMinor))}</strong>
                  </div>
                ) : null}
              </div>
              {completedResult.items.some((it) => it.sizeRemoved) ? (
                <p className="sls-ret-reason-count" role="status">
                  {t('sizeRemovedNote')}
                </p>
              ) : null}
            </div>

            <div className="modal-actions sls-ret-foot is-step-2-foot">
              <div className="sls-ret-foot-btns">
                <button type="button" className="btn btn-ghost" onClick={() => window.print()}>
                  <IconPrint />
                  <span>{t('printReceipt')}</span>
                </button>
                <button type="button" className="btn" onClick={onClose}>
                  {t('doneBtn')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
