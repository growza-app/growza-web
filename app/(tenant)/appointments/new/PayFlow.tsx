'use client';

import { deletedCustomer, type RefusedNumber } from '../../lib/deleted-customer';
import { RestoreCustomer } from '../../components/RestoreCustomer';
import Link from '../../../shared/AppLink';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { largeAmountCeiling, MONEY_RULES_VERSION } from '../../lib/money';
import { api, ApiError, formatMoney } from '../../lib/api';
import { carryLeftHref, fixVisitHref, nextCustomerHref } from '../../lib/pay-token';
import type { AddonGroup, Appointment, Offer, PaymentMode, Product, ProductCategory, Provider, Service, TillSize } from '../../lib/api-types';
import type { QueueEntry } from '../../lib/home-types';
import { receiptRows, splitSized, type ReceiptRow } from '../../lib/receipt-text';
import { thankYouFrom } from '../../lib/social-links';
import { ANSWER_LIMIT_MS } from '../../lib/answer-limit';
import { billFactsOf, billFactsWithin, billGoesByNumber, taxInsideOfLines, tokenOnBill, type TaxInside } from '../../lib/bill-number';
import { numberAloneIsACustomer, shopSaleNeedsNoName } from './walk-in-sale';
import { nameOrNumber, queueName, realName } from '../../lib/name-or-number';
import { useFitToWindow } from '../../lib/use-fit-to-window';
import { displayPhone } from '../../lib/phone';
import { formatDate } from '../../lib/format';
import { RedeemRow } from '../../components/RedeemRow';
import { useRewardQuote, type HeldPoints } from '../../lib/use-reward-quote';
import { ServicePhoto } from '../../components/ServicePhoto';
import { ProductPhoto } from '../../components/ProductPhoto';
import { ALL_CATEGORIES, DeskProductCategories, NO_CATEGORY } from '../../products/DeskProductCategories';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useBranch } from '../../components/BranchProvider';
import { HeaderBranchPicker } from '../../components/HeaderBranchPicker';
import { PAYMENT_MODES } from '../../lib/payment-modes';
import { useLabel } from '../../components/LabelsProvider';
import { nounInSentence, pickNoun } from '../../lib/nouns';
import { useNouns } from '../../lib/use-nouns';
import { LargeAmountDeclined, useLargeAmountGuard } from '../../components/LargeAmountConfirm';
import { useAreas, useMayUse, useSession } from '../../components/SessionProvider';
import { GuestNameForm } from './GuestNameForm';
import { IconArrowLeft, IconCheck, IconClose, IconDelivery, IconDineIn, IconEdit, IconLock, IconMinus, IconPayCard, IconPayCash, IconPayOther, IconPayUpi, IconPlus, IconSearch, IconTakeaway, IconUserPlus, IconContacts } from '../../components/icons';
import { orderTypeFromUrl, writeOrderTypeToUrl } from '../../lib/order-type-url';
import { barTabShown, usePosTypeBar } from '../../pos/pos-type-bar';
import { FormModeSwitch } from './FormModeSwitch';
import { ClientSheet } from './ClientSheet';
import { guestFromPhoneBook, hasPhoneBook, type PhoneBookOutcome } from '../../lib/phone-book';
import { Keypad } from './Keypad';
import { ServiceSheet } from '../../components/ServiceSheet';
import { BillCard, BillRows, itemsOnBill, lineKey, lineMinor, type BillLine as Line } from './BillCard';
import { bookedLines, heldBookedLines, payBooked, tokenLines } from './booked-lines';
import { joinRow, offersOnBill, priceRow, rowPiece, spread, worthMinor } from './row-price';
import { PosBillRows } from './PosBillRows';
import { DeskServiceGrid } from './DeskServiceGrid';
import { DeskUnpaid } from './DeskUnpaid';
import { useBarcodeScan } from '../../lib/barcode-scan';
import { cameraAfterScan, planScans, type ScanProblem } from '../../lib/scan-plan';
import { flyToBill, scanTone, toneFor, wakeScanSound } from '../../lib/scan-feedback';

type ScanAddLike = ReturnType<typeof planScans>['add'][number];
import { canAddSize, groupProductLines, rungUpLines, slipSums, hasSizes, productLineKey, quickBarcode, sizedName, sizePriceMinor, QUICK_PREFIX } from '../../lib/till-sizes';
import { gstAdjustments, receiptHeadOf, receiptItems } from '../../lib/offline-receipt';
import type { ReceiptHead } from '../../lib/tills';
import { expiredRefusal, expiryKey, leftToSell, maySellExpired, noteFor, refusedForExpiry, withSellAnyway, type ExpiredNote } from '../../lib/till-expiry';
import { ExpiryNote } from './ExpiryNote';
import { hasAreaPrices, withAreaPrices, type AreaPricing } from '../../lib/area-prices';
import { gstOnTop } from '../../lib/gst-on-top';
import { useBillOffers, type OffersAnswer } from '../../lib/use-bill-offers';
import { CouponRow, OfferLines } from './CouponRow';
import { SizeSheet } from './SizeSheet';
import { ScanBarcodeButton } from '../../components/ScanBarcode';
import { ChoiceSheet, type DishChoice } from './ChoiceSheet';
import { useAddonsOn } from '../../components/SessionProvider';
import { AppOrderNoSheet } from './AppOrderNoSheet';
import { orderNoAfter } from './app-order-no';
import { queueScan, takeScans } from '../../lib/scan-queue';
import { countsReadAt, draftKeyOf, freshHeld, HELD_BILLS_MAX, heldBillsKey, heldStamp, loadHeldBills, saveHeldBills } from '../../lib/held-bills';
import { BUZZ, buzz, remember, remembered, setSoundOn, SOUND_EVENT, SOUND_KEY } from '../../lib/pay-feedback';
import { dropCarry, takeCarry } from '../../lib/till-carry';
import { whileStillAt } from '../../lib/branch-answer';
import { nextSeedN, seedAfterScans, type SearchSeed } from './scan-seed';
import { PaymentDone } from '../../components/PaymentDone';
import { PrintStatusLine, TillPrintActions, useTicketPrinter, type OfflineSlipJob } from '../../components/TicketPrinter';
import { notGotText, pendingSlips, slipJobsOf, SLIP_HOLD_MS, type SlipSent } from '../../lib/print/offline-slips';
import { TableMap } from '../../pos/TableMap';
import { RoomKeeperBar } from '../../pos/RoomKeeperBar';
import { OfflineTableSheet } from '../../pos/OfflineTableSheet';
import { keepTableRound, noteRoundSlips, roomIsKept, roomIsOffline, useRoom } from '../../lib/room-store';
import { TableBillSheet } from '../../pos/TableBillSheet';
import type { BillShown } from '../../pos/pos-helpers';
import { useWaiter } from '../../pos/waiter';
import type { DiningTable } from '../../lib/api';
import type { CheckoutResponse, KitchenSlips, KitchenTicketDto, VisitRewards } from '../../lib/api-types';
import { receiptRewardsFrom } from '../../lib/receipt-rewards';
import { guestName, slipsOf } from '../../lib/print/from-api';
import type { BillData } from '../../lib/print/ticket';
import { changedWords, tableMovedOn, tableOnce } from '../../lib/sent-again';
import { useSalesMenu } from '../../lib/use-sales-menu';
import { hasOrderQueue } from '../../lib/areas';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SameVisitDialog } from '../../components/SameVisitDialog';
import { addedWords, extrasFor, keepForBooking, SAME_VISIT_PARAM, takeForBooking } from '../../lib/same-visit-carry';
import { useBackCloses } from '../../lib/back-closes';
import { twinWords, waitingTwin } from '../../lib/same-sale';
import type { StoredBill } from '../../lib/offline-bill-check';
import { appOrderKeptHere, usePickup } from '../../lib/pickup-store';
import { hasLastWord, lostAfter, neverArrived, noAnswer, type LostSend, tillLetter, deviceKey, useAnsweredAs, useOfflineOrders, useOfflineTill, useOnline, type AnsweredSale } from '../../lib/offline-till';
import { keep, noteSlips } from '../../lib/offline-bills';
import { leaveTill, setNoAnswer } from '../../lib/no-internet';
import { refreshWhenFree, markBillOnTill } from '../../lib/open-bill';
import { ASK_AGAIN_MS, claimHeldBill, copyForTill, daysOver, dropHeldBill, expiredOnDay, hasCopy, heldKept, keepHeldBill, lessSold, lessWaiting, onCopy, pricesRead, readBookings, SLOW_MS, tillOpen } from '../../lib/till-copy';
import { bookedToday, bookingZone, clockWords, paidHere, readDayList, sameVisitAs, type DayListRead, type DayVisit } from '../../lib/till-bookings';
import { QuickItemSheet, type QuickItemTyped } from './QuickItemSheet';
import { heldFirst, HeldBillsSheet } from './HeldBillsSheet';
import { OfflineTillBar, RefusedBillDialog } from '../../components/OfflineTillBar';
import { useTillPerson } from '../../components/TillPerson';
import { customerHash, rememberCustomer, signFor, signTextFor } from '../../lib/till-people';
import { DiscountSheet } from './DiscountSheet';
import { freeBillBlock, isFreeBill, shownPercent } from './bill-discount';
import { FreeBillReason } from './FreeBillReason';
import { paidOnBill, totalForDue } from './paid-amount';

/**
 * Record payment in three taps (owner, 2026-10-09).
 *
 * The one-page form asks five things at once — who, which stylist, which of fifty services, how they paid, Mark
 * done — through two search boxes, and the amount is not on the screen until a service is picked. An owner who does
 * not read well gets stuck at the first box. This is the same sale asked the way Square, PhonePe and Khatabook ask
 * it: one question per screen, pictures and numbers where there were words, and nothing to type.
 *
 *   ① What did they get?   — photo tiles of the services most sold here; tap one, it is on the bill
 *   ② How did they pay?    — three tiles the height of a thumb; tapping one IS the save
 *   ③ Done                 — the amount, large, and said aloud; the bill to send on WhatsApp
 *
 * Phones only. The desk at a desktop keeps the full form, and `?full=1` opens it on a phone for the sale this
 * cannot write (a package, a price per line, a client to add by name). The save is `POST /counter-sales`, the one
 * call the full form makes for a sale with no chair (GRW-293) or for a token (GRW-403), so nothing here invents a
 * second way of recording money.
 */

const inWholeView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });

/**
 * Jira GRW-796 — the device could not keep the bill: it stays open, and the till says so. A TypeError, as the failed connection
 * that led here is: whether the bill may be saved already is judged by that (`lostAfter`).
 */
class BillNotKept extends TypeError {
  /** Jira GRW-805 — `nameMissing`: a salon's bill of services names the guest (FR-8). Jira GRW-806 — `bookingChanged`: a booking's service taken off offline. */
  constructor(readonly words: 'writeFailed' | 'keepFailed' | 'pricesOver' | 'rulesMissing' | 'nameMissing' | 'visitOffers' | 'bookingChanged' | 'bookingDay', readonly days = 0) {
    super(words);
  }
}

/** The sale, once the API has it. Kept whole so the done screen never re-reads state that moved on. */
interface Sale {
  appointmentId: string;
  tokenNo: number | null;
  totalMinor: number;
  mode: PaymentMode;
  /** How it was paid, in the owner's words: "Cash", or "Cash ₹800 · UPI ₹499" for a bill paid two ways. */
  paidBy: string;
  /** Owner, 2026-10-24 — an app's order took no money here: "₹300 order from Swiggy", not "₹300 received". */
  title?: string;
  bill: ReceiptRow[];
  /** QA 2026-12-12 — the same bill with the points a number typed after payment earned. */
  billWith?: (rewards: VisitRewards) => ReceiptRow[];
  phone: string | null;
  summary: string;
  /** The visit's own day in the salon's zone — what "Fix a mistake" needs to find it in the list. */
  day: string;
  /** Only products were sold: the id is a sale's, not a booking's, so there is nothing in Bookings to open. */
  productOnly: boolean;
  /** Jira GRW-713 — the KOT this order sent to the kitchen, for Print KOT on the done screen. Absent with no kitchen. Jira GRW-733 — one per station. */
  kot?: KitchenSlips;
  /** Jira GRW-808 — taken with no internet: the till's own slips, one per station (Print KOT prints them again, marked COPY). */
  offlineSlips?: OfflineSlipJob[];
  /** Where the order came from: 'counter' or a delivery app. The KOT names it. */
  channel: string;
  /** Jira GRW-716 — taken with no internet: its till's token ("A12") and the receipt the till printed itself. */
  offlineToken?: string;
  receipt?: BillData;
  /** QA 2026-12-29 — kept on this device, not sent yet: what this screen shows once the server has it, under its own number. */
  savedAs?: (r: AnsweredSale, billNo: string | null, taxInside?: TaxInside | null) => Partial<Sale>;
}

/**
 * Who the sale is for (owner, 2026-10-10 — a name is required before the sale can be recorded).
 *
 * `none` is the starting state and the one the Next button refuses. It used to be `walkIn`, a shared anonymous
 * row every unnamed sale was written against; the owner's decision, stated twice, is that a salon should know
 * who it served. Taken with open eyes: a name with no number cannot be matched to anything, so two Rameshes are
 * two rows and a returning Ramesh is a third. The number — when the client gives one — is what makes them one
 * person, which is why the sheet still asks for it and why ③ still offers to keep it.
 *
 * Owner, 2026-12-29 — at a shop, `none` is also a bill that may be paid: a bill of products needs no customer name
 * there, and is recorded as the branch's walk-in sale (`shopSaleNeedsNoName`). This replaces the shop part of the
 * owner's 2026-11-22 rule (Jira GRW-747). A salon's bill, and any bill with a service on it, still needs a name.
 */
type Client =
  | { kind: 'none' }
  | { kind: 'named'; name: string; /** Jira GRW-716 — a new guest's number, kept on the order when the guest was added offline. */ phone?: string | null }
  | { kind: 'existing'; id: string; name: string | null; phone: string | null };

/** The tiles on ①: enough to cover a salon's everyday menu, few enough that each is the size of a thumb. */
const TILES = 8;

/** A price in the keypad: whole rupees as they were, paise kept (₹99.50 is "99.5", never rounded up to 100 by pressing ✓). */
const rupeesText = (minor: number): string => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));
/** The counter-sale route takes 1–30 lines (`MAX_VISIT_LINES` in the API; was 12 until Jira GRW-572). */
const MAX_LINES = 30;
/** The phone remembers two things for the next sale: who did it, and whether the done screen speaks. */
const STYLIST_KEY = 'growza.pay.stylist';

const PAY_ICONS: Record<PaymentMode, ReactNode> = {
  cash: <IconPayCash />,
  card: <IconPayCard />,
  upi: <IconPayUpi />,
  other: <IconPayOther />,
};

/** The same shape `NewVisitSheet` sends: a key per attempt, so a retry after a lost response is not a second sale. */
function newAttemptKey(): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}


/** Jira GRW-745 — the icon beside each way of eating, so the type is never said by colour alone. */
function TypeIcon({ type }: { type: 'dine_in' | 'takeaway' | 'delivery' }) {
  return <span className="pf-type-icon" aria-hidden="true">{type === 'dine_in' ? <IconDineIn /> : type === 'delivery' ? <IconDelivery /> : <IconTakeaway />}</span>;
}

/** A changed total, spread over the lines by list price — it lives beside the row's price now (`row-price.ts`); kept exported from here. */
export { spread };

export function PayFlow({
  token: tokenNow,
  tokenGone,
  visit: visitNow,
  visitGone = false,
  providerId,
  timezone,
  backTo,
  wide = false,
  initialTab,
  carry: carryAsked = false,
  carryAt = null,
  productsOnly = false,
  heading,
  nextTokenNo,
  hideHead,
  leaveRef,
  homeRef,
  onSaleCompleted,
  onOpenQueue,
  onPayTable,
  reloadKey = 0,
  addingTo = null,
  inactive = false,
}: {
  /** A waiting token being paid: its client, branch and services are the answer to ①. */
  token?: QueueEntry;
  tokenGone: boolean;
  /**
   * Owner, 2026-10-10 — a BOOKING being settled, in place of the till that used to open over it.
   *
   * Everything on ① is filled in from it: who it is, who did it, what they had and what it was booked at. All
   * of it stays editable, because what was booked and what happened are different things often enough.
   *
   * The write is the difference and it is not cosmetic. A walk-in's payment CREATES the visit; a booking's
   * payment COMPLETES rows that already exist. Recording a sale here would leave the booking `confirmed` for
   * ever beside a second visit for the same work — the money right and the calendar wrong.
   */
  visit?: { appointment: Appointment; legs: Appointment[] };
  /** The booking named is no longer settleable — settled elsewhere, moved, cancelled. */
  visitGone?: boolean;
  /** The signed-in person's own chair, when they have one: the stylist ① starts on. */
  providerId: string | null;
  timezone: string;
  backTo?: '/appointments' | '/products' | '/sales' | '/orders';
  /**
   * Jira GRW-572 — a laptop ≥1101px: the same till laid out in three panels (who · what · the bill), with the
   * payment tiles beside the bill so ② is not a screen of its own. Same state, same `pay()`, same two writes.
   */
  wide?: boolean;
  /** Open directly on the Products tab (desk) or Products sheet chip (phone), e.g. from Home's Sell product button. */
  initialTab?: 'products';
  /** GRW-805 round 7 (C4) — opened by the one-page form's "Add products to this bill" (`carry=1`): its bill is in `till-carry.ts`. */
  carry?: boolean;
  /** Round 8 — the form's branch, from the link's `location=`: the till opens there for the carry. */
  carryAt?: string | null;
  /** Retail / Sell product page (`/products/sell`): client + product categories on the left, product shelf in the middle, bill + payment on the right. */
  productsOnly?: boolean;
  /**
   * Jira GRW-616 — the till's own name when it is opened under another address: a shop's `/orders/new` says what a shop
   * says. Absent is "Sell product" (`payFlow.sellTitle`), so every address that has always opened this till reads as it did.
   */
  heading?: string;
  /** Daily sequential token number for today's POS queue. */
  nextTokenNo?: number | null;
  /**
   * Owner, 2026-11-03 — the POS draws this flow's header itself, in the bar at the very top of the screen.
   * The title row said "Take an order" under a tab already reading Sell, and cost a row the phone did not have.
   */
  hideHead?: boolean;
  /** Where the POS's own Back button reaches `leave`, so moving the control changes nothing it does. */
  leaveRef?: { current: (() => void) | null };
  /**
   * Owner, 2026-11-26 (option A) — how the phone till's ⋮ "Back to Home" asks this till what leaving would drop: the
   * number of lines on the bill being made (0 = nothing, go straight Home).
   */
  homeRef?: { current: (() => number) | null };
  /** Notifies the POS shell when a sale completes so the live token queue updates immediately. */
  onSaleCompleted?: (saleId: string) => void;
  /** Opens the POS Queue tab directly when the desk taps "View Queue" on the queued-order confirmation banner. */
  onOpenQueue?: () => void;
  /**
   * Owner, 17 Nov 2026 — "these options should be as we have without tables": a table's Take payment opens the same
   * payment screen a Pickup order is paid on (ways to pay, split, discount, points, QR, the guest), not three buttons.
   */
  onPayTable?: (bill: { saleId: string; tableName: string; shown: BillShown }) => void;
  /** Incremented after a return or exchange on POS so the product shelf refreshes its live stock counts in place. */
  reloadKey?: number;
  /**
   * Owner, 9 Nov 2026 — the Queue's "Add items": what is picked here goes onto an order already waiting for payment
   * (same token, paid for once) instead of becoming a new sale. No guest and no payment step: the order has both.
   */
  addingTo?: {
    tokenLabel: string;
    onAdd: (products: Array<{ productId: string; variantId?: string; qty: number; paidMinor: number }>) => Promise<void>;
    onStop: () => void;
  } | null;
  /**
   * Owner, 9 Nov 2026 — kept on the page but not in front of anyone (the POS keeps the Sell till mounted, with its
   * half-built bill, while "Add items" uses a second one). Hidden, it must not answer the keyboard or a scanner:
   * F8 would ring up a bill nobody can see, and a scanned code would land in it.
   */
  inactive?: boolean;
}) {
  const t = useTranslations('payFlow');
  const ts = useTranslations('payFlow.size');
  const tcr = useTranslations('chrome');
  const nv = useNewVisitCopy();
  const locale = useLocale();
  const tNouns = useTranslations('nouns');
  const router = useRouter();
  const session = useSession();
  // Jira GRW-803 — who takes the money now: the one picked with a till PIN with no internet, else the one signed in.
  const tillPerson = useTillPerson();
  /*
   * Review 2026-12-29 — the booking this bill pays, kept for the life of the bill. The page is read again when the desk comes back
   * to it, and a booking whose payment was saved with its answer lost is not open any more: the prop went, and the next tap sold
   * the same lines as a new visit. Next customer and Hold let go of it; Resume brings it back.
   */
  const [visit, setVisit] = useState(visitNow);
  /** The waiting token it pays, kept in the same way: without it the same bill went as nobody's, and was refused as changed. */
  const [token, setToken] = useState(tokenNow);
  // Is there a count behind what the till sells? False for a kitchen, which cooks a dish when it is ordered: nothing
  // here is ever refused or hidden for stock, and no tile says how many are left.
  const areas = useAreas();
  // Owner, 2026-12-01 — a shop numbers its WhatsApp bill at payment: stock counted and no bookings. A kitchen and a
  // salon only name a number a printed bill already has, so their returns and their invoice series stay as they were.
  const countedShelf = billGoesByNumber(areas);
  // Owner, 2026-12-29 — where a bill of products needs no customer name (`walkInSale`, below): a shop, never a salon.
  // Before this a shop asked for a name on every sale (owner, 2026-11-22, Jira GRW-747). Read from the session's own
  // answer and not from `countedShelf`: that one is also true of a salon while the platform's booking flag is off,
  // where the API still asks for the name (code review, 2026-12-29). An older API says nothing, and a name is asked.
  const shopNoName = areas.saleNeedsNoName === true;
  const counted = areas.stock;
  /*
   * Owner, 2026-10-24 — where this order came from: the counter, or one of the business's delivery apps (Swiggy and
   * Zomato for a restaurant; none for anyone else, so nothing below shows). An app's order is paid to the app, so the
   * till asks no way of paying and needs no guest; the app's order number is kept with it when the desk types it.
   */
  const apps = productsOnly ? (areas.deliveryApps ?? []) : [];
  const [orderFrom, setOrderFrom] = useState<string>('counter');
  const [appOrderNo, setAppOrderNo] = useState('');
  const [orderNoOpen, setOrderNoOpen] = useState(false);
  const fromApp = apps.includes(orderFrom) ? orderFrom : null;
  /** The desk's own change of app. A held bill or a draft sets both itself. */
  const pickFrom = (next: string) => {
    setAppOrderNo((no) => orderNoAfter(orderFrom, next, no));
    setOrderFrom(next);
  };
  /** "Swiggy", "Zomato" — the app's own name, which is the same in every language. */
  const appWord = (app: string) => (app === 'swiggy' || app === 'zomato' ? t(`from.apps.${app}`) : app);
  const branch = useBranch();
  /*
   * Jira GRW-720 — a branch that seats its guests asks first how the guest is eating: Dine-in, Takeaway, or Delivery
   * (only where the business has a delivery app). Dine-in is where a fresh till opens; the tab chosen then stays for the
   * next order on this device until the page is opened again (BR-04). A branch that does not seat guests sees none of
   * this — its till is exactly as it was (BR-01).
   */
  const [orderTab, setOrderTabState] = useState<'dine_in' | 'takeaway' | 'delivery'>(() => orderTypeFromUrl() ?? 'dine_in');
  /** Jira GRW-745 FR-02 — the type is in the address: a refresh or Back keeps it. Written in place, no navigation. */
  const setOrderTab = (next: 'dine_in' | 'takeaway' | 'delivery') => {
    setOrderTabState(next);
    writeOrderTypeToUrl(next);
  };
  /*
   * Jira GRW-721 — the table this order is for: picked on the map, then the dish grid as always, and "Send to kitchen"
   * puts the dishes on that table's bill (a new one, or the round onto the one running). The bill of a busy table
   * opens in a sheet over the map. `mapKey` makes the map read again the moment the till changed something.
   */
  /** The table being ordered for; `billId` when the till opened its bill to add a round (QA 2026-11-16: refused if it moved). */
  /** Jira GRW-732 — `seated` when the till opened a Seated table to take its first order (the server checks nobody seated it since). */
  // Jira GRW-734 — `pricing`: the table's area's own prices, shown on its dishes (the server prices the round the same way).
  const [atTable, setAtTable] = useState<{ id: string; label: string; billId?: string; seated?: boolean; pricing?: AreaPricing } | null>(null);
  const [guests, setGuests] = useState<number | null>(null);
  const [seating, setSeating] = useState(false);
  const [billOf, setBillOf] = useState<{ table: DiningTable; area: string; pricing?: AreaPricing } | null>(null);
  const [mapKey, setMapKey] = useState(0);
  /** What the till just did at a table, said in full: "Sent to kitchen · T3", "T3 paid · ₹640", "T1 moved to T3." */
  const [tableSent, setTableSent] = useState<string | null>(null);
  const tTables = useTranslations('posTables');
  const tPrint = useTranslations('print');
  // Jira GRW-723 — a waiter's till is the room only: Dine-in, no type tabs, and an "off" screen where the branch seats nobody.
  const waiter = useWaiter();
  const providerNoun = useLabel('provider', 'Staff member');
  // The person paying, in the vertical's own word — Guest at a restaurant, Customer at a shop.
  const clientNoun = pickNoun(locale, useLabel('customer', 'Client'), tNouns('customer'));
  const productsNoun = useLabel('products', 'Products');
  // Round 4 (Q1) — the vertical's word in English, the language's own otherwise (`pickNoun`).
  const productsWord = pickNoun(locale, productsNoun, tNouns('products'));
  // Restaurant QA 2026-10-24 — one of what the till sells, in the business's word: "Tap a dish", "Sell dish".
  const nouns = useNouns();
  const { guard, dialog } = useLargeAmountGuard();

  // The branch this sale lands at: the token's, else the one the header has chosen, else the only one.
  /*
   * The branch this payment belongs to: the token's, the BOOKING's, then whatever the header is showing.
   *
   * Jira GRW-380 — a visit is settled at its own branch's menu, at its own branch's prices. The booking's
   * branch was missing from this chain when bookings started settling here (owner, 2026-10-10): a desk with
   * the header on MG Road, settling an Indiranagar booking, would have added extras from the wrong menu.
   */
  /*
   * GRW-805 round 9 (2) — the one-page form's branch, for its bill (`carry=1&location=`): this page's only, like a token's. The header's
   * remembered branch is not changed (GRW-377: the form's branch is for this visit), so a link cannot move the dashboard.
   */
  const carryBranch = carryAsked && carryAt && session?.branches?.some((b) => b.id === carryAt) ? carryAt : null;
  const location = token?.locationId ?? visit?.appointment.locationId ?? carryBranch ?? branch.choice ?? branch.one ?? session?.branches?.[0]?.id ?? null;
  // Jira GRW-809 — what this till's queue holds, for a delivery app's number rung up twice.
  const { copy: pickupCopy } = usePickup(session?.tenantId, location);
  // Jira GRW-720 — after `location`, which it reads (it sat above it once, and the till did not open: caught by the e2e run).
  const tablesHere = productsOnly && Boolean(session?.branches?.find((b) => b.id === location)?.tableOrders);
  // Jira GRW-807 — the room kept on this device, and whether this till runs it with no internet (never a waiter's, BR-5).
  const room = useRoom(tablesHere && location ? location : null, { mayRun: !waiter, tenantId: session?.tenantId, userId: session?.userId, name: session?.name });
  /*
   * Owner, 2026-11-23 — "when we switch off the table, it moves to the old design: only remove the dine-in tab and keep the
   * takeaway tab as it is". A restaurant (`areas.tables`: one that may seat guests) keeps the order-type switch, Pickup and
   * the one-row bar whether or not this branch seats its guests; `tablesHere` still decides Dine-in and the table map.
   * Salons and shops never had the switch and still have none.
   */
  const typesHere = productsOnly && Boolean(session?.areas?.tables);
  // Owner, 17 Nov 2026 — at a restaurant the till's Queue is called Pickup (PosClient's `qk`).
  const qk = <K extends string>(key: K): K | `${K}Pickup` => (typesHere ? `${key}Pickup` : key);
  // No Dine-in where the branch does not seat its guests: a till that would open on it (the default, or ?type=dine_in) opens on Takeaway.
  // Only once the branch is known (`branch.ready`): before that `location` is the first branch, which may not seat guests when the chosen one does.
  const branchKnown = Boolean(token || visit) || branch.ready;
  useEffect(() => {
    if (branchKnown && typesHere && !tablesHere && orderTab === 'dine_in') setOrderTab('takeaway');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOrderTab is a plain function remade every render; the four values decide.
  }, [branchKnown, typesHere, tablesHere, orderTab]);
  // Jira GRW-716 — this till's letter while online. What it kept offline is sent by the shell (Jira GRW-797).
  const tillBranches = useMemo(() => (session?.branches ?? []).map((b) => b.id), [session?.branches]);
  // Jira GRW-805 — a salon's walk-in till keeps bills offline too: it has its letter as a shop's till does.
  useOfflineTill(productsOnly || (!visit && !token) ? location : null, session?.branches?.find((b) => b.id === location)?.name ?? null);
  const branchName = (session?.branches?.length ?? 0) > 1 ? (session?.branches?.find((b) => b.id === location)?.name ?? null) : null;
  /*
   * The QR to hold up here, if the owner has uploaded one (owner, 2026-10-11).
   *
   * `/me` resolves it per branch — this branch's own, else the business-wide one — and sends it only to the
   * roles that stand at the till, so there is nothing to decide or to hide here: a URL means show the screen,
   * null means UPI records the payment as it always did. An API a deploy behind sends no field, which reads as
   * null and leaves the old behaviour in place.
   *
   * It is a signed URL minted in a one-hour window (`SIGNING_WINDOW_MS`), so the copy `/me` handed this page is
   * good for at least an hour and is byte-identical between renders, which is what lets the browser cache it.
   */
  const paymentQr = branch.branches.find((b) => b.id === location)?.paymentQrUrl ?? null;
  const googleReviewUrl =
    branch.branches.find((b) => b.id === location)?.googleReviewUrl ??
    session?.branches?.find((b) => b.id === location)?.googleReviewUrl ??
    null;

  /*
   * A QR that is recorded but will not draw (owner, 2026-10-13: "it's showing blank").
   *
   * `/me` says there is one, so the tile opens this screen — and then the picture is a 317px hole: the file
   * behind the URL is gone, or the phone is offline. An owner holding that up to a customer has nothing to say.
   * The image tells us by failing, and the screen then says what is wrong and where to fix it.
   */
  const [qrBroken, setQrBroken] = useState(false);
  const [step, setStep] = useState<'what' | 'how' | 'qr' | 'done'>('what');
  const [services, setServicesNow] = useState<Service[] | null>(productsOnly ? [] : null);
  /**
   * GRW-805 round 9 (1) — the branch the services on screen are the menu of. The list is not emptied when the branch changes, so the
   * form's bill is read only against its own branch's menu, not the one before it (every line "not on this menu").
   */
  const [servicesAt, setServicesAt] = useState<string | null>(null);
  /*
   * GRW-805 round 11 — a shelf read again after a sale or a refusal is the branch's it was asked for. Answered after the till has moved
   * (Next customer leaving the form's branch, a token from another branch), it is not put on the branch now on screen.
   */
  const locationNow = useRef(location);
  useEffect(() => {
    locationNow.current = location;
  }, [location]);
  const productsFor = (at: string | null) => whileStillAt<Product[]>(at, () => locationNow.current, setProducts);
  const setServicesFor = (at: string | null, rows: Service[] | null) => {
    setServicesNow(rows);
    setServicesAt(at);
  };
  const [ranked, setRanked] = useState<string[] | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  /** Whether the branch's people have come back yet — an empty list means nothing until they have. */
  const [providersKnown, setProvidersKnown] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  /*
   * Jira GRW-745 — a phone has no room beside the order-type switch: a tap on a locked choice says why (a laptop says it
   * beside the switch, always). Cleared when the order is free to change type again (no table, no dish).
   */
  const [typeNudge, setTypeNudge] = useState(false);
  const typeLocked = atTable !== null || lines.length > 0;
  useEffect(() => {
    if (!typeLocked) setTypeNudge(false);
  }, [typeLocked]);
  /*
   * Owner, 2026-11-22 ("go D") — on the POS the switch is drawn in the POS's own bar (the one row on top), and the POS is
   * told which type the till is on, so it can open New order / Pickup under Takeaway. The Add items till never is.
   */
  const typeBar = usePosTypeBar();
  const reportType = typeBar?.onTypeShown;
  const typeInBar = Boolean(typeBar?.slot) && typesHere && !token && !waiter && !addingTo;
  useEffect(() => {
    if (!reportType || addingTo || token) return;
    reportType(typeInBar ? orderTab : null);
  }, [reportType, typeInBar, orderTab, addingTo, token]);
  /*
   * Owner, 2026-11-21 — the Delivery tab always has an app chosen. Opened from the address (`?type=delivery`), kept for the
   * next order after a sale, or before the branch's apps had loaded, it had none: the bill said "Delivery · Delivery" and
   * no chip was on. The first app is the one the tab's own tap already picks.
   */
  const firstApp = apps[0];
  useEffect(() => {
    if (typesHere && orderTab === 'delivery' && !apps.includes(orderFrom) && firstApp) setOrderFrom(firstApp);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `apps` is a fresh array each render; `firstApp` carries it.
  }, [typesHere, orderTab, orderFrom, firstApp]);
  /** Jira GRW-572 — the branch's priced combos, for the wide till's Packages tab. Empty until read, and on a phone. */
  const [offers, setOffers] = useState<Offer[]>([]);
  /** Owner, 2026-10-14 — the branch's shelf (migration 0115): the Products tab on the desk, a chip in the phone's sheet. */
  const [menuProducts, setProducts] = useState<Product[]>([]);
  /** Jira GRW-804 (FR-3) — the shop's day now: a till selling from its copy judges "expired" by it, from the batches' dates (D7). */
  const [shopDay, setShopDay] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()));
  /** Jira GRW-804 (FR-1, FR-2) — when the counts on screen were read: the server's answer, or the copy's own time. */
  const [stockAsOf, setStockAsOf] = useState<number | null>(null);
  /** Jira GRW-734 — the menu at the price this order pays: a table's area's own prices, else the menu (takeaway, delivery). */
  const pricedProducts = useMemo(() => withAreaPrices(menuProducts, atTable?.pricing), [menuProducts, atTable?.pricing]);
  const products = useMemo(() => (pricedProducts.some((p) => p.batches || p.sizes?.some((z) => z.batches)) ? expiredOnDay(pricedProducts, shopDay) : pricedProducts), [pricedProducts, shopDay]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [productsFailed, setProductsFailed] = useState(false);
  /** Jira GRW-712 — see `groupsOf`. */
  const addonsOn = useAddonsOn();
  const [addonGroups, setAddonGroups] = useState<{ groups: AddonGroup[]; products: Record<string, string[]> } | null>(null);
  /** Jira GRW-800 — the products on screen are the ones this device keeps. */
  const [sellsFromCopy, setSellsFromCopy] = useState(false);
  /**
   * Jira GRW-805 — a salon's walk-in billed at the counter: with no internet, its services, packages and staff come from the copy too. Not a
   * booking or a token being paid: those need the server.
   */
  const walkInTill = !productsOnly && !visit && !token;
  /** Jira GRW-806 — and a booking of today's list: its payment is taken from the copy too, with no internet. */
  const copyTill = walkInTill || (!productsOnly && Boolean(visit) && !token);
  /** Jira GRW-805 — no internet, and no services in this device's copy: the till was never opened online since it sold services. */
  const [servicesMissing, setServicesMissing] = useState(false);
  const [productCategories, setProductCategories] = useState<ProductCategory[]>([]);
  const [productCategory, setProductCategory] = useState<string>(ALL_CATEGORIES);
  const [client, setClient] = useState<Client>({ kind: 'none' });
  /*
   * Owner, 2026-12-12 (loophole L4) — a guest picked from the phone book is saved under the phone's own name for them
   * ("Bhavna Didi", "Sharma Plumber"), and that name then goes on Guests, Reports and the bill. The pick stays one
   * tap; the chip gets a way to put the name right, there and then.
   */
  const mayEditClient = useMayUse('client.edit');
  const seesClients = useMayUse('clients.list');
  const [nameEdit, setNameEdit] = useState<{ value: string; busy: boolean; failed: boolean } | null>(null);
  const saveName = async () => {
    if (!nameEdit || nameEdit.busy || client.kind !== 'existing') return;
    const name = realName(nameEdit.value);
    if (!name || name === (client.name ?? '')) return setNameEdit(null);
    setNameEdit({ ...nameEdit, busy: true, failed: false });
    try {
      await api.updateCustomer(client.id, { name });
      setClient({ ...client, name });
      setNameEdit(null);
    } catch {
      setNameEdit({ value: nameEdit.value, busy: false, failed: true });
    }
  };
  /**
   * Owner, 2026-11-22 (Jira GRW-747) — "Take payment now" at a kitchen's till: the desk chose to be paid there and then
   * with nobody named (the bill goes on the branch's Walk-in). Keep payment pending stays the first choice.
   */
  const [payNowNoGuest, setPayNowNoGuest] = useState(false);
  /** The wide till's bill panel: kept to the window so Complete sale is never below it (owner, 2026-11-22). */
  const [wideRight, setWideRight] = useState<HTMLElement | null>(null);
  useFitToWindow(wideRight, wide && productsOnly);
  /*
   * Jira GRW-648 — what this client has in reward points, and whether the desk is spending them.
   *
   * Null covers every case where there is nothing to offer: no client named yet, a business with points
   * switched off, a client with too few to spend on this bill, or a read that failed. All four draw nothing,
   * which is what the till looked like yesterday.
   */
  const [stylistId, setStylistId] = useState<string | null>(null);
  const [override, setOverride] = useState<number | null>(null);
  /** Owner, 2026-11-15 — the percentage the counter gave, when it gave one; named on the bill only while it still holds. */
  const [discountPct, setDiscountPct] = useState<number | null>(null);
  /*
   * Jira GRW-735 — a coupon typed at payment, and whether the counter's own discount beat it (BR-01: the larger is
   * kept). `couponLost` holds the coupon's name while the discount stands, so the row can say why nothing came off.
   */
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [couponLost, setCouponLost] = useState<string | null>(null);
  /** QA, 2026-12-29 — the coupon beat a discount (or was as large), which then came off the bill: the row goes on saying why. */
  const [couponWon, setCouponWon] = useState<'coupon' | 'same' | null>(null);
  /** Jira GRW-736 — the points this bill spends, as last quoted: GST added on top is worked out after them. */
  const [pointsAsked, setPointsAsked] = useState(0);
  const [discountOpen, setDiscountOpen] = useState(false);
  /** Jira GRW-725 — why the owner is giving the whole bill free; asked only while the bill is ₹0. */
  const [freeReason, setFreeReason] = useState('');
  const [keypad, setKeypad] = useState<string | null>(null);
  /** Owner, 2026-10-14 — the bill row the keypad is pricing; null means it is pricing the whole total. */
  /** Owner, 2026-12-29 — `one`: the figure typed is ONE piece's (a row of two or more, all one price) and `list` a piece's list price; else both are the row's. */
  const [keypadFor, setKeypadFor] = useState<{ key: string; name: string; list: number; one: boolean } | null>(null);
  const [whoOpen, setWhoOpen] = useState<false | 'find' | 'add'>(false);
  /*
   * Owner, 2026-12-12 (option A) — sell to somebody in the phone book. A contacts button sits in the guest bar where the
   * phone can open its contacts (Android Chrome); one tap there and one tap on a person puts them on the bill: found by
   * their number if they are already a guest, added if not. Only a contact that needs a look opens the guest sheet, with
   * the contact already in its fields (`bookCheck`).
   */
  const [bookReady, setBookReady] = useState(false);
  const [bookBusy, setBookBusy] = useState(false);
  const [bookCheck, setBookCheck] = useState<Extract<PhoneBookOutcome, { check: unknown }>['check'] | null>(null);
  useEffect(() => setBookReady(hasPhoneBook()), []);
  const closeWho = () => {
    setWhoOpen(false);
    setBookCheck(null);
  };
  const fromPhoneBook = async () => {
    const out = await guestFromPhoneBook(location, () => setBookBusy(true));
    setBookBusy(false);
    if (!out) return;
    if ('picked' in out) {
      const c = out.picked;
      setClient(c.id === null ? { kind: 'named', name: c.name ?? '', phone: c.waPhone } : { kind: 'existing', id: c.id, name: c.name, phone: c.waPhone });
      return;
    }
    setBookCheck(out.check);
    setWhoOpen('add');
  };
  const [menuOpen, setMenuOpen] = useState(initialTab === 'products' && !wide && !productsOnly);
  /** Jira GRW-805 (round 4, Q1) — the menu opened from the Products row opens on the products. */
  const [menuKind, setMenuKind] = useState<'products' | undefined>(initialTab);
  const [billOpen, setBillOpen] = useState(false);
  const [saving, setSaving] = useState<PaymentMode | null>(null);
  /*
   * Owner, 2026-10-14 — a bill paid two ways (₹800 cash, the rest by UPI).
   *
   * `splitting` is the tiles asking "which way first?"; a tap then opens the keypad (`splitKeypad`) for how much
   * came that way; `firstWay` holds the answer, and the NEXT tile is the rest — tapping it is the save, as a
   * tile always is. One extra question, asked only by the owner who taps "Paid two ways"; the three-tap sale
   * is untouched. A first amount that covers the bill is simply a bill paid one way.
   */
  const [splitting, setSplitting] = useState(false);
  const [splitKeypad, setSplitKeypad] = useState<PaymentMode | null>(null);
  const [splitAmount, setSplitAmount] = useState('');
  const [firstWay, setFirstWay] = useState<{ mode: PaymentMode; minor: number } | null>(null);
  const [selectedMode, setSelectedMode] = useState<PaymentMode | null>(null);
  const [badMode, setBadMode] = useState(false);
  const [reason, setError] = useState<string | null>(null);
  /*
   * Jira GRW-807 (blind QA) — the table a refusal of the table was about ("This table's bill has moved…"): said there only. Another table
   * opened, the words go; the bill's lines stay as they always have.
   */
  const tableRefusedAt = useRef<string | null>(null);
  const openTableId = atTable?.id ?? null;
  useEffect(() => {
    if (tableRefusedAt.current && tableRefusedAt.current !== openTableId) {
      tableRefusedAt.current = null;
      setError(null);
    }
  }, [openTableId]);
  /** What Next asked for and did not get. Null until Next is tapped; each half clears itself once answered. */
  const [missing, setMissing] = useState<{ client: boolean; service: boolean } | null>(null);
  const [sale, setSale] = useState<Sale | null>(null);
  /*
   * Owner, 2026-11-23 — "at the final screen we don't need this and New order and Pickup", then "hide it there too" (How did
   * they pay?): the switch is drawn only while the dishes are picked, so on these two screens the POS bar steps aside.
   */
  const reportAside = usePosTypeBar()?.onBarAside;
  const aside = step === 'done' && sale !== null ? 'paid' : step === 'how' || step === 'qr' ? 'paying' : null;
  useEffect(() => {
    if (!reportAside || addingTo || token) return;
    reportAside(aside);
    return () => reportAside(null);
  }, [reportAside, aside, addingTo, token]);
  const [sound, setSound] = useState(true);
  const [attemptKey, setAttemptKey] = useState(newAttemptKey);
  /*
   * Review 2027-01-01 (#2) — when this try of the form was first sent: a retry after a lost answer sends the same time with the same key, so
   * a table round stays one change (the server's words of an action leave the time out too).
   */
  const attemptAt = useRef<{ key: string; at: string } | null>(null);
  const takenAtOf = (key: string): string => {
    if (attemptAt.current?.key !== key) attemptAt.current = { key, at: new Date().toISOString() };
    return attemptAt.current.at;
  };
  /*
   * Review 2026-12-29 — a new bill has a new key: Clear all, Back out of the bill, the next customer, and (here) another branch,
   * once no send is on its way. Editing the bill keeps it, its last line taken off included.
   */
  const keyBranch = useRef(location);
  useEffect(() => {
    if (token || saving !== null || keyBranch.current === location) return;
    keyBranch.current = location;
    setAttemptKey(newAttemptKey());
  }, [location, token, saving]);
  // The last send with no answer: while the till has its key, "may already be saved" stays on screen, before any new reason.
  const [lost, setLost] = useState<LostSend | null>(null);
  const lostWords = lost?.key === attemptKey ? lost.words : undefined;
  const salesMenu = useSalesMenu();
  // QA 2026-12-29 — the server refused this bill as changed since it was sent (a booking's: as paid). Only a new bill, or the booking, helps.
  // Its words are kept by key, and stay as long as the bill does: an earlier version of it is saved, whatever goes wrong next.
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const refusedWords = refusals[attemptKey];
  const refused = refusedWords !== undefined;
  // "No internet", in the words of the business: only a kitchen has a queue and tables.
  const notKept = t(hasOrderQueue(areas) ? 'offline.notKept' : 'offline.notKeptShop');
  /** QA 2026-12-29 — a payment that failed may be somebody else's, or one's own: who is still to pay is read again. */
  const [unpaidRead, setUnpaidRead] = useState(0);
  const online = useOnline();
  /**
   * Jira GRW-804 — a shop's till with no internet: from its copy, or with the page open and the line gone. Its counts are its own (FR-1), a
   * tile at 0 says "as of" and may still be sold after one question (FR-2), and a code it does not know may be a quick item (FR-5).
   */
  const offlineNow = productsOnly && counted && (sellsFromCopy || !online);
  /** Jira GRW-805 — a salon's walk-in till with no internet: who is free is not known here. */
  const diaryUnknown = walkInTill && (sellsFromCopy || !online);
  // "9:10 am"; with its day when that was not today ("29 Dec, 9:10 am").
  const asOfWords =
    stockAsOf === null
      ? ''
      : new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
          timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true,
          ...(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(stockAsOf)) === shopDay ? {} : { day: 'numeric', month: 'short' }),
        }).format(new Date(stockAsOf));
  // FR-3 — the day moves on with no internet: past midnight a batch of yesterday's date is expired (D7). Checked each minute while offline.
  useEffect(() => {
    if (!offlineNow) return;
    const tick = () => setShopDay(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()));
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [offlineNow, timezone]);
  useEffect(() => {
    if (online) setError((was) => (was === notKept ? null : was));
  }, [online, notKept]);
  const tokenFilled = useRef(false);
  const whoChips = useRef<HTMLDivElement>(null);

  // The chosen person stays in view: a row of faces scrolls sideways, and the one just picked from the sheet is first.
  useEffect(() => {
    whoChips.current?.querySelector('.pf-chip-on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [client]);

  // Round 4 of GRW-805 — the lit stylist stays in view too: a remembered one may sit past the edge of the row at 344px.
  const stylistChips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stylistChips.current?.querySelector('.pf-chip-on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [stylistId, providersKnown]);

  // Refresh shelf stock counts in place when a return or exchange is recorded in the POS sheet above this till.
  useEffect(() => {
    if (!reloadKey) return;
    // A table paid on the POS's payment screen: the room reads again, so its tile is free.
    setMapKey((k) => k + 1);
    let gone = false;
    void api
      .products(location)
      .then((rows) => {
        if (!gone) setProducts(rows);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [reloadKey, location]);

  // The menu, the people, the latest clients — three reads, all at once, none blocking the others.
  useEffect(() => {
    let gone = false;
    setProductsLoaded(false);
    setProductsFailed(false);
    setProductCategory(ALL_CATEGORIES);
    /*
     * Jira GRW-800 — no internet, or none that answers in time: what this device keeps, all three from the one copy, so nothing is half
     * new. The server's answer, whenever it comes, takes its place.
     */
    let arrived = false;
    /*
     * Jira GRW-805 (FR-1) — a salon's walk-in: the services, packages and staff of the copy. No diary is on the device (D3), so nobody is
     * shown as free or busy. A copy with none: the till says to open it once online.
     */
    // Review of GRW-805 (CR7) — each from the server by itself: staff that came never stops the copy's services standing in for ones that did not.
    let servicesArrived = false;
    let staffArrived = false;
    // Review round 2 (R2) — the copy's staff alone: the staff request can fail while the services came.
    const staffFromCopy = (copy: NonNullable<Awaited<ReturnType<typeof copyForTill>>>) => {
      if (!copyTill || gone || staffArrived) return;
      const salon = copy.salon;
      setProviders(salon ? salon.staff.map((p) => ({ id: p.id, displayName: p.displayName, photoUrl: p.photoUrl, locationId: location ?? undefined, title: p.title, sortOrder: p.sortOrder })) : []);
      setProvidersKnown(true);
    };
    const salonFromCopy = (copy: NonNullable<Awaited<ReturnType<typeof copyForTill>>>) => {
      if (!copyTill || gone) return;
      const salon = copy.salon;
      if (!servicesArrived) {
        setServicesMissing(!salon);
        setServicesFor(location, salon ? salon.services.map((x) => ({ ...x, bufferBeforeMin: 0, bufferAfterMin: 0, currency: 'INR' })) : []);
        if (salon && wide) {
          setOffers(salon.packages.map((o) => ({ ...o, locationId: location ?? undefined, description: null, active: true, sortOrder: null, updatedAt: '', bookingsCount: 0, revenueMinor: '0' })));
        }
      }
      staffFromCopy(copy);
    };
    const fromCopy = async (): Promise<boolean> => {
      const copy = (productsOnly || copyTill) && location ? await copyForTill(location) : null;
      if (!copy || gone) return Boolean(copy);
      salonFromCopy(copy);
      if (arrived) return true;
      setProducts(copy.products);
      setStockAsOf(copy.at);
      if (productsOnly) setProductCategories(copy.categories);
      if (addonsOn) setAddonGroups(copy.addons);
      setProductsLoaded(true);
      setSellsFromCopy(true);
      return true;
    };
    const slow = setTimeout(() => void fromCopy(), SLOW_MS);
    void api
      .products(location)
      .then(async (rows) => {
        // Jira GRW-804 (FR-9) — the server's counts, less the bills that still wait here: a number never jumps up and down.
        const shelf = location ? await lessWaiting(location, rows) : rows;
        if (!gone) {
          arrived = true;
          if (location) pricesRead(location);
          setProducts(shelf);
          setStockAsOf(countsReadAt());
          setProductsLoaded(true);
          setSellsFromCopy(false);
        }
      })
      .catch(async (e: unknown) => {
        if (neverArrived(e) && (await fromCopy())) return;
        if (!gone) {
          setProducts([]);
          setProductsFailed(true);
          setProductsLoaded(true);
        }
      })
      .finally(() => clearTimeout(slow));
    if (productsOnly && location) {
      void api
        .productCategories(location)
        .then((rows) => {
          if (!gone) setProductCategories(rows);
        })
        .catch((e: unknown) => {
          if (!gone && !neverArrived(e)) setProductCategories([]);
        });
    } else if (productsOnly) {
      setProductCategories([]);
    }
    if (productsOnly) {
      setServicesFor(location, []);
      setProvidersKnown(true);
      return () => {
        gone = true;
        clearTimeout(slow);
      };
    }
    void api
      .services(location ?? undefined)
      .then((rows) => {
        servicesArrived = true;
        if (!gone) {
          setServicesFor(location, rows);
          setServicesMissing(false);
        }
      })
      .catch(async (e: unknown) => {
        // Jira GRW-805 — no internet: the copy's services, or the words that say how to get them.
        if (copyTill && neverArrived(e)) {
          const copy = location ? await copyForTill(location) : null;
          if (copy) return salonFromCopy(copy);
          if (!gone) setServicesMissing(true);
        }
        if (!gone) setServicesFor(location, []);
      });
    if (wide) {
      void api
        .offers(location)
        .then((rows) => {
          if (!gone) setOffers(rows.filter((o) => o.active && o.comboPriceMinor && o.serviceIds.length > 0));
        })
        .catch(() => {
          if (!gone) setOffers([]);
        });
    }
    // Best effort: the tiles are the branch's most-sold services when the report answers, catalogue order when not.
    void api
      .reportsServices('last_3_months', false, undefined, undefined, undefined, location)
      .then((r) => {
        if (!gone) setRanked([...r.rows].sort((a, b) => b.bookings - a.bookings).map((row) => row.id));
      })
      .catch(() => {
        if (!gone) setRanked([]);
      });
    setProvidersKnown(false);
    void api
      .providers({ location })
      .then((rows) => {
        if (gone) return;
        staffArrived = true;
        setProviders(rows);
        setProvidersKnown(true);
      })
      // A failed read leaves no chips on screen, so there is no stylist to hold either: the reconcile below
      // needs to run for that case too, or the screen keeps one it is not showing.
      .catch(async (e: unknown) => {
        // Review round 2 (R2) — no internet: the copy's staff, whatever the other requests did.
        const copy = copyTill && neverArrived(e) && location ? await copyForTill(location) : null;
        if (copy) return staffFromCopy(copy);
        if (!gone) setProvidersKnown(true);
      });
    return () => {
      gone = true;
      clearTimeout(slow);
    };
  }, [location, token, wide, visit, productsOnly, addonsOn, walkInTill, copyTill]);

  // Jira GRW-800 (FR-9) — sold from the copy, the till asks again: the internet is back, and it is the normal till, its bill as it was.
  useEffect(() => {
    setNoAnswer(sellsFromCopy);
    if (!sellsFromCopy || !location) return;
    let gone = false;
    const again = () => {
      // Jira GRW-805 — and a salon's services and staff: the diary's, once the server answers.
      if (copyTill) {
        void Promise.all([api.services(location), api.providers({ location })])
          .then(([rows, people]) => {
            if (gone) return;
            setServicesFor(location, rows);
            setProviders(people);
            setServicesMissing(false);
          })
          .catch(() => undefined);
      }
      void Promise.all([api.products(location), productsOnly ? api.productCategories(location) : Promise.resolve(null), addonsOn ? api.addonGroups() : null])
        .then(async ([rows, categories, addons]) => {
          const shelf = await lessWaiting(location, rows);
          if (gone) return;
          pricesRead(location);
          setProducts(shelf);
          setStockAsOf(countsReadAt());
          if (categories) setProductCategories(categories);
          if (addons) setAddonGroups(addons);
          setSellsFromCopy(false);
        })
        .catch(() => undefined);
    };
    const timer = setInterval(again, ASK_AGAIN_MS);
    window.addEventListener('online', again);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('online', again);
      setNoAnswer(false);
    };
  }, [sellsFromCopy, location, addonsOn, copyTill, productsOnly]);

  /*
   * Who did it: the booking's own stylist, else the phone's last answer, else the signed-in person's chair.
   *
   * The booking is decided HERE rather than in the prefill effect below, which guards itself with a ref. In
   * development React mounts, unmounts and mounts again; the ref survives that, so the prefill's second pass
   * returns early while this effect runs a second time — and the remembered stylist quietly replaced the one
   * who is actually doing the work. One effect owns this state, so there is nothing to race.
   */
  /** A booking's bill back from Hold keeps the stylist it was sent with. */
  const stylistHeld = useRef(false);
  useEffect(() => {
    if (stylistHeld.current) {
      stylistHeld.current = false;
      return;
    }
    const booked = visit?.appointment.providerId ?? null;
    const last = remembered(STYLIST_KEY);
    setStylistId(booked ?? (last === 'nobody' ? null : (last ?? providerId)));
    setSound(remembered(SOUND_KEY) !== 'off');
  }, [providerId, visit]);
  useEffect(() => {
    const follow = (e: Event) => setSound((e as CustomEvent<boolean>).detail !== false);
    window.addEventListener(SOUND_EVENT, follow);
    return () => window.removeEventListener(SOUND_EVENT, follow);
  }, []);

  /*
   * The people this screen can offer, and the invariant underneath it: THE SCREEN NEVER HOLDS A STYLIST IT IS
   * NOT SHOWING (owner, 2026-10-11).
   *
   * `stylistId` is seeded from the phone's last answer, which is an id in `localStorage` and nothing more. The
   * chips are this BRANCH's people. When the remembered stylist is not one of them — they have been retired,
   * deleted, or they work at another branch — no chip lit up, so the desk read "no stylist chosen", and the
   * sale went out with that id anyway. The API refused it: "That staff member is not available", or "That
   * stylist works at another branch", on a screen that was not offering either of them.
   *
   * One exception, and it is the reason this is a list rather than a plain reset: the stylist who did a BOOKING
   * may have moved branch since, and they still did the work. The till this flow replaced kept them for exactly
   * that reason, so they are added to the chips instead of being dropped — shown, therefore holdable.
   */
  const shownProviders = useMemo(() => {
    const booked = visit?.appointment.providerId ?? null;
    if (!booked || providers.some((p) => p.id === booked)) return providers;
    return [
      ...providers,
      { id: booked, displayName: visit?.appointment.providerName ?? '', photoUrl: null } as Provider,
    ];
  }, [providers, visit]);

  useEffect(() => {
    if (!providersKnown || !stylistId) return;
    if (shownProviders.some((p) => p.id === stylistId)) return;
    // Forgotten as well as dropped: left in place it proposes the same impossible stylist on the next sale.
    setStylistId(null);
    remember(STYLIST_KEY, 'nobody');
  }, [providersKnown, stylistId, shownProviders]);

  // Not there on the first read, there on a later one (as the booking below).
  useEffect(() => {
    if (tokenNow && !tokenFilled.current && lines.length === 0) setToken(tokenNow);
  }, [tokenNow, lines.length]);
  // A token's services are the bill, once the menu is here to name them.
  useEffect(() => {
    if (!token || tokenFilled.current || !services) return;
    tokenFilled.current = true;
    setLines(tokenLines(token, services, nv.combo));
  }, [token, services]);

  const toLine = (s: Service): Line => ({ serviceId: s.id, name: s.name, priceMinor: Number(s.priceMinor ?? 0) });

  /*
   * A booking fills ① in completely: the client, who it is with, and every leg at what it was BOOKED at.
   *
   * Booked, not catalogue: a price that has gone up since does not change what the client was quoted. The
   * booking carries its own name and price for exactly this reason, so the row's `priceMinor` is the quote.
   *
   * The client is shown, never sent: in this mode the write is `checkout(appointmentId)`, which already knows
   * whose visit it is. `Appointment` carries no `customerId`, only the name and number, and that is enough to
   * put a name at the top of the screen.
   */
  const visitFilled = useRef(false);
  // Not there on the first read, there on a later one: taken up while the till is empty.
  useEffect(() => {
    if (visitNow && !visitFilled.current && lines.length === 0) setVisit(visitNow);
  }, [visitNow, lines.length]);
  useEffect(() => {
    if (!visit || visitFilled.current) return;
    visitFilled.current = true;
    const legs = [visit.appointment, ...visit.legs];
    setLines(bookedLines(legs, nv.combo));
    // Review, 2026-12-29 — a client who is a number alone is shown by it, on a login that may open Clients. Shown, never sent.
    setClient({ kind: 'named', name: visit.appointment.customerName ?? '', phone: seesClients ? (visit.appointment.customerPhone ?? null) : null });
  }, [visit, seesClients]);
  /*
   * QA-A (Jira GRW-806, BR-3, FR-4) — opened by "Yes, take the booking's payment": what the walk-in bill held comes along as extras, each
   * service the booking has already left off, and the bill says what was added. Once, when the booking and the session are here.
   */
  const sameTaken = useRef(false);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  const [sameLost, setSameLost] = useState(false);
  /** QR-1 — Yes could not take the walk-in bill's lines along: the walk-in bill stays open, and says why. */
  const [sameStuck, setSameStuck] = useState(false);
  useEffect(() => {
    if (!visit || !visitFilled.current || sameTaken.current || !session) return;
    sameTaken.current = true;
    const walkIn = takeForBooking([visit.appointment.id, ...visit.legs.map((l) => l.id)], { tenantId: session.tenantId, userId: session.userId });
    // QR-1 — sent here with the walk-in bill's lines, and they are not here: said, never a bare bill taken for the whole visit.
    const sent = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get(SAME_VISIT_PARAM) === '1';
    if (!walkIn) {
      if (sent) setSameLost(true);
      return;
    }
    const extras = extrasFor(bookedLines([visit.appointment, ...visit.legs], nv.combo), walkIn);
    if (extras.length === 0) return;
    setLines((was) => [...was, ...extras]);
    setAddedNote(tb('sameAdded', { items: addedWords(extras, (minor) => formatMoney(String(minor), 'INR', locale)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit, session]);


  /*
   * The grid does not move once it is drawn (owner, 2026-10-10).
   *
   * Every service already on the bill used to be hoisted to the front, which meant tapping the sixth tile
   * sent it to the first — 336px up the screen, measured — and left the finger resting on a different
   * service at two and a half times the price. The gesture the screen is built around is "tap again for a
   * second one", so the one thing the grid must never do is reorder itself under that finger.
   *
   * What is pinned to the front is the TOKEN's services, which are fixed before the screen is drawn and
   * cannot move afterwards. What the owner picks from the search sheet is appended instead: it has to be
   * on screen to carry its count and its − +, but it joins the end rather than displacing anything.
   */
  const tiles = useMemo(() => {
    if (!services) return null;
    const rank = new Map((ranked ?? []).map((id, i) => [id, i]));
    const order = [...services].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
    const pinned = new Set(token?.serviceIds ?? []);
    const shown = order.filter((s) => pinned.has(s.id));
    for (const s of order) {
      if (shown.length >= TILES) break;
      if (!pinned.has(s.id)) shown.push(s);
    }
    // A service found by searching is not a top seller by definition, so it has no tile yet. Give it one.
    const drawn = new Set(shown.map((s) => s.id));
    const byId = new Map(services.map((s) => [s.id, s]));
    for (const l of lines) {
      if (drawn.has(l.serviceId)) continue;
      const s = byId.get(l.serviceId);
      if (!s) continue;
      shown.push(s);
      drawn.add(s.id);
    }
    return shown;
  }, [services, ranked, token, lines]);

  /** Jira GRW-572 — the whole menu, most sold first: the wide till has room for all of it. */
  const ranked_all = useMemo(() => {
    if (!services) return [];
    const rank = new Map((ranked ?? []).map((id, i) => [id, i]));
    return [...services].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  }, [services, ranked]);

  /*
   * Jira GRW-572 — what each line is worth before anything is typed over the total: a single at its list
   * price, a package's legs at their shares of the package price (the one-page form's `splitComboRupees`
   * rule: by list price, the remainder on the last leg). `listMinor` is their sum — the bill as drawn — and
   * a typed total is then spread across THESE amounts, so a discount on the bill lands on the package and the
   * singles alike.
   */
  const baseAmounts = useMemo(() => {
    const out = lines.map((l) => lineMinor(l));
    const pkgKeys = [...new Set(lines.filter((l) => l.pkg).map((l) => l.pkg!.key))];
    for (const key of pkgKeys) {
      const at = lines.map((l, i) => (l.pkg?.key === key ? i : -1)).filter((i) => i >= 0);
      const shares = spread(at.map((i) => lines[i]!), lines[at[0]!]!.pkg!.priceMinor);
      at.forEach((i, k) => (out[i] = shares[k]!));
    }
    return out;
  }, [lines]);
  const listMinor = baseAmounts.reduce((sum, m) => sum + m, 0);
  const totalMinor = override ?? listMinor;
  /*
   * Jira GRW-725 — owner decision 2026-11-17: a discount that takes the bill to ₹0 is the owner's, with a typed reason.
   * Anyone else is told so and Pay stays shut; the owner is asked why. The server refuses the same (403 / 400) — this
   * is so the till says it before the tap, not after. However the ₹0 was reached: the Discount sheet, the typed total,
   * or a line typed down to nothing.
   */
  const isOwner = session?.role === 'owner';
  /*
   * Jira GRW-735 — the owner's offers on a bill of products rung up and paid here: the buy-get offers apply themselves,
   * a coupon when typed. Not on an order sent unpaid (its offers are taken where it is paid), a table's, a delivery app's,
   * or a bill with a service or a package on it. The server works them out the same way when the bill is sent.
   */
  const offersHere = Boolean(productsOnly && location && !fromApp && !atTable && !addingTo && !token && !visit && lines.length > 0 && lines.every((l) => l.product && !l.pkg));
  const couponOn = couponCode !== null && couponLost === null;
  const onBill = offersOnBill(baseAmounts, totalMinor, couponOn);
  /** The question about this bill at a total of `atMinor`: the one it has, or the one a discount being typed would give it. */
  const offersAskAt = (atMinor: number, withCoupon = couponOn) => {
    const at = offersOnBill(baseAmounts, atMinor, withCoupon);
    const grouped = groupProductLines(lines, at.amounts, baseAmounts);
    return {
      location: location!,
      // Jira GRW-801 (BR-1) — with what each line was drawn at: the offers are worked out on it, and the bill's discount after them.
      products: grouped.map((p) => ({ productId: p.productId, qty: p.qty, paidMinor: p.paidMinor, ...(p.drawnMinor !== undefined ? { drawnMinor: p.drawnMinor } : {}) })),
      // Jira GRW-801 — each line's own GST rate, for the till's own figure (never sent): the shelf's, as the server reads it.
      // Jira GRW-804 (FR-5) — a quick item's is the rate typed with it.
      rates: grouped.map((p) => (p.quick ? p.quick.gstRateBp : (products.find((x) => x.id === p.productId)?.gstRateBp ?? null))),
      // Security review of GRW-801 (#4) — each line at its catalogue price, in the same order: an offer frees no more (never sent).
      lists: groupProductLines(lines, lines.map((l) => l.priceMinor)).map((p) => p.paidMinor),
      couponCode: withCoupon ? couponCode : null,
      discountMinor: at.discountMinor,
      customerId: client.kind === 'existing' ? client.id : null,
      // L2 — a new guest's number, typed here: a per-guest coupon can be counted against them, so it is quoted (else refused, with the reason).
      ...(client.kind === 'named' && client.phone ? { customerPhone: client.phone } : {}),
      redeemMinor: pointsAsked,
      // Review of Jira GRW-801 (#5) — as the server reads it: an order type only where there is a kitchen (`makesKitchenTickets`).
      ...(hasOrderQueue(areas) ? { orderType: tablesHere && orderTab === 'dine_in' ? ('dine_in' as const) : ('takeaway' as const) } : {}),
    };
  };
  const billOffers = useBillOffers(offersHere ? offersAskAt(totalMinor) : null);
  /** Review of Jira GRW-801 (#4) — the server answered, or did not in time and the till's own figure stands: the coupon or the discount is chosen. */
  const offersDecided = !billOffers.checking || (billOffers.late && billOffers.worked);
  useEffect(() => {
    if (!couponOn || !offersDecided || !billOffers.coupon) return;
    if (billOffers.kept === 'discount') setCouponLost(billOffers.coupon.name);
    else if (billOffers.kept === 'coupon') {
      // The coupon is larger, or as large: the discount comes off the bill, so the two never stack.
      setCouponWon(billOffers.coupon.offMinor > onBill.discountMinor ? 'coupon' : 'same');
      setOverride(null);
      setDiscountPct(null);
    }
  }, [couponOn, offersDecided, billOffers.coupon, billOffers.kept, onBill.discountMinor]);
  /** What the bill comes to after its billOffers, before points (BR-03). */
  const afterOffersMinor = Math.max(0, totalMinor - (offersHere ? billOffers.offersMinor : 0));
  // Review, 2026-12-29 — worth its list prices: a row typed down to ₹0 takes `listMinor` with it, and the server would refuse a bill
  // nobody was asked the reason for. More for an open order is not a whole bill, and is asked nothing.
  const worth = addingTo ? listMinor : worthMinor(lines, (id) => Number(offers.find((o) => o.id === id)?.comboPriceMinor ?? 0) || null);
  const freeBill = lines.length > 0 && isFreeBill(worth, afterOffersMinor);
  const freeBlock = lines.length > 0 ? freeBillBlock(worth, afterOffersMinor, isOwner, freeReason) : null;
  const freeReasonSent = freeBill && !freeBlock ? { discountReason: freeReason.trim() } : {};

  /*
   * Jira GRW-648 — the points, and what is left to collect once they come off.
   *
   * `totalMinor` stays the BILL: it is what the lines come to, it is what goes to the API (which does its own
   * netting, line by line), and it is what the bill card shows. `dueMinor` is the money that crosses the
   * counter, and it is what every way of paying has to add up to.
   *
   * Whose points: the client named on this sale, or — settling a booking — the one the booking was made for.
   * `customerId` is absent rather than null for a staff session the salon withholds client identity from, so
   * there is nothing to look up and nothing is offered, which is the right answer for that person.
   */
  const clientId = client.kind === 'existing' ? client.id : (visit?.appointment.customerId ?? null);
  /*
   * Jira GRW-648 — the quote, from the hook the visit sheet asks with too (`use-reward-quote.ts`), so the
   * two tills cannot answer the same question differently. An app's order is paid to the app, so it asks
   * for nobody's points.
   */
  const { rewards, usePoints, toggle: toggleRedeem, redeemPoints: quotedPoints, redeemMinor: discountMinor, checking: pointsChecking, late: pointsLate, askAgain: askPointsAgain, hold: holdPoints, resume: resumePoints } = useRewardQuote(
    fromApp ? null : clientId,
    afterOffersMinor,
  );
  useEffect(() => setPointsAsked(discountMinor), [discountMinor, pointsAsked]);
  /*
   * Owner, 2026-11-23 — on a laptop the bill panel scrolls under its pinned foot (how they paid, Complete sale), and
   * "Use 31 points" sat behind it: a guest's points were on offer and nobody could see them. When a guest's points
   * become spendable the panel brings the switch into view, above the foot (`scroll-padding-bottom`, use-fit-to-window).
   */
  const pointsReady = Boolean(rewards && rewards.maxRedeemable > 0);
  useEffect(() => {
    if (!pointsReady || !wideRight) return;
    wideRight.querySelector('.pf-redeem.is-ready')?.scrollIntoView({ block: 'nearest' });
  }, [pointsReady, wideRight, clientId]);
  /*
   * Jira GRW-736 — GST added on top: what the guest pays is the server's figure, the lines after their offers and the
   * points, and the GST on them. Prices that include GST: the bill after its offers, less the points, as before.
   */
  const taxOnTopNow = offersHere && billOffers.taxOnTop && billOffers.dueMinor !== null && pointsAsked === discountMinor;
  const dueMinor = taxOnTopNow ? billOffers.dueMinor! : Math.max(0, afterOffersMinor - discountMinor);

  /** Owner, 2026-10-15 — every package on the bill, one entry per time it was rung up, in the order picked. */
  const pkgsOnBill = useMemo(() => {
    const seen = new Map<string, NonNullable<Line['pkg']>>();
    for (const l of lines) if (l.pkg && !seen.has(l.pkg.key)) seen.set(l.pkg.key, l.pkg);
    return [...seen.values()];
  }, [lines]);
  const packageCountOf = (offerId: string) => pkgsOnBill.filter((p) => p.id === offerId).length;
  // A package's legs are not the tiles' count: − on a tile must not take a leg out of a package.
  const countOf = (serviceId: string) => lines.filter((l) => l.serviceId === serviceId && !l.pkg && !l.product).length;
  const productCountOf = (productId: string, variantId?: string) =>
    lines.filter((l) => l.product?.id === productId && (variantId === undefined || l.product.variantId === variantId)).length;
  /** Jira GRW-599 — the product whose sizes are open in the size sheet. Its sizes are the ones the till already read. */
  const [sizing, setSizing] = useState<string | null>(null);
  /*
   * Jira GRW-785 — expired stock at the till. `expiryAsked`: the products (sizes) whose next unit was refused for its date, so the
   * line says why. `sellAnyway`: the ones the owner or a manager let take expired units (one tap per line, FR-03); it rides on the
   * line as `sellExpired`, and the server checks who sent it. Both go with the bill (`nextCustomer`).
   */
  const [expiryAsked, setExpiryAsked] = useState<ReadonlyMap<string, { productId: string; variantId: string | null }>>(() => new Map());
  const [sellAnyway, setSellAnyway] = useState<ReadonlySet<string>>(() => new Set());
  const canSellExpired = maySellExpired(session?.role, session?.areas?.pages);
  const askExpiry = (productId: string, variantId: string | null) =>
    setExpiryAsked((prev) => {
      const key = expiryKey(productId, variantId);
      if (prev.has(key)) return prev;
      const next = new Map(prev);
      next.set(key, { productId, variantId });
      return next;
    });
  /*
   * Jira GRW-712 — a dish's add-on groups (Extras, Spice), read once for the till; `choosing` is the dish whose choice sheet is open.
   * A business with no add-ons never asks.
   */
  const [choosing, setChoosing] = useState<string | null>(null);
  useEffect(() => {
    if (!addonsOn || !productsOnly) return;
    let live = true;
    void api.addonGroups().then((a) => live && setAddonGroups(a)).catch(() => {});
    return () => {
      live = false;
    };
  }, [addonsOn, productsOnly]);
  const groupsOf = (productId: string): AddonGroup[] =>
    (addonGroups?.products[productId] ?? []).map((id) => addonGroups!.groups.find((g) => g.id === id)).filter((g): g is AddonGroup => Boolean(g));
  // Hooks stay above every early return below (done, qr, how): a sale that ends on one of them must not change the hook count.
  const noneCount = useMemo(() => products.filter((p) => p.categoryId === null).length, [products]);
  /*
   * QA 2026-11-14 (F11) — only a category with something in it to sell. `products` is what the till can sell (the
   * branch's active ones), and a category whose every product was retired still drew a chip, which opened onto
   * "No service by that name." The category is still the shop's on the Stock screen; the till just has nothing in it.
   */
  const sellableCategories = useMemo(
    () => productCategories.filter((c) => products.some((p) => p.categoryId === c.id)),
    [productCategories, products],
  );
  useEffect(() => {
    if (productCategory === ALL_CATEGORIES || productCategory === NO_CATEGORY) return;
    if (productsLoaded && !sellableCategories.some((c) => c.id === productCategory)) setProductCategory(ALL_CATEGORIES);
  }, [productCategory, sellableCategories, productsLoaded]);
  const phoneProducts = useMemo(() => {
    if (!productsOnly) return [];
    const byCat = productCategory
      ? products.filter((p) => (productCategory === NO_CATEGORY ? p.categoryId === null : p.categoryId === productCategory))
      : products;
    // A kitchen has no shelf to be out of: every dish in the category is offered, in the order the menu reads.
    // Owner, 2026-11-17 — every dish, not the first eight: a menu of nine left the ninth reachable only by typing its name,
    // and the laptop till already shows them all. A shop that counts its shelf keeps its eight quick tiles and Search.
    // Jira GRW-804 (FR-2) — with no internet a count of 0 may be wrong: the tile stays, and says so.
    const inStock = counted && !offlineNow ? byCat.filter((p) => p.stock > 0 || productCountOf(p.id) > 0) : byCat;
    const shown = counted ? (inStock.length > 0 ? inStock : byCat).slice(0, TILES) : [...byCat];
    const drawn = new Set(shown.map((p) => p.id));
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const l of lines) {
      if (!l.product || drawn.has(l.product.id)) continue;
      const p = byId.get(l.product.id);
      if (!p) continue;
      shown.push(p);
      drawn.add(p.id);
    }
    return shown;
  }, [productsOnly, products, productCategory, lines, counted, offlineNow]);
  /** Jira GRW-576 — a walk-in can buy a product alone; settling a booking or token still needs a service. */
  const hasService = (visit || token) ? lines.some((l) => !l.product) : lines.length > 0;
  const full = lines.length >= MAX_LINES;

  /*
   * Felt only from a tap, never from a render: this sits in the handler and not in an effect on `lines`, because a
   * fast pair of taps re-renders more often than it adds and the phone would buzz continuously.
   */
  const felt = (pattern: number | readonly number[]) => {
    if (sound) buzz(pattern);
  };

  const addOne = (s: Service) => {
    if (full) {
      felt(BUZZ.tooMany);
      return;
    }
    // Owner, 2026-12-29 — a piece joins its row at the price typed for that row (`joinRow`), here and at every add below.
    felt(BUZZ.added);
    setLines((prev) => [...prev, joinRow(prev, toLine(s))]);
    setOverride(null);
  };
  /** Owner, 2026-10-14 — a product on the bill: one line per unit, so "tap again for a second one" holds. */
  /** Retail QA, 25 Dec 2026 — says what it did, so a scan can beep for a line that went on and not for one refused. */
  /**
   * Jira GRW-804 (FR-2) — with no internet a count at 0 may be wrong: "Growza shows none left. Is the piece in your hand?" A yes puts the piece
   * on, marked counted by hand (the bill is flagged for the owner), and is not asked again for that product on this bill.
   */
  const [handAsk, setHandAsk] = useState<{ product: Product; size?: TillSize } | null>(null);
  const [byHand, setByHand] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (lines.length === 0) setByHand((was) => (was.size === 0 ? was : new Set()));
  }, [lines.length]);
  const addProduct = (p: Product, size?: TillSize, again?: Line, anyway = false, inHand = false): 'added' | 'refused' | 'asked' => {
    // Jira GRW-712 FR-05 — "+" on a line with choices repeats exactly those choices.
    if (again?.product?.addons && again.product.addons.length > 0) {
      if (full) {
        felt(BUZZ.tooMany);
        return 'refused';
      }
      felt(BUZZ.added);
      setLines((prev) => [...prev, joinRow(prev, again)]);
      setOverride(null);
      return 'added';
    }
    // Jira GRW-712 — a dish with add-on groups asks for its choices (and its portion) in one sheet.
    if (!size && groupsOf(p.id).length > 0) {
      setChoosing(p.id);
      return 'asked';
    }
    // Jira GRW-599 — a product with sizes is not one thing to ring up: the size sheet opens, and a size goes on from there.
    if (!size && hasSizes(p)) {
      setSizing(p.id);
      return 'asked';
    }
    if (size) {
      // Jira GRW-785 — the rest of this size is past its date: refused under the line, unless Sell anyway was said for it.
      if (counted && !full && refusedForExpiry(p, size, productCountOf(p.id, size.id), anyway || sellAnyway.has(expiryKey(p.id, size.id)))) {
        felt(BUZZ.tooMany);
        askExpiry(p.id, size.id);
        return 'refused';
      }
      // Jira GRW-804 (FR-2) — none left by this till's count, with no internet: asked once, then sold as counted by hand.
      const handSize = !full && offlineNow && !canAddSize(size, productCountOf(p.id, size.id), counted);
      if (handSize && !inHand && !byHand.has(expiryKey(p.id, size.id))) {
        setHandAsk({ product: p, size });
        return 'asked';
      }
      if (full || (!handSize && !canAddSize(size, productCountOf(p.id, size.id), counted))) {
        felt(BUZZ.tooMany);
        return 'refused';
      }
      felt(BUZZ.added);
      setLines((prev) => [...prev, joinRow(prev, { serviceId: '', name: sizedName(p, size), priceMinor: sizePriceMinor(p, size), product: { id: p.id, variantId: size.id, ...(handSize ? { handCounted: true as const } : {}) } })]);
      setOverride(null);
      return 'added';
    }
    // Jira GRW-785 (AC-01) — "Only 3 in date — 2 expired on 2 Dec": the line holds what is in date, the rest is said, not added.
    if (counted && !full && refusedForExpiry(p, null, productCountOf(p.id), anyway || sellAnyway.has(expiryKey(p.id)))) {
      felt(BUZZ.tooMany);
      askExpiry(p.id, null);
      return 'refused';
    }
    const noneLeft = counted && (p.stock <= 0 || productCountOf(p.id) >= p.stock);
    const handPlain = !full && offlineNow && noneLeft;
    if (handPlain && !inHand && !byHand.has(expiryKey(p.id))) {
      setHandAsk({ product: p });
      return 'asked';
    }
    if (full || (noneLeft && !handPlain)) {
      felt(BUZZ.tooMany);
      return 'refused';
    }
    felt(BUZZ.added);
    setLines((prev) => [...prev, joinRow(prev, { serviceId: '', name: p.name, priceMinor: Number(p.priceMinor ?? 0), product: { id: p.id, ...(handPlain ? { handCounted: true as const } : {}) } })]);
    setOverride(null);
    return 'added';
  };
  /*
   * Jira GRW-785 — the messages to show: one per product (size) refused for its date, from the shelf as the till last read it, and
   * only while something there is still expired and "Sell anyway" was not said for it. `name` is the line's own name.
   */
  const expiryNotes = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    const out: Array<{ note: ExpiredNote; name: string }> = [];
    for (const [key, at] of expiryAsked) {
      if (sellAnyway.has(key)) continue;
      const p = byId.get(at.productId);
      const size = p && at.variantId ? p.sizes?.find((z) => z.id === at.variantId) : undefined;
      if (!p || (at.variantId && !size)) continue;
      const note = noteFor(p, size);
      if (note) out.push({ note, name: size ? sizedName(p, size) : p.name });
    }
    return out;
  }, [products, expiryAsked, sellAnyway]);
  /** FR-03 — the owner's or a manager's one tap: this line may take expired units, and the unit that was refused goes on now. */
  const sellExpiredAnyway = (note: ExpiredNote) => {
    if (!canSellExpired) return;
    setSellAnyway((prev) => new Set([...prev, note.key]));
    const p = products.find((x) => x.id === note.productId);
    const size = p && note.variantId ? p.sizes?.find((z) => z.id === note.variantId) : undefined;
    if (p) addProduct(p, size, undefined, true);
  };
  const noteOnLine = (key: string): ReactNode => {
    const hit = expiryNotes.find((n) => n.note.key === key);
    return hit ? <ExpiryNote note={hit.note} canSell={canSellExpired} onSellAnyway={sellExpiredAnyway} offline={offlineNow} /> : null;
  };
  /** The messages for products not on the bill (none in date at all), or all of them where the bill is not on screen (a phone). */
  const expiryBlock = (all: boolean): ReactNode => {
    const onBill = new Set(lines.flatMap((l) => (l.product && !l.pkg ? [lineKey(l)] : [])));
    const shown = expiryNotes.filter((n) => all || !onBill.has(n.note.key));
    // QA round 3 (#10) — on a phone the messages sit above the tiles; pinned, so a tap far down the list still shows why it was refused.
    return shown.length > 0 ? (
      <div className={`exp-till-notes${all ? ' is-pinned' : ''}`}>
        {shown.map((n) => (
          <ExpiryNote key={n.note.key} note={n.note} name={n.name} canSell={canSellExpired} onSellAnyway={sellExpiredAnyway} offline={offlineNow} />
        ))}
      </div>
    ) : null;
  };
  /** Jira GRW-712 — the choice sheet's Add: `qty` lines of the dish with its portion and add-ons, named and priced with them. */
  const addChoice = (p: Product, choice: DishChoice, qty: number) => {
    const room = Math.max(0, MAX_LINES - lines.length);
    const n = Math.min(qty, room);
    if (n === 0) {
      felt(BUZZ.tooMany);
      return;
    }
    felt(BUZZ.added);
    const line: Line = {
      serviceId: '',
      name: choice.name,
      priceMinor: choice.unitMinor,
      product: { id: p.id, ...(choice.size ? { variantId: choice.size.id } : {}), ...(choice.addons.length > 0 ? { addons: choice.addons } : {}) },
    };
    setLines((prev) => [...prev, ...Array.from({ length: n }, () => joinRow(prev, line))]);
    setOverride(null);
    setChoosing(null);
  };
  /**
   * Owner, 2026-10-19 — a scan adds the product wherever the cursor is. A code that names no single product says so
   * rather than doing nothing, because a silent miss at the counter reads as "the scanner is broken".
   */
  const [scanNote, setScanNote] = useState<string | null>(null);
  /** Jira GRW-804 (FR-5) — the code this phone did not know, offered as a quick item; and the sheet that sells it. */
  const [quickAsk, setQuickAsk] = useState<{ code: string } | null>(null);
  const [quickFor, setQuickFor] = useState<string | null>(null);
  const [queuedBanner, setQueuedBanner] = useState<{
    tokenNo: number | null;
    amountMinor: number;
    /** Jira GRW-713 — the order just sent, and its KOT, for Print KOT on the banner. */
    saleId?: string;
    kot?: KitchenSlips;
    channel?: string;
  } | null>(null);
  const printer = useTicketPrinter();
  useEffect(() => {
    if (lines.length > 0 && queuedBanner) setQueuedBanner(null);
  }, [lines.length, queuedBanner]);
  // A code that matched nothing goes into the search box: a person can edit it into a name and sell it by hand.
  const [searchSeed, setSearchSeed] = useState<SearchSeed | null>(null);
  useEffect(() => {
    if (!scanNote) return;
    const id = window.setTimeout(() => setScanNote(null), 5000);
    return () => window.clearTimeout(id);
  }, [scanNote]);
  /*
   * Owner, 2026-12-27 — the camera sheet stays open for the next scan and covers the bill, so it says what the last
   * scan did: the product and how many are on the bill now, and the bill's total — or why it could not go on.
   */
  /** Bumped to close the till's camera from outside it: a queued scan that opened a size sheet. */
  const [cameraCloseN, setCameraCloseN] = useState(0);
  const [cameraLast, setCameraLast] = useState<{ productId: string; variantId?: string; name: string } | { note: string } | null>(null);
  /**
   * Blind QA (F4) — a code typed in the search (or a scanner typing into it), or a tap, for a product with none left: refused without a
   * word, the box emptied. Online it now says "None left of …"; with no internet the till asks whether the piece is in the hand (FR-2).
   */
  const addSaying = (p: Product, size?: TillSize) => {
    const did = addProduct(p, size);
    if (did !== 'refused' || offlineNow || full || !counted) return;
    const none = size ? !canAddSize(size, productCountOf(p.id, size.id), counted) : p.stock <= 0 || productCountOf(p.id) >= p.stock;
    if (none) setScanNote(t('desk.noneLeftOf', { name: size ? sizedName(p, size) : p.name }));
  };
  const scanWords = (p: ScanProblem) => (p.kind === 'miss' ? t('desk.scanMiss', { code: p.code }) : p.kind === 'stock' ? t('desk.scanNoStock', { name: p.name }) : t('desk.scanFull'));
  /** One scan or a queue of them: each that can go on does, and the last that cannot is said out loud. */
  /**
   * `fromCamera` (blind QA 2026-12-27, F1): the open camera sheet already says a code is unknown, so the till's own
   * answer for a scanner — the code put in the search, the products panel opened — would only wait behind the sheet.
   */
  const onScans = (codes: readonly string[], fromCamera = false): 'close' | undefined => {
    // Jira GRW-804 (FR-2) — with no internet a code at 0 left still reaches the bill, which asks "Is the piece in your hand?".
    const { add, problem } = planScans(codes, products, productCountOf, lines.length, MAX_LINES, counted && !offlineNow);
    // addProduct would refuse these quietly; a scan has no tile to show why, so it says.
    if (problem) felt(BUZZ.tooMany);
    // Jira GRW-804 (FR-5) — a code this phone does not know, with no internet to ask: offered as a quick item, and the camera gives way to it.
    // Review C4 — as the server keeps a code (`quickBarcode`): one with nothing left of it is not offered.
    const quickCode = offlineNow && problem?.kind === 'miss' ? quickBarcode(problem.code) : null;
    setQuickAsk(quickCode !== null ? { code: quickCode } : add.length > 0 ? null : quickAsk);
    setScanNote(problem && quickCode === null ? scanWords(problem) : null);
    if (problem?.kind === 'miss' && !wide && !fromCamera && quickCode === null) setMenuOpen(true);
    let landed: ScanAddLike | null = null;
    let refused = Boolean(problem);
    let asked = false;
    let refusedName: string | null = null;
    for (const a of add) {
      const did = addProduct(a.product, a.size);
      if (did === 'added') landed = a;
      else if (did === 'refused') {
        refused = true;
        refusedName = a.size ? sizedName(a.product, a.size) : a.product.name;
      } else if (did === 'asked') asked = true;
    }
    // A missed code goes in the box; a good scan after it empties the box again (blind QA: it kept the grid empty).
    const seedN = nextSeedN();
    setSearchSeed((prev) => seedAfterScans(prev, problem?.kind === 'miss' && !fromCamera && quickCode === null ? problem.code : null, landed !== null, seedN));
    // Retail QA, 25 Dec 2026 — heard and seen: a beep and the product onto the bill, or the low tone for one that could not go on.
    const tone = toneFor(refused, landed !== null);
    if (sound && tone) scanTone(tone);
    const camera = quickCode !== null ? 'close' : cameraAfterScan({ asked, problem: Boolean(problem), landed: landed !== null, refused: refusedName !== null });
    if (camera === 'problem' && problem) setCameraLast({ note: scanWords(problem) });
    else if (camera === 'added' && landed)
      setCameraLast({ productId: landed.product.id, variantId: landed.size?.id, name: landed.size ? sizedName(landed.product, landed.size) : landed.product.name });
    else if (camera === 'refused' && refusedName) setCameraLast({ note: t('desk.scanRefused', { name: refusedName }) });
    if (landed) {
      flyToBill(
        { name: landed.size ? sizedName(landed.product, landed.size) : landed.product.name, imageUrl: landed.product.imageUrl ?? null, plus: t('desk.scanPlusOne') },
        ['.pf-wide-total .pf-total-figure', '.pf-total .pf-total-figure'],
      );
    }
    return camera === 'close' ? 'close' : undefined;
  };
  // Only on the screen where products are picked: on 'how', 'qr' and 'done' a scan would change a bill being paid.
  // Listening from the first moment, not from when the shelf is in: a bottle scanned while it loads waits in the queue.
  /*
   * Owner, 2026-11-17 — "I placed a takeaway order and it's showing as Dine In". A table chosen on the till stayed chosen
   * across a visit to Queue or Return, with the Dine-in / Takeaway / Delivery tabs hidden behind it, so the next order
   * went on that table. Leaving Sell lets go of the table; the dishes already rung up stay, and wait for a table or a type.
   */
  useEffect(() => {
    if (!inactive) return;
    setAtTable(null);
    setGuests(null);
  }, [inactive]);

  // Retail QA, 25 Dec 2026 — the scan beep needs the page's sound woken by a touch first (a camera scan is not one).
  useEffect(() => (productsOnly && sound ? wakeScanSound() : undefined), [productsOnly, sound]);
  useBarcodeScan(!inactive && productsOnly && step === 'what', (code) => {
    if (productsLoaded) onScans([code]);
    else queueScan(code);
  });
  /*
   * Owner, 2026-10-23 — and SAYS so on the two screens where it does not.
   *
   * Refusing the scan is right: on 'how' and 'qr' the total is already on screen and being paid against, and a
   * bottle that slipped onto the bill between the number and the money is how a till stops adding up. But the
   * refusal was silent, and silence at a counter reads as the broken scanner `scanMiss` was written to avoid —
   * the desk scans again, harder, then looks for the fault in the gun.
   *
   * So the same `scanNote` strip the picking screen already uses, with the way out in it: go back and add it.
   * Nothing is drawn until somebody actually scans, because a line of standing advice about a thing that is not
   * happening is what people stop reading.
   */
  useBarcodeScan(!inactive && productsOnly && (step === 'how' || step === 'qr'), () => setScanNote(t('desk.scanWhilePaying')));
  // Codes scanned on the Sales screen wait in the browser: put them on the bill once, in the order scanned.
  const scansTaken = useRef(false);
  useEffect(() => {
    if (!productsOnly || !productsLoaded || scansTaken.current) return;
    scansTaken.current = true;
    const waiting = takeScans();
    if (waiting.length === 0) return;
    // A shelf that failed to load is empty, not a shelf with nothing on it: say so rather than call each bottle unknown.
    // Review 2026-12-27 — the open camera says so too, and gives way to a size sheet the queued scan opened.
    if (productsFailed) {
      setScanNote(t('desk.scanShelfFailed'));
      setCameraLast({ note: t('desk.scanShelfFailed') });
    } else if (onScans(waiting) === 'close') setCameraCloseN((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productsOnly, productsLoaded]);
  // No buzz on the way down: the count and the total both drop, and a removal that felt like an addition is a lie.
  const oneLess = (key: string) => {
    setLines((prev) => {
      // A package's row: every leg goes with it.
      if (prev.some((l) => l.pkg?.key === key)) return prev.filter((l) => l.pkg?.key !== key);
      const at = prev.map((l) => (l.pkg ? '' : lineKey(l))).lastIndexOf(key);
      return at < 0 ? prev : [...prev.slice(0, at), ...prev.slice(at + 1)];
    });
    setOverride(null);
  };
  const clearLine = (key: string) => {
    setLines((prev) => prev.filter((l) => (l.pkg ? l.pkg.key !== key : lineKey(l) !== key)));
    setOverride(null);
  };
  /** A coupon is one bill's: the next customer got the last one's. */
  const dropCoupon = () => {
    setCouponCode(null);
    setCouponLost(null);
    setCouponWon(null);
    billOffers.resume();
  };
  /**
   * Review of GRW-801 (#2, money) — "Change the total": the figure typed is what the customer pays (₹310 with a ₹50 coupon shows ₹260;
   * typing 250 takes ₹250). It is worked back to the bill's own total, which is sent as its discount, with the server's arithmetic
   * (`totalForDue`, `billOffers.dueAt`): the buy-get offers and the points stay, GST on top is added on again. A coupon does not stack with a
   * discount (BR-1), so a typed total takes its place.
   */
  const takeTotal = (wantMinor: number) => {
    if (wantMinor === dueMinor) return;
    const dueAt = (atMinor: number): number => {
      if (offersHere) {
        const own = billOffers.dueAt(offersAskAt(atMinor, false));
        if (own !== null) return own;
        // No copy of the rules on this device: the offers as they stand, and GST on top at the bill's rate.
        const net = Math.max(0, atMinor - billOffers.bogoMinor - discountMinor);
        const rate = taxOnTopNow && dueMinor > billOffers.taxMinor ? billOffers.taxMinor / (dueMinor - billOffers.taxMinor) : 0;
        return net + Math.round(net * rate);
      }
      return Math.max(0, atMinor - discountMinor);
    };
    const at = totalForDue(wantMinor, dueAt, Math.max(listMinor, wantMinor) * 2);
    if (couponCode !== null) dropCoupon();
    setDiscountPct(null);
    setOverride(at !== listMinor ? at : null);
  };
  const clearBill = () => {
    if (saving) return;
    setAttemptKey(newAttemptKey());
    setLines([]);
    setOverride(null);
    clearSplit();
    // QA 2026-12-29 — nor the customer: the next one's bill, and its points, went to the last one. A token's, a booking's and a
    // table's guest is not the bill's to drop.
    if (!token && !visit && !atTable) setClient({ kind: 'none' });
    // The next bill of the same client asks for their points itself: this one's answer may be one it was sent with.
    askPointsAgain();
    dropCoupon();
    setError(null);
  };
  /*
   * Restaurant QA 2026-10-24 — held bills are kept in the tab (`lib/held-bills`) under this branch and this person,
   * so a reload, or a look at Orders, no longer throws away a table's order that was put on hold.
   */
  // Review 2026-12-29 — its `key`, table and type too: held after a lost answer, it may be saved already, and is sent again as the
  // bill it was. A bill held by an older till has none of them.
  type HeldBill = {
    id: string; heldAt: number; client: Client; lines: Line[]; override: number | null; from?: string; orderNo?: string;
    key?: string; lost?: LostSend['words']; refused?: string; tab?: typeof orderTab; table?: typeof atTable; guests?: number | null;
    points?: HeldPoints; stylistId?: string | null; coupon?: { code: string; lost: string | null; won?: 'coupon' | 'same' | null }; offers?: OffersAnswer; visit?: typeof visit; token?: typeof token;
    /** Review 2026-12-29 — its lines say which package they are of. A booking's bill held by an older till does not (`heldBookedLines`). */
    packaged?: true;
  };
  /** QA 2026-12-29 — a held bill that may be saved: its answer was lost, or it was refused because an earlier version of it is. */
  const heldAs = (h?: HeldBill): LostSend['words'] | undefined => h?.lost ?? (h?.refused ? (h.table ? 'noAnswerTable' : 'noAnswer') : undefined);
  // A salon's form has its own list: its bills carry services, which the POS tab does not sell.
  const heldKeyOf = (at: string | null) => heldBillsKey(at, productsOnly ? (session?.phone ?? null) : `${session?.phone ?? 'anyone'}.services`);
  const heldKey = heldKeyOf(location);
  const [heldBills, setHeldBillsState] = useState<HeldBill[]>([]);
  /**
   * Jira GRW-804 (FR-7) — a shop's held bills are kept beside the till's copy too: the tab's list is gone when the phone restarts, and with
   * no internet the till is opened again from the icon. 24 hours, at most 20, as the tab's; gone with the copy at sign-out.
   * Review C3 — bill by bill (`keepHeldBill`, `dropHeldBill`), never the whole list: two tabs of the till each add and take away their own.
   */
  const holdKept = (key: string | null, bills: readonly HeldBill[], had: readonly HeldBill[]) => {
    saveHeldBills(key, bills);
    if (!productsOnly || !key) return;
    const [was, now] = [new Set(had.map((h) => h.id)), new Set(bills.map((h) => h.id))];
    for (const h of bills) if (!was.has(h.id)) void keepHeldBill(key, h);
    for (const h of had) if (!now.has(h.id)) void dropHeldBill(key, h.id);
  };
  /** Review C3 — a held bill another tab resumed first: said once, where the held bills are. */
  const [heldTaken, setHeldTaken] = useState(false);
  useEffect(() => {
    setHeldBillsState(loadHeldBills<HeldBill>(heldKey));
    if (!productsOnly || !heldKey) return;
    let gone = false;
    // Review C3 — the tab's list and the copy's rows as one: what another tab held comes in, what another tab took off hold goes.
    const sync = () =>
      void heldKept<HeldBill>(heldKey).then((kept) => {
        if (gone || !kept) return;
        const here = loadHeldBills<HeldBill>(heldKey);
        const ids = new Set(here.map((h) => h.id));
        const both = freshHeld<HeldBill>([...here.filter((h) => !kept.gone.has(h.id)), ...kept.bills.filter((b) => !ids.has(b.id))].sort((a, b) => b.heldAt - a.heldAt));
        saveHeldBills(heldKey, both);
        setHeldBillsState(both);
        // One the copy never got (it could not be written then) is written now.
        for (const h of both) if (!kept.bills.some((b) => b.id === h.id)) void keepHeldBill(heldKey, h);
      });
    sync();
    const shown = () => {
      if (document.visibilityState === 'visible') sync();
    };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', shown);
    // Blind QA (F1) — the copy made after bills were held starts empty: they are written again under it, so a new tab has them.
    const offCopy = onCopy(() => {
      if (hasCopy()) sync();
    });
    return () => {
      gone = true;
      offCopy();
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [heldKey, productsOnly]);
  const setHeldBills = (next: (prev: HeldBill[]) => HeldBill[]) =>
    setHeldBillsState((prev) => {
      const out = next(prev);
      holdKept(heldKey, out, prev);
      return out;
    });
  /** This bill may be saved, and leaving puts it on Hold (`parkLost`): the server has not had the last word, and there is a person to hold it for. */
  const willHold = Boolean(session?.phone && heldKey) && Boolean(lostWords || (refused && !visit && !token));
  /** `sent`: it may be saved already, so its points and its offers go as they were sent. */
  const heldNow = (sent = Boolean(lostWords || refused)): HeldBill => {
    return {
      id: newAttemptKey(), heldAt: heldStamp(), client, lines, override, from: orderFrom, orderNo: appOrderNo,
      key: attemptKey, lost: lostWords, refused: refusedWords, tab: orderTab, table: atTable, guests,
      points: holdPoints(sent), stylistId, visit, token, packaged: true,
      coupon: couponCode !== null ? { code: couponCode, lost: couponLost, won: couponWon } : undefined,
      offers: billOffers.hold(sent),
    };
  };
  /** The server has answered this key: the bill is not one to send again, wherever it waits. */
  const answeredKey = useRef<string | null>(null);
  const dropHeld = (key: string) => {
    const was = loadHeldBills<HeldBill>(heldKey);
    holdKept(heldKey, was.filter((h) => h.key !== key), was);
    setHeldBillsState((prev) => prev.filter((h) => h.key !== key));
  };
  /*
   * QA 2026-12-29 — a bill that may be saved was gone, with no question, when the cashier opened Orders to look for it. Leaving
   * the till, the page or the branch puts it on Hold by itself, with its key and its warning; so does leaving while its answer is
   * on the way (`dropHeld` takes it off again if it comes). A tap that waits for a quote has sent nothing. A bill never sent is
   * the draft store's (GRW-797). A booking's or a token's payment that was refused is not held: the server had the last word on it.
   */
  const parkLost = useRef<(at?: string | null) => void>(() => {});
  useEffect(() => {
    parkLost.current = (at = heldKey) => {
      // Under the person's own number, never `anyone`: it names a client, and the next person at this tab is somebody else.
      if (!session?.phone) return;
      const sending = saving !== null && heldTap === null;
      if (addingTo || sale || lines.length === 0 || answeredKey.current === attemptKey || !(willHold || sending)) return;
      const kept = loadHeldBills<HeldBill>(at);
      if (kept.some((h) => h.key === attemptKey)) return;
      holdKept(at, [{ ...heldNow(true), lost: lostWords ?? (refused ? undefined : visit ? 'noAnswerVisit' : atTable ? 'noAnswerTable' : 'noAnswer') }, ...kept], kept);
    };
  });
  useEffect(() => {
    const park = () => parkLost.current();
    window.addEventListener('pagehide', park);
    return () => {
      window.removeEventListener('pagehide', park);
      park();
    };
  }, []);
  /** `full`: refused at 20, said in words, and the bill stays on the till; `no`: nothing to hold now (a send on its way, no lines). */
  const holdBill = (): 'held' | 'full' | 'no' => {
    if (saving || lines.length === 0) return 'no';
    // Blind QA (F2) — 20 at most: a 21st was taken, and the oldest fell off the end of the list without a word.
    if (heldBills.length >= HELD_BILLS_MAX) {
      felt(BUZZ.tooMany);
      setError(t('desk.heldFull', { max: HELD_BILLS_MAX }));
      return 'full';
    }
    setHeldBills((prev) => [heldNow(), ...prev]);
    setAttemptKey(newAttemptKey());
    setVisit(undefined);
    setToken(undefined);
    dropCoupon();
    setOrderFrom('counter');
    setAppOrderNo('');
    setLines([]);
    setOverride(null);
    setClient({ kind: 'none' });
    setPayNowNoGuest(false);
    clearSplit();
    setMissing(null);
    setError(null);
    return 'held';
  };
  /** The bill on the till that came from Hold, by its key: answered as saved before, it is not the sale of whoever stands here now. */
  const resumedKey = useRef<string | null>(null);
  /** The bill on the till now, for a page that comes back (FR-7, below). */
  type DraftBill = HeldBill & { discountPct: number | null; firstWay: typeof firstWay; mode: PaymentMode | null; sellAnyway: string[] };
  /** Review C3 — Resume of a shop's held bill: taken off hold first, in one go, so two tabs cannot both resume it. */
  const takeHeldBill = (id: string) => {
    if (saving) return;
    setHeldTaken(false);
    if (!productsOnly || !heldKey) return resumeHeldBill(id);
    const at = heldKey;
    void claimHeldBill(id).then((got) => {
      if (got !== 'gone') return resumeHeldBill(id);
      saveHeldBills(at, loadHeldBills<HeldBill>(at).filter((h) => h.id !== id));
      setHeldBillsState((prev) => prev.filter((h) => h.id !== id));
      setHeldTaken(true);
    });
  };
  /** Blind QA (F3) — Resume with a bill on the till did it without a word: asked first, "Hold this bill and open the held one?". */
  const [swapAsk, setSwapAsk] = useState<string | null>(null);
  /** Blind QA (Q2) — the held bills to pick from: Resume always took the newest, of up to 20. */
  const [heldListOpen, setHeldListOpen] = useState(false);
  const askResume = (id: string) => {
    if (saving) return;
    setHeldListOpen(false);
    if (lines.length > 0) return setSwapAsk(id);
    takeHeldBill(id);
  };
  /** One held bill opens at once; more open the list. */
  const openHeld = () => {
    if (heldBills.length > 1) setHeldListOpen(true);
    else if (heldBills[0]) askResume(heldBills[0].id);
  };
  const resumeHeldBill = (id: string, draft?: DraftBill) => {
    if (saving) return;
    const found = draft ?? heldBills.find((h) => h.id === id);
    if (!found) return;
    // A bill on the till now takes its place: it was dropped without a word.
    setHeldBills((prev) => [...(lines.length > 0 ? [heldNow()] : []), ...prev.filter((h) => h.id !== id)]);
    setClient(found.client);
    setLines(found.visit && !found.packaged ? heldBookedLines(found.lines, [found.visit.appointment, ...found.visit.legs], nv.combo, Boolean(heldAs(found))) : found.lines);
    packageSeq.current += found.lines.length; // a package picked next is never taken for one of these
    resumePoints(found.points);
    // The offers are asked with the points on the bill: from the first moment those it was sent with, or its own answer would not fit it.
    setPointsAsked(found.points?.asSent?.rewards?.discountMinor ?? 0);
    setCouponCode(found.coupon?.code ?? null);
    setCouponLost(found.coupon?.lost ?? null);
    setCouponWon(found.coupon?.won ?? null);
    billOffers.resume(found.offers);
    if (found.visit) {
      visitFilled.current = true; // its lines are the held ones, not the booking's again
      stylistHeld.current = true;
    }
    setVisit(found.visit);
    if (found.token) tokenFilled.current = true;
    setToken(found.token);
    resumedKey.current = found.key ?? null;
    if (!productsOnly) setStylistId(found.stylistId ?? null);
    setAttemptKey(found.key ?? newAttemptKey());
    setLost(found.key && found.lost ? { key: found.key, words: found.lost } : null);
    const { key, refused: said } = found;
    if (key && said) setRefusals((was) => ({ ...was, [key]: said }));
    setOverride(found.override);
    setOrderFrom(found.from ?? 'counter');
    // A held Swiggy bill comes back under Delivery; a counter bill never stays under it (it would be given an app).
    if (typesHere && found.tab) {
      setOrderTab(found.tab);
      setAtTable(found.table ?? null);
      setGuests(found.table ? (found.guests ?? null) : null);
    } else if (typesHere) {
      if (found.from && apps.includes(found.from)) setOrderTab('delivery');
      else if (orderTab === 'delivery') setOrderTab('takeaway');
    }
    setAppOrderNo(found.orderNo ?? '');
    clearSplit();
    setMissing(null);
    setError(null);
    if (!draft) return;
    setDiscountPct(draft.discountPct);
    setFirstWay(draft.firstWay);
    setSelectedMode(draft.mode);
    setSellAnyway(new Set(draft.sellAnyway));
  };
  /** QA 2026-12-29 — a held bill that may already be saved is asked about first, in the same words. */
  const [discarding, setDiscarding] = useState<string | null>(null);
  const discardHeldBill = (id: string, sure = false) => {
    if (!sure && heldAs(heldBills.find((h) => h.id === id))) {
      setDiscarding(id);
      return;
    }
    setDiscarding(null);
    setHeldBills((prev) => prev.filter((h) => h.id !== id));
  };
  /*
   * Owner, 2026-12-29 — a price typed for one row is the price of ONE piece, at every till (a shop's product, a salon's
   * "Haircut × 2", a kitchen's dish): 2 belts with 140 typed are ₹140 each, ₹280 the row. A package row's figure is the
   * package price, as before. Either way the whole-bill override is cleared: the bill is now the sum of what each line says.
   *
   * This replaces the rule of 2026-10-14 (Jira GRW-572), where a single's figure was the row's TOTAL, spread over its
   * lines by list price — the same 140 read "₹70 × 2" and took ₹140 for both.
   *
   * The exception (review, 2026-12-29) — a SERVICE row whose pieces are not all one price: a booking's Haircut at ₹300 and
   * at ₹500. There is no "price of one" to type, so that row keeps the 2026-10-14 meaning (the figure is the row's total,
   * shared by list price) and the keypad's title has no "one". A product row is always priced by the piece. The sums, and
   * which row is which, are in `row-price.ts`.
   */
  const setRowPrice = (key: string, minor: number) => {
    // Done with the figure the keypad opened on is not a price typed: no line is rewritten, a typed total stays.
    if (rowPiece(lines, key)?.nowMinor === minor) return;
    setLines((prev) => priceRow(prev, key, minor));
    setOverride(null);
  };
  /** The keypad for one row: it opens on what one piece costs now and one piece's list price — the row's, for a service row of unlike pieces; empty when a product's pieces cost different prices. */
  const openRowKeypad = (key: string) => {
    const row = rowPiece(lines, key);
    if (!row) return;
    setKeypadFor({ key, name: row.name, list: row.listMinor, one: row.perPiece && row.count > 1 });
    setKeypad(row.nowMinor === null ? '' : rupeesText(row.nowMinor));
  };

  /*
   * Jira GRW-572 — a package joins the bill beside the singles (owner, 2026-10-07: a facial rung up, then a package
   * picked, must not lose the facial). Owner, 2026-10-15 — and a second package must not lose the first: every
   * pick adds one more, the same package included (two bridal packages for two sisters); − on the tile takes the
   * last one off. Its legs are lines like any other — the route gets each with its share and its own offer id.
   */
  /** Each copy of a package gets its own key; a counter, because two picks can land in the same millisecond. */
  const packageSeq = useRef(0);
  const pickPackage = (o: Offer) => {
    if (!services) return;
    const byId = new Map(services.map((s) => [s.id, s]));
    const legs = o.serviceIds.map((id) => byId.get(id)).filter((s): s is Service => Boolean(s));
    const pkg = { id: o.id, key: `${o.id}#${++packageSeq.current}`, title: o.title, priceMinor: Number(o.comboPriceMinor ?? 0) };
    setLines((prev) => {
      if (legs.length === 0) return prev;
      if (prev.length + legs.length > MAX_LINES) {
        felt(BUZZ.tooMany);
        return prev;
      }
      felt(BUZZ.added);
      return [...prev, ...legs.map((s) => ({ ...toLine(s), pkg }))];
    });
    setOverride(null);
  };
  /** The last of that package off the bill, legs and all. */
  const oneLessPackage = (offerId: string) => {
    setLines((prev) => {
      const last = [...prev].reverse().find((l) => l.pkg?.id === offerId)?.pkg?.key;
      return last ? prev.filter((l) => l.pkg?.key !== last) : prev;
    });
    setOverride(null);
  };
  const pickStylist = (id: string | null) => {
    setStylistId(id);
    remember(STYLIST_KEY, id ?? 'nobody');
  };
  const toggleSound = () => setSoundOn(!sound);

  const money = (minor: number) => formatMoney(String(minor));
  const cameraStatus =
    cameraLast === null
      ? null
      : 'note' in cameraLast
        ? cameraLast.note
        : t('desk.scanAdded', { name: cameraLast.name, n: productCountOf(cameraLast.productId, cameraLast.variantId), total: money(totalMinor) });
  /** A code from the till's camera: onto the bill now, or — shelf still loading — queued, and the sheet says it waits. */
  const cameraScan = (code: string): 'close' | undefined => {
    if (productsLoaded) return onScans([code], true);
    queueScan(code);
    setCameraLast({ note: t('desk.scanWaiting') });
    return undefined;
  };
  const modeWord = (mode: PaymentMode) => (PAYMENT_MODES.some((m) => m.value === mode) ? tcr(`pay.${mode}`) : mode);
  /** The ways this bill is paid when the tile `mode` is tapped: two when a first way is held and differs, else one. */
  // Jira GRW-648 — `dueMinor`, not `totalMinor`: the ways of paying add up to the money that crossed the
  // counter, and points are not one of them. With no points on the bill the two are the same number.
  /** QA 2026-11-17, finding 2 — a held first part not less than the (new) total is said, never dropped silently. */
  const splitTooBig = firstWay !== null && firstWay.minor >= dueMinor;
  const waysFor = (mode: PaymentMode): Array<{ mode: PaymentMode; amountMinor: number }> => {
    if (!firstWay || firstWay.mode === mode || firstWay.minor >= dueMinor) return [{ mode, amountMinor: dueMinor }];
    return [
      { mode: firstWay.mode, amountMinor: firstWay.minor },
      { mode, amountMinor: dueMinor - firstWay.minor },
    ];
  };
  const paidByWords = (ways: Array<{ mode: PaymentMode; amountMinor: number }>) =>
    ways.length > 1 ? ways.map((w) => `${modeWord(w.mode)} ${money(w.amountMinor)}`).join(' · ') : modeWord(ways[0]!.mode);
  /**
   * QA 2026-12-29 — Cash tapped, then "Paid two ways", Cash ₹400, Complete sale: the ₹999 was saved as Cash, with no question.
   * The way tapped before was still the chosen one. The split starts with none, so the second way is asked for.
   */
  const startSplit = () => {
    setSelectedMode(null);
    setBadMode(false);
    setSplitting(true);
  };
  const clearSplit = () => {
    setSplitting(false);
    setSplitKeypad(null);
    setSplitAmount('');
    setFirstWay(null);
    setSelectedMode(null);
    setBadMode(false);
  };

  /*
   * QA of the overnight stack (item 1) — what is owed is still being asked: this bill's points (QA 2026-11-17, finding 1),
   * or its offers and the GST on top (Jira GRW-735 / GRW-736). A tap then used to do NOTHING — "Complete sale" tapped
   * within ~300 ms of a change was silently dropped. Now the tap is held: the button shows it is busy and is disabled, and
   * the sale completes the moment the quote is in, on the figures it brought.
   */
  /*
   * Jira GRW-797 (FR-5) — no answer about the offers in time: the bill is kept on this till at its own prices, as with no internet. Not
   * with a coupon typed, and only where this device knows that GST is in the prices: else what the customer owes is not known here, and
   * the till says so.
   */
  const gstKnownInside = location ? gstOnTop(location) === false : false;
  /*
   * Jira GRW-801 — a till with its copy of the money rules works the bill out itself (`billOffers.worked`): GST, offers and a coupon of
   * the copy, and it is final. A coupon the copy does not have is said to need the internet, and the bill goes on without it (FR-7).
   * Without the rules, only a business whose prices are known to include GST may bill (FR-9).
   */
  const ownMoney = billOffers.worked;
  const unquoted = offersHere && billOffers.late && (ownMoney || (gstKnownInside && !couponOn)) && quotedPoints === 0 && tillLetter(location!) !== null && deviceKey() !== null;
  const quoting = pointsChecking || (offersHere && !unquoted && (billOffers.checking || (billOffers.taxOnTop && !taxOnTopNow)));
  // QA 2026-12-29 — a quote that never answers held the tap for ever. Nothing has been sent, unless this bill was sent before (`lostWords`).
  const quoteLate = pointsLate || (offersHere && billOffers.late && !unquoted);
  const askQuoteAgain = () => {
    if (pointsLate) askPointsAgain();
    if (billOffers.late) billOffers.askAgain();
  };
  const noQuote = t(offersHere && billOffers.late && !gstKnownInside && !ownMoney ? 'noQuoteGst' : 'noQuote');
  const error = [refusedWords ?? (lostWords ? t(lostWords, { menu: salesMenu }) : quoteLate && noQuote), reason].filter(Boolean).join(' ') || null;
  const [heldTap, setHeldTap] = useState<{ mode: PaymentMode; pending: boolean } | null>(null);
  const [deletedGuest, setDeletedGuest] = useState<RefusedNumber | null>(null);
  /** The refused tap was "Keep payment pending": going on after Restore takes no money, so the button does not say it does. */
  const [refusedPending, setRefusedPending] = useState(false);
  // Review, 2026-12-29 — Restore pays as it was asked then. Another way of paying, another customer or other lines since, and
  // that refusal is over, with its button: the bill was saved as Cash after UPI was picked, or for the wrong person.
  useEffect(() => {
    if (!deletedGuest) return;
    setDeletedGuest(null);
    setError((now) => (now === deletedGuest.message ? null : now));
    // Only when one of these changes, never when the refusal itself arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMode, splitting, firstWay, client, lines]);

  /** ② — the tile that was tapped is the payment; this is the save. */
  const pay = async (mode: PaymentMode, pending = false) => {
    if (saving || lines.length === 0 || freeBlock || splitTooBig) return;
    felt(BUZZ.paid);
    setSaving(mode);
    setError(null);
    if (quoteLate) askQuoteAgain();
    setDeletedGuest(null);
    if (quoting) {
      setHeldTap({ mode, pending });
      return;
    }
    // To be paid later, a bill is never kept here: it waits for its offers once more.
    if (unquoted && pending) {
      billOffers.askAgain();
      setHeldTap({ mode, pending });
      return;
    }
    await completePay(mode, pending);
  };

  /** "12:40 pm", with its date when that was not today. */
  const savedAtWords = (iso: string) => {
    const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(d);
    const at = new Date(iso);
    return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true, ...(day(at) === day(new Date()) ? {} : { day: 'numeric', month: 'short' }),
    }).format(at);
  };

  /** Jira GRW-796 — one save at a time, also of two taps in the same moment: `saving` is this render's. */
  const paying = useRef(false);
  const keptHere = useOfflineOrders();
  const [twin, setTwin] = useState<{ bill: StoredBill; mode: PaymentMode } | null>(null);
  /** Jira GRW-798 — and one of them that was refused, opened: its reason, and Retry. */
  const [openedId, setOpened] = useState<string | null>(null);
  /** It may leave this till meanwhile (removed by the owner on another device): then nothing is open, and Back is the page's own again. */
  const opened = keptHere.some((b) => b.id === openedId && b.state === 'refused') ? openedId : null;
  const notAgain = (bill: StoredBill) => {
    setTwin(null);
    // QA of Jira GRW-798 — it may have left this till while the question was open, sent or removed: then nobody says the sale is that bill.
    const here = keptHere.some((b) => b.id === bill.id);
    setError(t(`sameSale.${here ? twinWords(bill).kept : 'gone'}`, { token: bill.token }));
  };
  useBackCloses(() => (twin ? notAgain(twin.bill) : setOpened(null)), twin !== null || opened !== null);
  /** The bill somebody said is a new sale. */
  const newSale = useRef<string | null>(null);
  /**
   * Jira GRW-806 (AC-6) — a walk-in's bill, with no internet, for a guest who has a booking still open on today's list: "Is this the same
   * visit?" Yes opens the booking's payment (one visit, one bill); No goes on as a new visit, and is not asked again for this bill.
   */
  const [sameVisit, setSameVisit] = useState<{ visit: DayVisit; day: string; mode: PaymentMode } | null>(null);
  const notSameVisit = useRef<string | null>(null);
  /** Review W3 — today's list from the server for this bill, read once its guest is picked (online only), never waited for by Pay. */
  const dayList = useRef<{ key: string; read: DayListRead } | null>(null);
  const guestPicked = client.kind !== 'none';
  useEffect(() => {
    if (!walkInTill || !location || !guestPicked || diaryUnknown) return;
    const key = `${location}|${attemptKey}`;
    if (dayList.current?.key === key) return;
    dayList.current = { key, read: readDayList(() => api.tillBookings(location)) };
  }, [walkInTill, location, guestPicked, diaryUnknown, attemptKey]);
  const tb = useTranslations('tillBookings');
  /** The save itself, once what is owed is known. */
  const completePay = async (mode: PaymentMode, pending: boolean) => {
    if (paying.current) return;
    // Jira GRW-798 (FR-9) — a bill that still waits here looks like this one: asked once, before any money is written down.
    const alike = visit || pending || fromApp || newSale.current === attemptKey || client.kind === 'none' ? null : waitingTwin(keptHere, { id: attemptKey, branch: location, totalMinor: dueMinor, who: client });
    if (alike) {
      setTwin({ bill: alike, mode });
      setSaving(null);
      return;
    }
    /*
     * QA Q1 (AC-6, BR-1) — online too: a walk-in bill for a guest with a booking still open today is asked about, from the server's list of
     * the day while online (its kept copy when that cannot be read), and the kept copy with no internet.
     */
    if (walkInTill && location && !pending && client.kind !== 'none' && notSameVisit.current !== attemptKey) {
      // Review W3 — Pay never waits on the server's list: read when the guest was picked, it is used if it is back; else the kept copy.
      const listed = diaryUnknown || dayList.current?.key !== `${location}|${attemptKey}` ? null : dayList.current.read.now();
      const day = listed ?? (await readBookings(location).catch(() => null));
      const same = day ? sameVisitAs(day.bookings, { id: client.kind === 'existing' ? client.id : null, name: client.name }, paidHere(keptHere)) : null;
      if (same && day) {
        setSameVisit({ visit: same, day: day.day, mode });
        setSaving(null);
        return;
      }
    }
    const knownOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const amounts = spread(baseAmounts.map((priceMinor) => ({ priceMinor })), totalMinor);
    // Jira GRW-648 — how many points this bill spends: all the till offered, or none.
    const redeemPoints = quotedPoints;
    const legs = lines.flatMap((l, i) => (l.product ? [] : [{ serviceId: l.serviceId, paidAmountMinor: amounts[i]!, ...(l.pkg ? { offerId: l.pkg.id } : {}) }]));
    // Owner, 2026-10-14 — the products on the bill, grouped: which, how many, what the line came to.
    // Jira GRW-599 — one entry per product, and per size of a product that has sizes (the size is what the server takes the unit from).
    // Owner, 2026-12-29 — with what each was drawn at (`baseAmounts`), before the bill's discount or a total typed up: the order page then
    // calls no typed price a discount, and says what was added on a line of its own.
    // Jira GRW-785 — "Sell anyway" rides on the lines it was said for (only the owner or a manager can have said it).
    const productLines = withSellAnyway(groupProductLines(lines, amounts, baseAmounts), canSellExpired ? sellAnyway : new Set<string>());
    const soldProducts = productLines.length > 0 ? { products: productLines } : {};
    // Owner, 2026-10-14 — a bill paid two ways goes as `payments`; the legs' one word is the larger way's.
    const ways = waysFor(mode);
    // On the receipt this reads "Paid by Swiggy"; on the done screen, the app's name where a way of paying would be.
    const paidBy = pending ? t('desk.paymentPending') : fromApp ? appWord(fromApp) : paidByWords(ways);
    const mainMode = ways.reduce((best, w) => (w.amountMinor > best.amountMinor ? w : best), ways[0]!).mode;
    const howPaid = ways.length > 1 ? { paymentMode: mainMode, payments: ways } : { paymentMode: mode };
    /**
     * Jira GRW-716 — the receipt for an order taken offline, from what the till has: the dishes at what they were rung
     * up at, the token, and no bill number — the server gives the next one when the order is sent (owner, 2026-11-16).
     * The taxes are the GST bill's to work out, and it can be printed from the order once it has reached us.
     */
    // QA, 2026-12-29 — what the bill took off by its offers, for the receipt: each is named there, as the discount is.
    const offersTaken = offersHere && !pending ? [...billOffers.bogo, ...(billOffers.couponKept && billOffers.coupon ? [billOffers.coupon] : [])] : [];
    /*
     * Jira GRW-802 (FR-1) — complete: the business, the branch's address and phone, the GSTIN, each line with its size under it and
     * its HSN, the GST by rate. `head` is the till copy's (`paper`); a copy older than 802 has none and the receipt names the business
     * alone, as before. No bill number: the server gives it when the bill reaches us (D2 way A, not yet confirmed by the accountant).
     */
    const offlineReceipt = (offlineToken: string, paidWords: string, paidTotal: number, atISO: string, head: ReceiptHead | null): BillData => {
      const figure = (minor: number) => new Intl.NumberFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
      // QA, 2026-12-29 — as the receipt on the screen: each line as it was drawn, the bill's discount on a line of its own.
      // Jira GRW-805 — a salon's services first, one row each, as they were rung up.
      const serviceRows = lines.flatMap((l, i) => (l.product ? [] : [{ name: l.name, sold: { productId: '', qty: 1, paidMinor: amounts[i]!, drawnMinor: baseAmounts[i] } }]));
      const rungAll = rungUpLines([...serviceRows.map((r) => r.sold), ...productLines]);
      const rung = { ...rungAll, lines: rungAll.lines.slice(serviceRows.length) };
      const sums = slipSums(rungAll, offersTaken, paidTotal);
      // Merge review #2 — GST rows by the money copy's registration, as the WhatsApp bill and gstShown (one source).
      const top = receiptHeadOf(head, session?.businessName ?? '', billOffers.registered);
      // AC-1 — each line by its own key, so two sizes of one shirt are two lines, each with its size.
      const items = receiptItems(
        [
          ...serviceRows.map((r, i) => ({ name: r.name, size: null, hsn: null, qty: 1, eachMinor: rungAll.lines[i]!.eachMinor, amountMinor: rungAll.lines[i]!.amountMinor })),
          ...productLines.map((p, i) => {
          const key = productLineKey(p.productId, p.variantId, p.addons);
          // Jira GRW-804 (FR-5) — a quick item is said by what was typed.
          const { name, size } = p.quick ? { name: p.quick.name, size: null } : splitSized(lines.find((l) => lineKey(l) === key)?.name ?? '', Boolean(p.variantId));
            return { name, size, hsn: products.find((x) => x.id === p.productId)?.hsn ?? null, qty: p.qty, eachMinor: rung.lines[i]!.eachMinor, amountMinor: rung.lines[i]!.amountMinor };
          }),
        ],
        figure,
      );
      const lineGst = ownMoney && !billOffers.quoted ? billOffers.lineGst : undefined;
      return {
        ...top,
        docTitle: t('offline.receiptTitle'),
        customerName: client.kind === 'none' ? null : guestName(client.name ?? '', client.phone),
        when: new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: timezone })
          .format(new Date(atISO))
          .replace(',', ''),
        orderLabel: null,
        cashier: tillPerson.name ?? null,
        number: null,
        tokenNo: null,
        offlineToken,
        // FR-2 — "Receipt. Your GST bill number follows." Never "Tax invoice".
        numberLater: t('offline.numberLater'),
        items,
        totalQty: serviceRows.length + productLines.reduce((n, p) => n + p.qty, 0),
        subTotal: figure(sums.subTotalMinor),
        adjustments: [
          ...(rung.offMinor > 0 ? [{ label: t('billOff'), amount: `-${figure(rung.offMinor)}` }] : []),
          ...(rung.offMinor < 0 ? [{ label: t('billExtra'), amount: `+${figure(-rung.offMinor)}` }] : []),
          ...offersTaken.map((o) => ({ label: o.name, amount: `-${figure(o.offMinor)}` })),
          ...gstAdjustments(
            { collectsTax: top.collectsTax, lineGst, onTopMinor: sums.taxMinor, onTopLabel: t('offers.gst') },
            {
              tax: (name, rate, included) => t(included ? 'offline.taxAtIncluded' : 'offline.taxAt', { tax: name, rate: String(rate) }),
              taxable: (rate) => t('offline.taxable', { rate: String(rate) }),
            },
            figure,
          ),
        ],
        roundOff: null,
        grandTotal: money(paidTotal),
        paidBy: t('offline.paidBy', { ways: paidWords }),
      };
    };
    /*
     * Jira GRW-808 — the kitchen slips of a bill or a table's round kept on this device: cut by the stations of the till's copy (FR-1), the dish
     * with its size, add-ons and note (FR-2; no guest's name or phone). What became of each (printed, or "the kitchen did not get it") goes
     * with the bill or the round (`note`), for the server to file at sync (FR-4, FR-5). No copy of the stations: one slip, as with none.
     */
    /** The dishes as slips cut them, with the till's copy of the stations; null where this till sends nothing to a kitchen. */
    const kitchenLinesFor = async (branch: string, refs: ReadonlyArray<number | string>) => {
      if (!hasOrderQueue(areas)) return null;
      const kitchen = (await copyForTill(branch).catch(() => null))?.kitchen ?? null;
      const dishLines = productLines.map((p, i) => {
        const key = productLineKey(p.productId, p.variantId, p.addons);
        const name = p.quick ? p.quick.name : (lines.find((l) => lineKey(l) === key)?.name ?? '');
        return { ref: refs[i] ?? i, categoryId: products.find((x) => x.id === p.productId)?.categoryId ?? null, name, qty: p.qty };
      });
      return { kitchen, dishLines };
    };
    /** Review #4 — the slips "not told yet", kept with the bill or round from the moment it is kept: never sent ahead of the printer. */
    const slipsBeforeKeep = async (branch: string, refs: ReadonlyArray<number | string>): Promise<SlipSent[]> => {
      const cut = await kitchenLinesFor(branch, refs);
      return cut ? pendingSlips(cut.dishLines, cut.kitchen) : [];
    };
    /** SEC-3 — a "No" signed by the one signed in, over this bill's or round's slip. */
    const notGotSigner = (branch: string, ref: string) => async (slip: SlipSent): Promise<string | null> => {
      const tenantId = session?.tenantId;
      const device = deviceKey();
      if (!tenantId || !device || !slip.saidBy) return null;
      return signTextFor(tenantId, slip.saidBy, notGotText({ tenantId, branch, deviceKey: device, ref, saidBy: slip.saidBy, station: slip.station, lineIds: slip.lineIds }));
    };
    const kitchenSlipsFor = async (
      branch: string, offlineToken: string | null, takenAt: Date, refs: ReadonlyArray<number | string>, destination: string, note: (sent: SlipSent[]) => void,
      sign: (slip: SlipSent) => Promise<string | null>,
    ): Promise<OfflineSlipJob[]> => {
      const cut = await kitchenLinesFor(branch, refs);
      if (!cut) return [];
      const { kitchen, dishLines } = cut;
      return slipJobsOf(
        dishLines,
        kitchen,
        {
          letter: tillLetter(branch) ?? 'A', branch,
          day: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(takenAt),
          when: new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(takenAt),
          destination, offlineToken, takenBy: tillPerson.name?.trim() || null, saidBy: session?.userId ?? null, sign,
        },
        note,
      );
    };
    /*
     * Jira GRW-807 (FR-6) — the room is run from this till with no internet: the round is kept as the table's change, at the prices shown
     * (BR-1), and sent with the rest of the table when the internet is back. The kitchen slip waits for the server.
     */
    // Review #3 — the same offline signal as the takeover and the sheet: the room's own (no copy fetched), not only the browser's.
    if (pending && atTable && location && roomIsKept(location) && roomIsOffline(location)) {
      // Jira GRW-808 (review #4) — the round's slips go with it from the start, "not told yet".
      const cut = await kitchenLinesFor(location, productLines.map((_, i) => i));
      const kept = await keepTableRound(
        location,
        atTable.id,
        productLines.map((p) => ({
          productId: p.productId,
          ...(p.variantId ? { variantId: p.variantId } : {}),
          qty: p.qty,
          paidMinor: p.paidMinor,
          ...(p.addons && p.addons.length > 0 ? { addons: p.addons } : {}),
          name: lines.find((l) => lineKey(l) === productLineKey(p.productId, p.variantId, p.addons))?.name ?? '',
          // Review #4 — the dish's GST rate, so the till's total has the GST the server adds on top.
          gstRateBp: products.find((x) => x.id === p.productId)?.gstRateBp ?? null,
        })),
        guests,
        session?.userId ?? null,
        session?.tenantId ?? null,
        cut ? (ids) => pendingSlips(cut.dishLines.map((l, i) => ({ ...l, ref: ids[i] ?? l.ref })), cut.kitchen) : undefined,
      );
      setSaving(null);
      if (kept) {
        // Jira GRW-808 (FR-1) — the round's slips, one per station, printed here: the kitchen's screen hears of it only at sync.
        if (kept.action.kind === 'round') {
          const actionId = kept.actionId;
          const jobs = await kitchenSlipsFor(location, null, new Date(kept.takenAt), kept.action.lines.map((l) => l.lineId), `${tPrint('typeDineIn').toLocaleUpperCase()} · ${atTable.label}`, (sent) => void noteRoundSlips(location, actionId, sent), notGotSigner(location, actionId));
          if (jobs.length > 0) void printer.printOfflineSlips(jobs);
        }
        nextCustomer();
        setTableSent(tTables('room.sentOffline', { table: atTable.label }));
        setAtTable(null);
        setGuests(null);
        setMapKey((k) => k + 1);
      } else setTableSent(tTables('room.notKept'));
      return;
    }
    paying.current = true;
    try {
      /*
       * Two writes, chosen by what is being paid for — the whole reason this screen can serve both.
       *
       * A walk-in's payment CREATES the visit: `recordCounterSale`. A booking's payment COMPLETES rows that
       * already exist: `checkout`. Sending a sale for a booking would take the money correctly and leave the
       * booking `confirmed` for ever beside a duplicate visit, which is the one mistake worth the branch.
       *
       * `checkout` takes the ORIGINAL leg's amount directly and everything else as `extraServices`; a leg of
       * the booking the client did not have is `cancelMemberIds`, which releases its chair. The booked legs
       * still on the bill are matched by service and package (`payBooked`), so a line the desk removed cancels rather than lingering.
       */
      const settled = visit
        ? await (async () => {
            const { legIds, cancelled } = payBooked(lines, [visit.appointment, ...visit.legs]);
            // The leg the checkout is addressed to keeps its own amount; anything matched after it rides as a group member.
            const originalIdx = legIds.indexOf(visit.appointment.id);
            const groupMembers: Array<{ appointmentId: string; paidAmountMinor: number; schedulableId?: string }> = [];
            const extraServices: Array<{ serviceId: string; paidAmountMinor: number; schedulableId?: string; offerId?: string }> = [];
            lines.forEach((l, i) => {
              if (i === originalIdx || l.product) return;
              const id = legIds[i];
              if (id) groupMembers.push({ appointmentId: id, paidAmountMinor: amounts[i]!, ...(stylistId ? { schedulableId: stylistId } : {}) });
              else extraServices.push({ serviceId: l.serviceId, paidAmountMinor: amounts[i]!, ...(l.pkg ? { offerId: l.pkg.id } : {}), ...(stylistId ? { schedulableId: stylistId } : {}) });
            });
            // Whatever of the booking nobody claimed: the client did not have it.
            const cancelMemberIds = cancelled.filter((id) => id !== visit.appointment.id);
            /*
             * Jira GRW-806 (FR-4) — no internet: the booking's payment is kept on this device under the till's token, and sent to the checkout
             * when the connection is back, with the booking as the till's list had it. Every booked service is paid (a service taken off, or
             * points, wait for the internet); services and products may be added, the price may be lowered, and it may be paid two ways.
             */
            const bookingTill = visit.appointment.locationId ?? location;
            const keepBooking = async (largeConfirmed = false): Promise<(CheckoutResponse & { offlineToken: string; replayed: false; paidAt: string }) | null> => {
              const device = deviceKey();
              const letter = bookingTill ? tillLetter(bookingTill) : null;
              if (!bookingTill || !letter || !device || redeemPoints > 0) return null;
              // Review CR2 — on the booking's own day only, before any money is taken: the server would refuse any other day at sync.
              // Review R2 — by the branch's zone, from its kept list of the day, as the server judges it.
              const branchList = await readBookings(bookingTill).catch(() => null);
              if (!bookedToday([visit.appointment, ...visit.legs], bookingZone(branchList, timezone))) throw new BillNotKept('bookingDay');
              const days = await daysOver(bookingTill);
              if (days !== null) throw new BillNotKept('pricesOver', days);
              const booked = [visit.appointment, ...visit.legs];
              const bookedIds = [visit.appointment.id, ...groupMembers.map((m) => m.appointmentId)];
              const bookedOf = bookedIds.map((id) => booked.find((b) => b.id === id));
              if (originalIdx < 0 || cancelMemberIds.length > 0 || bookedOf.some((b) => !b?.serviceId) || extraServices.some((x) => x.offerId) || (stylistId && stylistId !== visit.appointment.providerId)) {
                throw new BillNotKept('bookingChanged');
              }
              if (totalMinor !== afterOffersMinor || billOffers.taxMinor !== 0) throw new BillNotKept('visitOffers');
              const paidHere = productLines.reduce((n, p) => n + p.paidMinor, 0) + amounts.reduce((n, a, i) => (lines[i]?.product ? n : n + a), 0);
              if (!largeConfirmed && paidHere > largeAmountCeiling(worth)) throw new ApiError(409, 'That amount is far more than this visit usually costs.', 'amount_unusually_large');
              const takenAt = new Date();
              const paidAmountMinor = amounts[originalIdx]!;
              const members = groupMembers.map((m) => ({ appointmentId: m.appointmentId, paidAmountMinor: m.paidAmountMinor }));
              const extras = extraServices.map((x) => ({ serviceId: x.serviceId, paidAmountMinor: x.paidAmountMinor }));
              const serviceIds = bookedOf.map((b) => b!.serviceId!);
              const minutesOf = (b: Appointment) => Math.max(1, Math.round((Date.parse(b.endAt) - Date.parse(b.startAt)) / 60_000));
              const soldServices = [
                ...bookedOf.map((b, i) => ({ serviceId: b!.serviceId!, name: b!.serviceName, minutes: minutesOf(b!), listMinor: b!.prepaidAt ? 0 : Number(b!.priceMinor ?? 0), paidMinor: i === 0 ? paidAmountMinor : members[i - 1]!.paidAmountMinor })),
                ...extras.map((x) => {
                  const listed = services?.find((y) => y.id === x.serviceId);
                  return { serviceId: x.serviceId, name: listed?.name ?? lines.find((l) => !l.product && l.serviceId === x.serviceId)?.name ?? '', minutes: Math.max(1, listed?.durationMin ?? 1), listMinor: Number(listed?.priceMinor ?? 0), paidMinor: x.paidAmountMinor };
                }),
              ];
              const customerId = visit.appointment.customerId ?? null;
              // What the server signs it by (`saveOfflineCheckout`): the booking's guest, how it was paid, the products, the services in order, the booked stylist.
              const content = {
                customerId, customer: null, paymentMode: howPaid.paymentMode, payments: 'payments' in howPaid ? howPaid.payments : null, products: productLines,
                services: [{ serviceId: serviceIds[0]!, paidAmountMinor }, ...members.map((m, i) => ({ serviceId: serviceIds[i + 1]!, paidAmountMinor: m.paidAmountMinor })), ...extras],
                schedulableId: visit.appointment.providerId ?? null,
              };
              const seller = session?.tenantId && tillPerson.userId ? await signFor({ tenantId: session.tenantId, branch: bookingTill, deviceKey: device, key: attemptKey, takenAt: takenAt.toISOString(), soldBy: tillPerson.userId, totalMinor: dueMinor, content }) : null;
              const kept = await keep({
                id: attemptKey, tenantId: session?.tenantId ?? null, branch: bookingTill, letter, takenAt: takenAt.toISOString(),
                day: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(takenAt),
                lines: productLines.map((p) => {
                  const key = productLineKey(p.productId, p.variantId, p.addons);
                  const { name, size } = p.quick ? { name: p.quick.name, size: null } : splitSized(lines.find((l) => lineKey(l) === key)?.name ?? '', Boolean(p.variantId));
                  return { productId: p.productId, ...(p.variantId ? { variantId: p.variantId } : {}), ...(p.addons ? { addons: p.addons } : {}), name, ...(size ? { size } : {}), qty: p.qty, listMinor: p.drawnMinor ?? p.paidMinor, paidMinor: p.paidMinor };
                }),
                services: soldServices,
                discountMinor: listMinor - totalMinor,
                offers: { offMinor: 0 },
                gst: { onTop: false, taxMinor: 0, quoted: billOffers.quoted },
                totalMinor: dueMinor,
                payments: ways,
                // The booking's guest by id alone: no name or phone is kept with the bill.
                customer: customerId ? { id: customerId } : {},
                bodyFor: (tokenNo) => ({
                  bookingId: visit.appointment.id, location: bookingTill, idempotencyKey: attemptKey, paidAmountMinor,
                  ...(members.length ? { groupMembers: members } : {}), ...(extras.length ? { extraServices: extras } : {}), ...howPaid, ...soldProducts,
                  ...(largeConfirmed ? { confirmLargeAmount: true } : {}),
                  offline: {
                    deviceKey: device, tokenNo, takenAt: takenAt.toISOString(), ...(session?.userId ? { takenBy: session.userId } : {}), ...(seller ?? {}),
                    booked: { startAt: visit.appointment.startAt, schedulableId: visit.appointment.providerId ?? null, customerId, serviceIds },
                  },
                }),
              });
              if (!kept.ok && kept.why === 'changed') throw new ApiError(409, t('offline.keptAlready', { token: kept.token }), 'idempotency_key_in_use');
              if (!kept.ok) throw new BillNotKept(kept.why === 'write_failed' ? 'writeFailed' : 'keepFailed');
              setProducts((shelf) => lessSold(shelf, productLines));
              return { appointmentId: visit.appointment.id, originalCancelled: false, bookingGroupId: visit.appointment.bookingGroupId ?? visit.appointment.id, extraAppointmentIds: [], offlineToken: kept.token, replayed: false, paidAt: takenAt.toISOString() };
            };
            const keptBooking = knownOffline && bookingTill && tillLetter(bookingTill) ? await guard((confirmed) => keepBooking(confirmed)) : null;
            const r = keptBooking ?? await guard((confirmed) =>
              api.checkout(visit.appointment.id, {
                ...(originalIdx >= 0 ? { paidAmountMinor: amounts[originalIdx]! } : {}),
                ...(stylistId ? { schedulableId: stylistId } : {}),
                ...howPaid,
                ...soldProducts,
                ...(extraServices.length ? { extraServices } : {}),
                ...(groupMembers.length ? { groupMembers } : {}),
                ...(cancelMemberIds.length ? { cancelMemberIds } : {}),
                // Jira GRW-648 — the points, with the GROSS lines: the API takes them off the lines itself.
                ...(redeemPoints > 0 ? { redeemPoints } : {}),
                ...freeReasonSent,
                // QA 2026-12-29 — its answer lost, the same payment again is answered as taken, not as somebody else's.
                idempotencyKey: attemptKey,
                ...(confirmed ? { confirmLargeAmount: true } : {}),
              }),
            ).catch(async (e: unknown) => {
              // The request never reached us: kept here, as a walk-in's is.
              const held = neverArrived(e) ? await guard((confirmed) => keepBooking(confirmed)) : null;
              if (held) return held;
              throw e;
            });
            const offlineToken = 'offlineToken' in r ? r.offlineToken : undefined;
            return {
              appointmentId: r.appointmentId,
              // What the customer handed over. With points on the bill that is less than the lines come to.
              paidMinor: dueMinor,
              schedulableId: stylistId,
              // QA Q4 — the receipt is dated when the money was taken (kept offline: the till's time), not when the booking was for.
              startAt: r.paidAt ? new Date(r.paidAt).toISOString() : new Date().toISOString(),
              savedAt: r.paidAt ?? visit.appointment.startAt,
              tokenNo: null as number | null,
              earnedPoints: r.rewards?.earnedPoints ?? 0,
              rewards: r.rewards ?? null,
              kot: undefined as KitchenSlips | undefined,
              offlineToken: offlineToken as string | undefined,
              replayed: r.replayed === true,
            };
          })()
        : await (async () => {
            // No client is an app's order (the guest is the app's), a kitchen's order with nobody on it (Jira GRW-747), or a
            // shop's bill of products (owner, 2026-12-29); every other sale names one before it gets here.
            // Jira GRW-716 — a guest added offline carries their number on the order; the server finds or makes them by it.
            const named = client as { name: string; phone?: string | null };
            const who = token ? { queueEntryId: token.id } : client.kind === 'existing' ? { customerId: client.id } : client.kind === 'none' ? {} : { ...(named.name ? { customerName: named.name } : {}), ...(named.phone ? { customerPhone: named.phone } : {}) };
            const appOrder = fromApp ? { channel: fromApp, ...(appOrderNo.trim() ? { externalRef: appOrderNo.trim() } : {}) } : null;
            const common = {
              ...who,
              // Jira GRW-801 — this till works bills out by the shared money rules: its bill's discount comes after the offers (BR-1).
              moneyRules: MONEY_RULES_VERSION,
              services: legs,
              ...howPaid,
              ...(pending ? { paymentPending: true } : {}),
              // An app's order is paid to the app: the till says where it came from (the server takes it as "other").
              ...(appOrder ?? {}),
              // Jira GRW-809 (FR-6) — an order left to be paid stays on this till: only it takes the money with no internet.
              ...(pending && !atTable && deviceKey() ? { till: { deviceKey: deviceKey()! } } : {}),
              ...soldProducts,
              ...(redeemPoints > 0 ? { redeemPoints } : {}),
              ...freeReasonSent,
              // Jira GRW-735 — a kept coupon, by its code; the server takes it and the buy-get offers off the lines itself.
              ...(offersHere && couponOn && billOffers.couponKept ? { couponCode: couponCode! } : {}),
              idempotencyKey: attemptKey,
              ...(token || !location ? {} : { location }),
              // Jira GRW-720 — how it is eaten; an app's order is a delivery by where it came from and names none.
              ...(atTable
                ? {
                    tableId: atTable.id,
                    // Jira GRW-807 (FR-1, FR-2) — the round's own action id (its try's key), and the bill it is for: the open one, or the new
                    // bill's id made here. Sent again after a lost answer, it is one round; a table opened by somebody else since is refused.
                    tableBillId: atTable.billId ?? attemptKey,
                    actionId: attemptKey,
                    takenAt: takenAtOf(attemptKey),
                    ...(atTable.seated ? { tableSeated: true } : {}),
                    ...(guests ? { guests } : {}),
                  }
                : tablesHere && !fromApp
                  ? { orderType: orderTab === 'dine_in' ? ('dine_in' as const) : ('takeaway' as const) }
                  : {}),
            };
            /*
             * Jira GRW-716 — no internet: a paid counter order of products is kept on this device under the till's own
             * token ("A12") and sent when the connection is back. Only when the request never reached us (or the browser
             * already knows it is offline): a refusal from the server is the server's answer, never taken offline.
             */
            // Jira GRW-805 — and a salon's walk-in with its services, paid in full: the visit is saved in the diary when it is sent.
            // Jira GRW-809 — and an order of products left to be paid, or a delivery app's: neither takes money at this counter.
            const takesNoMoney = pending || fromApp !== null;
            const tillAt = location && !token && !atTable && (!takesNoMoney || legs.length === 0) && (legs.length === 0 || walkInTill) && redeemPoints === 0 ? location : null;
            const letter = tillAt ? tillLetter(tillAt) : null;
            /*
             * Jira GRW-808 — the kitchen slips of a bill kept on this device: cut by the stations of the till's copy (FR-1), the dish with its size,
             * add-ons and note (FR-2; no guest's name or phone). What became of each (printed, or "the kitchen did not get it") goes into the
             * kept bill, for the server to file it at sync (FR-4, FR-5). No copy of the stations: one slip, as a branch without stations.
             */
            // Jira GRW-796 — null: not a bill this till can keep. A bill it can, and could not store, stays open (`BillNotKept`).
            const keepOffline = async (largeConfirmed = false) => {
              const device = deviceKey();
              if (!tillAt || !letter || !device) return null;
              // Jira GRW-800 (D5) — a till that was never closed: the prices were young enough when it opened.
              const days = await daysOver(tillAt);
              if (days !== null) throw new BillNotKept('pricesOver', days);
              // Jira GRW-801 (FR-9) — no copy of the money rules, and GST may be added on top: what the guest owes is not known here.
              if (offersHere && !ownMoney && !gstKnownInside) throw new BillNotKept('rulesMissing');
              // FR-8 — far more than the catalogue prices (`worth`, as the server's `listPriceOf`; a typed row price is not one): asked here, as
              // online, and the yes goes with the bill.
              // Review of GRW-805 (CR6) — the services too: a haircut typed as ₹50,000 is asked about offline, as online.
              const paidHere = productLines.reduce((n, p) => n + p.paidMinor, 0) + legs.reduce((n, l) => n + l.paidAmountMinor, 0);
              if (!largeConfirmed && paidHere > largeAmountCeiling(worth)) throw new ApiError(409, 'That amount is far more than this visit usually costs.', 'amount_unusually_large');
              // Jira GRW-809 — a coupon is taken when the money is; a delivery app's order needs its number, once per till.
              if (pending && common.couponCode) throw new ApiError(409, t('offline.laterCoupon'), 'later_coupon');
              if (fromApp) {
                const no = appOrderNo.trim().toUpperCase();
                if (!/^[A-Za-z0-9]{1,40}$/.test(no)) throw new ApiError(409, t('offline.appNumber', { app: appWord(fromApp) }), 'app_number');
                if (appOrderKeptHere(keptHere, pickupCopy, tillAt, fromApp, no)) throw new ApiError(409, t('offline.appKept', { app: appWord(fromApp), no }), 'app_order_kept');
              }
              // Jira GRW-805 (FR-8) — a salon's bill names the guest; a phone number is not needed.
              if (legs.length > 0 && !(client.kind !== 'none' && client.name?.trim())) throw new BillNotKept('nameMissing');
              /*
               * Review of GRW-805 (CR2) — a bill with services takes no offer and adds no GST on top, online or offline (the server refuses
               * one that does: `assertVisitAddsUp`). Said here, before the money is taken, in words that say why: never "could not keep".
               */
              if (legs.length > 0 && (totalMinor !== afterOffersMinor || billOffers.taxMinor !== 0)) throw new BillNotKept('visitOffers');
              const takenAt = new Date();
              // Jira GRW-805 (FR-2) — who did it: the stylist, or nobody (no diary slot).
              const doneBy = legs.length > 0 && stylistId ? { schedulableId: stylistId } : { noStylist: true as const };
              // Each service as the till's copy had it, in the order it was rung up (BR-1): the visit ends when it was paid (FR-4).
              const serviceLines = lines.filter((l) => !l.product);
              const soldServices = legs.map((leg, i) => {
                const listed = services?.find((x) => x.id === leg.serviceId);
                return {
                  serviceId: leg.serviceId, name: serviceLines[i]?.name ?? listed?.name ?? '', minutes: listed?.durationMin ?? 0,
                  listMinor: Number(listed?.priceMinor ?? 0), paidMinor: leg.paidAmountMinor, ...(leg.offerId ? { offerId: leg.offerId } : {}),
                };
              });
              const lineGst = ownMoney && !billOffers.quoted ? billOffers.lineGst : undefined;
              // Jira GRW-803 (FR-1, FR-3) — the one at the till takes the money: named on the bill, and signed with their key on this device.
              // Review S9 — the signature covers how it was paid, what was sold and to whom, as this body sends them.
              // Round 2 (R5) — and a walk-in's name and phone, as the body sends them.
              const content = {
                customerId: 'customerId' in who ? who.customerId : null,
                customer: await customerHash(attemptKey, 'customerName' in who ? who.customerName : null, 'customerPhone' in who ? who.customerPhone : null),
                paymentMode: takesNoMoney ? null : howPaid.paymentMode, payments: !takesNoMoney && 'payments' in howPaid ? howPaid.payments : null, products: productLines,
                // Jira GRW-805 — a salon's bill: its services and who did them, as the body sends them.
                ...(legs.length > 0 ? { services: legs, schedulableId: 'schedulableId' in doneBy ? doneBy.schedulableId : null } : {}),
              };
              const seller = session?.tenantId && tillPerson.userId ? await signFor({ tenantId: session.tenantId, branch: tillAt, deviceKey: device, key: attemptKey, takenAt: takenAt.toISOString(), soldBy: tillPerson.userId, totalMinor: dueMinor, content }) : null;
              // Jira GRW-808 (review #4) — its slips go with it from the start, "not told yet": it is not sent until they are (or a minute passes).
              const pendingNow = await slipsBeforeKeep(tillAt, productLines.map((_, i) => i));
              // Jira GRW-809 — with no money taken, the body says none.
              const sent: Record<string, unknown> = { ...common };
              if (takesNoMoney) {
                delete sent.paymentMode;
                delete sent.payments;
              }
              const kept = await keep({
                id: attemptKey, tenantId: session?.tenantId ?? null, branch: tillAt, letter, takenAt: takenAt.toISOString(),
                day: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(takenAt),
                ...(pending ? { pending: true as const } : {}),
                ...(fromApp ? { app_order: { channel: fromApp, ref: appOrderNo.trim() } } : {}),
                lines: productLines.map((p, i) => {
                  const key = productLineKey(p.productId, p.variantId, p.addons);
                  const { name, size } = p.quick ? { name: p.quick.name, size: null } : splitSized(lines.find((l) => lineKey(l) === key)?.name ?? '', Boolean(p.variantId));
                  return {
                    productId: p.productId, ...(p.variantId ? { variantId: p.variantId } : {}), ...(p.addons ? { addons: p.addons } : {}), name, ...(size ? { size } : {}),
                    qty: p.qty, listMinor: p.drawnMinor ?? p.paidMinor, paidMinor: p.paidMinor,
                    ...(billOffers.lineOffers ? { offers: (billOffers.lineOffers[i] ?? []).map(({ offerId, kind, offMinor }) => ({ offerId, kind, offMinor })) } : {}),
                    // Jira GRW-801 (FR-4) — the line's GST as the till worked it out: what the guest paid, saved as it is.
                    ...(lineGst?.[i] ? { gst: lineGst[i] } : {}),
                  };
                }),
                ...(soldServices.length > 0 ? { services: soldServices } : {}),
                ...(lineGst && billOffers.rulesVersion ? { rulesVersion: billOffers.rulesVersion } : {}),
                // Security review of GRW-801 (#1) — the paper says "GST included" from this device's copy: said with the bill, for the server to judge.
                ...(!taxOnTopNow && taxInsideOfLines(lineGst, billOffers.registered) ? { gstShown: true } : {}),
                discountMinor: listMinor - totalMinor,
                offers: { offMinor: totalMinor - afterOffersMinor, ...(common.couponCode ? { couponCode: common.couponCode } : {}) },
                gst: { onTop: taxOnTopNow, taxMinor: billOffers.taxMinor, quoted: billOffers.quoted },
                totalMinor: dueMinor,
                payments: takesNoMoney ? [] : ways,
                // Security 2026-12-29 — a customer on file is their id: no name or phone is left on the device.
                customer: client.kind === 'none' ? {} : client.kind === 'existing' ? { id: client.id } : { ...(client.name ? { name: client.name } : {}), ...(client.phone ? { phone: client.phone } : {}) },
                bodyFor: (tokenNo) => ({ ...sent, ...doneBy, location: tillAt, idempotencyKey: attemptKey, ...(largeConfirmed ? { confirmLargeAmount: true } : {}), offline: { deviceKey: device, tokenNo, takenAt: takenAt.toISOString(), ...(session?.userId ? { takenBy: session.userId } : {}), ...(seller ?? {}), ...(pendingNow.length > 0 ? { slips: pendingNow } : {}) } }),
              }, pendingNow.length > 0 ? { slipsMs: SLIP_HOLD_MS } : {});
              // Kept before as another bill (on Hold, opened in two tabs): refused, as the server would, in words of its own. It is not in
              // the menu yet, and rung up again it is sold twice. The way on, a new bill, is beside it.
              if (!kept.ok && kept.why === 'changed') throw new ApiError(409, t('offline.keptAlready', { token: kept.token }), 'idempotency_key_in_use');
              if (!kept.ok) throw new BillNotKept(kept.why === 'write_failed' ? 'writeFailed' : 'keepFailed');
              setProducts((shelf) => lessSold(shelf, productLines));
              rememberHere(takenAt);
              const offlineToken = kept.token;
              // Jira GRW-730 — the slip printed offline names whoever is at this till, as the server's would.
              // QA 2026-12-29 — a shop has no kitchen: no slip, and its paid screen says "Print bill", as online.
              // Jira GRW-808 (FR-1, FR-2) — one slip per station, as the server would cut them, each with the till's own number for the day.
              const slipJobs = await kitchenSlipsFor(tillAt, offlineToken, takenAt, productLines.map((_, i) => i), (fromApp ? appWord(fromApp) : orderTab === 'dine_in' && tablesHere ? tPrint('typeDineIn') : tPrint('typeTakeaway')).toLocaleUpperCase(), (slips) => void noteSlips(attemptKey, slips), notGotSigner(tillAt, attemptKey));
              const at = takenAt.toISOString();
              return {
                appointmentId: attemptKey, tokenNo: null, offlineToken, schedulableId: 'schedulableId' in doneBy ? doneBy.schedulableId : null, startAt: at, rewards: undefined, kot: undefined as KitchenTicketDto | undefined, offlineSlips: slipJobs,
                legs: legs.map((l) => ({ appointmentId: attemptKey, serviceId: l.serviceId, paidAmountMinor: l.paidAmountMinor, startAt: at, endAt: at })),
              };
            };
            /*
             * FR-8 — offered again today at this till with no internet; the list goes at sign-out. Review of GRW-803 (C6): "today's customers of
             * this till" are those of every bill it took today, online too, so the list is there when the internet goes.
             */
            const rememberHere = (at: Date) => {
              if (!tillAt || !session?.tenantId || client.kind === 'none') return;
              void rememberCustomer(session.tenantId, tillAt, new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at), client.kind === 'existing' ? { id: client.id, name: client.name ?? null } : { name: client.name ?? null });
            };
            const kept = tillAt && letter && (knownOffline || unquoted) ? await guard((confirmed) => keepOffline(confirmed)) : null;
            const r =
              kept ??
              (await guard((confirmed) =>
                api.recordCounterSale(
                  stylistId && legs.length > 0
                    ? { ...common, schedulableId: stylistId, ...(confirmed ? { confirmLargeAmount: true } : {}) }
                    : { ...common, noStylist: true, ...(confirmed ? { confirmLargeAmount: true } : {}) },
                ),
              ).catch(async (e: unknown) => {
                const held = neverArrived(e) ? await guard((confirmed) => keepOffline(confirmed)) : null;
                if (held) return held;
                throw e;
              }));
            if (!('offlineToken' in r && r.offlineToken)) rememberHere(new Date());
            return {
              appointmentId: r.appointmentId,
              /*
               * Owner, 2026-10-14 — the legs are the services; the products on the bill are the rest of what was paid.
               *
               * Jira GRW-648 — and `dueMinor` when points came off, because these two are not the same thing
               * any more: the legs come back NET of the reward discount and the product lines are the gross
               * figures this request sent, so adding them would count the discount once and not the other.
               * GST on top is the same: neither carries it (paid-amount.ts).
               */
              paidMinor: paidOnBill({
                dueMinor,
                totalMinor,
                linesMinor: r.legs.reduce((sum, l) => sum + l.paidAmountMinor, 0) + productLines.reduce((sum, p) => sum + p.paidMinor, 0),
                taxOnTop: taxOnTopNow,
                pointsUsed: redeemPoints > 0,
                offersTaken: offersHere && billOffers.offersMinor > 0,
                pending,
                pointsMinor: redeemPoints > 0 ? discountMinor : 0,
                taxMinor: billOffers.taxMinor,
              }),
              schedulableId: r.schedulableId,
              startAt: r.startAt,
              savedAt: r.startAt,
              tokenNo: r.tokenNo ?? null,
              earnedPoints: r.rewards?.earnedPoints ?? 0,
              rewards: r.rewards ?? null,
              // Jira GRW-713 — the kitchen's ticket for this order, printed below if this counter prints them. Jira GRW-733 — every station's.
              kot: 'kots' in r ? slipsOf(r) : r.kot,
              offlineSlips: 'offlineSlips' in r ? r.offlineSlips : undefined,
              offlineToken: 'offlineToken' in r ? (r.offlineToken ?? undefined) : undefined,
              replayed: 'replayed' in r && r.replayed === true,
            };
          })();
      const result = settled;
      setLost(null);
      answeredKey.current = attemptKey;
      dropHeld(attemptKey);
      // Jira GRW-716 — offline there is nothing to read again; the screen refreshes when the order is sent.
      if (!result.offlineToken) (productsOnly ? refreshWhenFree : (r: typeof router) => r.refresh())(router);
      const paidMinor = pending && !taxOnTopNow ? totalMinor : result.paidMinor;
      const stylist = result.schedulableId ? (shownProviders.find((p) => p.id === result.schedulableId)?.displayName ?? null) : null;
      const when = new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
        timeZone: timezone,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(result.startAt));
      // Jira GRW-716 — an order taken offline goes by its till's token, never by a guessed next number.
      const offlineToken = result.offlineToken;
      const tokenNo = offlineToken ? null : (result.tokenNo ?? token?.tokenNo ?? nextTokenNo ?? null);
      onSaleCompleted?.(result.appointmentId);
      // Jira GRW-713 — the kitchen's ticket and the guest's bill. After the sale is saved, never in its way (BR-03).
      const channel = fromApp ?? 'counter';
      // Jira GRW-720 — the slip says how it is eaten ("TAKEAWAY"); the server decided the same from the same choice.
      const orderType = fromApp ? ('delivery' as const) : tablesHere && orderTab === 'dine_in' ? ('dine_in' as const) : ('takeaway' as const);
      // Jira GRW-808 (FR-1) — with no internet the paper is the kitchen's only way to hear of it: its slips print whatever the auto-print setting.
      const slipsNow = 'offlineSlips' in result && result.offlineSlips && result.offlineSlips.length > 0 ? result.offlineSlips : null;
      if (slipsNow) void printer.printOfflineSlips(slipsNow);
      else printer.autoKot(result.kot, { tokenNo, offlineToken, channel, orderType, ...(atTable ? { tableName: atTable.label } : {}) });
      // Jira GRW-721 — sent to a table: back to the map, which reads again and shows the table busy.
      if (pending && atTable) {
        // Review #5 — the table and its bill moved on: keys kept for their earlier unanswered changes go.
        tableMovedOn(atTable.id, atTable.billId, result.appointmentId);
        nextCustomer();
        setTableSent(tTables('sent', { table: atTable.label }));
        setAtTable(null);
        setGuests(null);
        setMapKey((k) => k + 1);
        return;
      }
      if (pending) {
        nextCustomer();
        setQueuedBanner({ tokenNo, amountMinor: paidMinor, saleId: result.appointmentId, kot: result.kot, channel });
        return;
      }
      // A delivery app bills its own guest, and issuing has no client of ours to name: only the counter's own bills print.
      // Jira GRW-716 — offline: the receipt the till builds itself, with no bill number yet (owner, 2026-11-16).
      const receipt = offlineToken ? offlineReceipt(offlineToken, paidBy, paidMinor, result.startAt, (location ? (await copyForTill(location))?.paper : null) ?? null) : undefined;
      // Owner, 2026-12-01 — the bill's own number, asked before the till prints the same bill (see billNumberOf). An
      // offline sale has none yet, and a delivery app's guest is billed by the app.
      const facts = receipt || channel !== 'counter' ? null : await billFactsWithin(result.appointmentId, { issue: countedShelf }, ANSWER_LIMIT_MS);
      const billNo = facts?.number ?? null;
      // Jira GRW-801 (AC-2) — the GST the prices hold: the bill's own document says it; a bill kept with no internet, the till's own figures.
      // Review of GRW-801 (#1) — offline as online: only a GST-registered business's bill says it (`showsTax`).
      const taxInside = receipt ? (taxOnTopNow ? null : taxInsideOfLines(billOffers.lineGst, billOffers.registered)) : (facts?.taxInside ?? null);
      if (receipt) printer.autoReceipt(receipt);
      else if (productsOnly && channel === 'counter') printer.autoBill(result.appointmentId);
      const here = branch.branches.find((b) => b.id === location) ?? session?.branches?.find((b) => b.id === location);
      // QA 2026-12-12 — kept as a function: a number typed on the bill after payment earns its points, and the bill is built again.
      // QA 2026-12-29 — and with its number: a bill kept on this device gets one when it is sent.
      // Security review of GRW-801 (#1) — a kept bill once it is saved: the GST rows the server's own document has (`showsTax`), never the copy's.
      const billOf = (rewardsNow: VisitRewards | null | undefined, no: { tokenNo: number | null; billNo: string | null; taxInside?: TaxInside | null } = { tokenNo, billNo }) =>
        receiptRows(
        {
          businessName: session?.businessName ?? null,
          branchName,
          when,
          // Owner, 2026-12-02 — a shop's bill goes by its bill number (billGoesByNumber); a kitchen's by its token.
          tokenNo: tokenOnBill(countedShelf, no.billNo, no.tokenNo),
          stylist,
          // Each line at its own price; a whole-bill figure is the one Discount (or Added) row below them.
          singles: lines.map((l, i) => ({ name: l.name, amountMinor: baseAmounts[i]! })).filter((_, i) => !lines[i]!.pkg && !lines[i]!.product),
          // Owner, 2026-12-01 — a size goes on the bill in bold: the till named the line "Shoes (8)".
          products: lines
            .map((l, i) => ({ ...splitSized(l.name, Boolean(l.product?.variantId)), amountMinor: baseAmounts[i]! }))
            .filter((_, i) => lines[i]!.product),
          pkg: null,
          pkgs: pkgsOnBill.map((pkg) => ({
            title: pkg.title,
            services: lines.filter((l) => l.pkg?.key === pkg.key).map((l) => l.name),
            paidMinor: baseAmounts.reduce((sum, a, i) => sum + (lines[i]!.pkg?.key === pkg.key ? a : 0), 0),
            separateMinor: lines.filter((l) => l.pkg?.key === pkg.key).reduce((sum, l) => sum + l.priceMinor, 0),
          })),
          offers: offersTaken,
          totalMinor: paidMinor,
          adjustMinor: totalMinor - listMinor,
          taxMinor: taxOnTopNow ? billOffers.taxMinor : 0,
          taxInside: no.taxInside === undefined ? taxInside : no.taxInside,
          // Owner, 2026-11-15 — "Discount (10%): −₹38" on the WhatsApp receipt when the counter gave a percentage.
          discountPct: offPct,
          /*
           * Jira GRW-648, owner 2026-10-27 — the whole reward story, in one field.
           *
           * It used to hand over two loose numbers, `rewardPoints` and `earnedPoints`, and the receipt could
           * only ever say what this bill did. The customer's own question -- how many have I got now? -- had
           * no answer on the one piece of paper they keep. `rewards` carries the balance as well, and the
           * builder prints the three together under a heading of their own.
           */
          ...(rewardsNow ? { rewards: receiptRewardsFrom(rewardsNow, timezone, locale) } : {}),
          paidBy,
          googleReviewUrl,
          // Owner, 2026-12-26 — the business's Instagram and Facebook pages, and its own thank-you note in place of the standard one.
          ...thankYouFrom(branch.branches.find((b) => b.id === location), session?.branches?.find((b) => b.id === location)),
          billNo: no.billNo,
          returnLine: nv.returnLine(here?.returnLine),
        },
        {
          title: nv.receiptTitle,
          billNo: nv.receiptBillNo,
          thanks: nv.receiptThanks,
          services: nv.receiptServices,
          // The vertical's own word for what was sold: Menu to a restaurant, Products to a shop. The receipt is
          // the one piece of this the GUEST reads, so it least of all should carry another trade's noun.
          products: pickNoun(locale, productsNoun, nv.receiptProducts),
          token: nv.token,
          stylist: (name) => nv.receiptStylist(providerNoun, name),
          packageName: nv.receiptPackage,
          separately: nv.receiptSeparately,
          total: nv.receiptTotal,
          discount: nv.receiptDiscount,
          extra: nv.receiptExtra,
          tax: (amount) => `${t('offers.gst')}: ${amount}`,
          beforeGst: (amount) => t('receiptBeforeGst', { amount }),
          gstIncluded: (amount) => t('receiptGstIncluded', { amount }),
          saved: nv.receiptSaved,
          rewardsTitle: t('rewards.receiptTitle'),
          rewardRedeemed: (points, amount) => t('rewards.receiptUsed', { points, amount }),
          rewardEarned: (points) => t('rewards.receiptEarned', { points }),
          rewardBalance: (points, worth) => (worth ? t('rewards.receiptBalance', { points, worth }) : t('rewards.receiptBalanceOnly', { points })),
          rewardExpiry: (points, date) => t('rewards.receiptExpiry', { points, date }),
          paidBy: nv.receiptPaidBy,
          seeYou: nv.receiptSeeYou,
          reviewPrompt: nv.receiptReviewPrompt,
          followUs: nv.receiptFollowUs,
        },
        money,
      );
      const bill = billOf(result.rewards);
      const names = [...new Set(lines.map((l) => l.pkg?.title ?? l.name))].join(' + ');
      /* Jira GRW-648 — and what it earned them, because "that earned her 38 points" is the sentence the
         desk says out loud, and the one reason a client cares that any of this exists. */
      const summaryOf = (no: string | null, earnedPoints: number, keptHere = false) =>
        [no, keptHere ? t('offline.keptShort') : null, paidBy, names, stylist, earnedPoints > 0 ? t('rewards.earnedDone', { points: earnedPoints }) : null].filter(Boolean).join(' · ');
      const savedBefore = result.replayed && resumedKey.current === attemptKey;
      setSale({
        appointmentId: result.appointmentId,
        tokenNo,
        ...(savedBefore
          ? { title: t('savedBefore', { time: savedAtWords(result.savedAt) }) }
          : pending
          ? { title: t(qk('desk.pendingDoneTitle'), { amount: money(paidMinor) }) }
          : fromApp
            ? { title: t('from.doneTitle', { amount: money(paidMinor), app: appWord(fromApp) }) }
            : {}),
        totalMinor: paidMinor,
        mode: mainMode,
        paidBy,
        bill,
        billWith: (r: VisitRewards) => billOf(r),
        /*
         * Whose number the receipt is sent to.
         *
         * A booking's client is held as `named` — `Appointment` carries no `customerId`, and the write does
         * not need one — so asking `client` for a phone gives nothing and the done screen's WhatsApp box came
         * up empty for a client who has a number on file. The booking has it; take it from there.
         */
        // Re-review, 2026-12-29 — and from whoever is on the bill, not a customer on file alone: a number typed with no
        // name (`kind: 'named'`, a shop's or a kitchen's bill) left the WhatsApp box empty, and a cashier who typed it
        // again was told only the owner or a manager can save a number after payment.
        phone: token?.customerPhone ?? visit?.appointment.customerPhone ?? (client.kind !== 'none' ? (client.phone ?? null) : null),
        // Owner, 2026-12-02 — the desk reads the same number the shop's customer got: the bill's, where it has one.
        summary: summaryOf(offlineToken ?? (countedShelf && billNo ? nv.receiptBillNo(billNo) : tokenNo !== null ? nv.token(tokenNo) : null), result.earnedPoints, Boolean(offlineToken)),
        day: new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(visit?.appointment.startAt ?? result.startAt)),
        productOnly: !lines.some((l) => !l.product),
        ...(result.kot ? { kot: result.kot } : {}),
        ...(slipsNow ? { offlineSlips: slipsNow } : {}),
        channel,
        ...(offlineToken
          ? {
              offlineToken,
              receipt,
              // QA 2026-12-29 — sent since, by itself: the screen said "Kept on this device" for ever. Print bill is then the saved bill.
              savedAs: (r: AnsweredSale, no: string | null, inside?: TaxInside | null): Partial<Sale> => {
                const at = r.tokenNo ?? null;
                const goesBy = countedShelf && no ? nv.receiptBillNo(no) : (r.offlineToken ?? (at !== null ? nv.token(at) : null));
                return {
                  appointmentId: r.appointmentId,
                  tokenNo: at,
                  offlineToken: r.offlineToken ?? undefined,
                  bill: billOf(r.rewards, { tokenNo: at, billNo: no, taxInside: inside }),
                  billWith: (rewards: VisitRewards) => billOf(rewards, { tokenNo: at, billNo: no, taxInside: inside }),
                  // Jira GRW-802 (FR-3) — a shop's bill gets its number by itself once sent; not there yet, the screen says so, and it comes.
                  // Review #7 — unless none will come by waiting (no GST details): then it says what to do.
                  summary: [summaryOf(goesBy, r.rewards?.earnedPoints ?? 0), countedShelf && !no ? t(r.billNoMissing === 'not_configured' ? 'offline.numberNeedsDetails' : 'offline.numberNotReady') : null].filter(Boolean).join(' · '),
                  ...(slipsOf(r) ? { kot: slipsOf(r) } : {}),
                  receipt: undefined,
                  savedAs: undefined,
                };
              },
            }
          : {}),
      });
      clearSplit();
      setStep('done');
    } catch (e) {
      setUnpaidRead((n) => n + 1);
      if (e instanceof LargeAmountDeclined) setError(lostWords || refused ? null : nv.amountNotSaved);
      else {
        setLost((was) => lostAfter(was, { key: attemptKey, words: visit ? 'noAnswerVisit' : atTable ? 'noAnswerTable' : 'noAnswer' }, e, knownOffline));
        // QA Q5 — BR-2, not on the booking's day, and review F2, a service paid for ahead charged again: the server's refusal in the screen's
        // language (the day as the screen writes days), said wherever its words are said.
        const ownWords = !(e instanceof ApiError)
          ? null
          : visit && typeof (e.body as { bookedFor?: unknown } | undefined)?.bookedFor === 'string'
            ? t('notOnItsDay', { day: new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(visit.appointment.startAt)) })
            : e.code === 'paid_ahead'
              ? t('paidAheadRefused')
              : e.code === 'already_recorded' && fromApp
                ? t('offline.appKept', { app: appWord(fromApp), no: appOrderNo.trim().toUpperCase() })
                : null;
        if (ownWords && e instanceof ApiError) e.message = ownWords;
        const refusal = hasLastWord(e) ? (changedWords(e, t, salesMenu) ?? e.message) : null;
        if (refusal) setRefusals((was) => ({ ...was, [attemptKey]: refusal }));
        // Jira GRW-599 — a size sold out or retired elsewhere while this bill was open: said plainly (a size changed — look at the
        // sizes), and the shelf is read again so the sizes shown are the ones that are really there. Only when the server
        // named a SIZE (its `variantId`): any other refusal about a product keeps its own words (review of GRW-585) — and so does one
        // that says how many are `left` (review, 29 Dec 2026: 2 left was said as "sold out", and to take it off the bill).
        const sizeRefused = e instanceof ApiError && e.field === 'products' && typeof (e.body as { variantId?: unknown } | undefined)?.variantId === 'string' && !(Number((e.body as { left?: unknown }).left) > 0);
        // QA, 29 Dec 2026 — which one it is, by its name on the bill: until it is taken off, every tap is refused.
        const refusedLine = sizeRefused ? lines.find((l) => l.product?.variantId === (e.body as { variantId: string }).variantId)?.name : undefined;
        // Jira GRW-785 — a batch went off while the bill was open: checked at save, said under the line (the shelf is read again below).
        const expired = e instanceof ApiError ? expiredRefusal(e.body) : null;
        if (expired) askExpiry(expired.productId, expired.variantId);
        // QA 2026-12-29 — the points of a bill that came back from Hold are gone since: what is left is asked for.
        if (e instanceof ApiError && e.field === 'redeemPoints') askPointsAgain();
        // QA, 2026-12-29 — the number is a deleted customer's: restored from the refusal, the same payment goes on by itself.
        setRefusedPending(pending);
        setDeletedGuest(
          deletedCustomer(e, () => {
            setError(null);
            setSaving(mode);
            setHeldTap({ mode, pending });
          }),
        );
        // Jira GRW-716 — no internet, and this is not an order the till can keep (the Queue, a table, points, a service):
        // said plainly, so the counter knows to take it as a paid counter order or wait for the connection.
        // Review 2026-12-29 — only when the till knew it before it sent. A send with no answer may be saved: `lost` says so.
        setError(expired ? t(expired.held ? 'expiry.atSaveHeld' : 'expiry.atSave') : sizeRefused ? (refusedLine ? ts('refused', { name: refusedLine }) : ts('changed')) : e instanceof BillNotKept ? t(`offline.${e.words}`, { n: e.days }) : knownOffline && e instanceof TypeError ? notKept : e instanceof ApiError && !noAnswer(e) && !refusal ? e.message : null);
        if (e instanceof ApiError && e.field === 'products') void api.products(location).then(productsFor(location)).catch(() => {});
        tableRefusedAt.current = atTable && e instanceof ApiError && (e.code === 'table_changed' || e.code === 'table_unavailable') ? atTable.id : null;
      }
    } finally {
      paying.current = false;
      setSaving(null);
    }
  };

  // … and is let go when the quote takes too long: the error box says so.
  useEffect(() => {
    if (!heldTap || !quoteLate) return;
    setHeldTap(null);
    setSaving(null);
  }, [heldTap, quoteLate]);
  // The held tap goes through as soon as the quote is in — or is let go, if the bill can no longer be paid as it stands.
  useEffect(() => {
    if (!heldTap || quoting) return;
    const tap = heldTap;
    setHeldTap(null);
    if (tap.pending && unquoted) {
      setSaving(null);
      setError(t('noQuote'));
      return;
    }
    if (lines.length === 0 || freeBlock || splitTooBig) {
      setSaving(null);
      return;
    }
    void completePay(tap.mode, tap.pending);
    // completePay is this render's: it reads the figures the quote just brought.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldTap, quoting]);



  const nextCustomer = () => {
    setLines([]);
    setExpiryAsked(new Map());
    setSellAnyway(new Set());
    // Owner, 2026-11-17 — a finished bill lets go of its table: the next guest is not seated there by default.
    setAtTable(null);
    setGuests(null);
    setOverride(null);
    setClient({ kind: 'none' });
    setPayNowNoGuest(false);
    setOrderFrom('counter');
    setAppOrderNo('');
    setSale(null);
    setError(null);
    setAttemptKey(newAttemptKey());
    dropCoupon();
    clearSplit();
    void api.products(location).then(productsFor(location)).catch(() => {});
    if (productsOnly && location) void api.productCategories(location).then(setProductCategories).catch(() => {});
    tokenFilled.current = true; // a token has been paid: a second sale from this page is a plain one
    // The address names the bill being left. After a payment the refresh has already dropped `token` / `visit`, so the
    // "gone" flags are what say the address still carries one: without them the banner stays up over a fresh till.
    if (token || tokenGone || visit || visitGone) router.replace(nextCustomerHref({ from: backTo ? 'bookings' : undefined }));
    // GRW-805 round 10 — and the one-page form's hand-over and branch: the next guest is the header's branch's.
    else if (carryAsked) router.replace(carryLeftHref(window.location.search));
    setVisit(undefined);
    setToken(undefined);
    setStep('what');
  };

  /*
   * A sale needs somebody's name (owner, 2026-10-10).
   *
   * There is no anonymous sale any more: the route still accepts a bare name, so nothing here demands a number,
   * but it does demand that the salon knows who it served. A token already carries its client, so it never asks.
   *
   * Owner, 2026-12-29 — except a shop's bill of products, which needs no name (`walkInSale`, below).
   */
  /*
   * Changing branch empties the bill (owner, 2026-10-10).
   *
   * A service belongs to ONE branch (GRW-376) and so does a stylist, so a bill built at MG Road is not a bill
   * Indiranagar can take: the route would refuse the lines (`ServiceNotAtBranchError`) and the stylist
   * (`ProviderAtAnotherBranchError`), and the desk would get a 400 it did not cause. Clearing on the way is
   * honest about what a branch switch means. The client is kept — a person is not the branch's.
   *
   * Never on the first render, and never for a token: a token's branch is the token's and cannot be changed.
   */
  const branchWas = useRef(location);
  useEffect(() => {
    if (token || branchWas.current === location) return;
    // Not a bill that may be saved: that one waits on Hold, at the branch it was made at.
    parkLost.current(heldKeyOf(branchWas.current));
    branchWas.current = location;
    setLines([]);
    setOverride(null);
    setStylistId(null);
    setProductCategory(ALL_CATEGORIES);
    setError(null);
    clearSplit();
    askPointsAgain();
    dropCoupon();
    // Only a new branch empties the bill: the rest is this render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, token]);

  /*
   * Jira GRW-805 (round 6, F1) — opened from the one-page form's "Add products to this bill": its bill comes with it (`till-carry.ts`),
   * once the menu is here to name the services. It replaces the token's own fill: they are the same visit, and the form's lines are
   * what the desk last saw.
   * Round 7 — only by the link's own address, for this tenant, person and branch (S1). A service this menu does not have is left off, and
   * said; a package that lost one that way goes at each one's own price, and that is said too (C3). The carry stays until this bill is sent
   * or cleared, so a reload puts the same bill back; taken once per open (C4).
   * Round 8 — at the form's branch (`carryAt`, the link's `location=`; round 9: this page's branch, `carryBranch`), taken after the effect
   * above has emptied the bill for a change of branch (so it is declared after it), and only against that branch's own menu. If it still
   * is for another branch, that is said, and it is forgotten, as it is when nothing on it is on this menu.
   */
  const carried = useRef<'no' | 'taken' | 'on'>('no');
  const [carryNote, setCarryNote] = useState<string | null>(null);
  useEffect(() => {
    if (carried.current !== 'no' || !carryAsked || initialTab !== 'products' || !services || !location || !session || !branch.ready) return;
    // Round 9 (1) — this branch's menu, not the one on screen before it.
    if (servicesAt !== location) return;
    const got = takeCarry({ tenantId: session.tenantId, userId: session.userId, branch: location });
    carried.current = 'taken';
    if (!got) return;
    if ('elsewhere' in got) {
      const name = session.branches?.find((b) => b.id === got.elsewhere)?.name;
      setCarryNote(name ? t('carry.elsewhere', { branch: name }) : t('carry.elsewhereUnnamed'));
      return;
    }
    const carry = got.carry;
    const byId = new Map(services.map((s) => [s.id, s]));
    const missing = carry.lines.filter((c) => !byId.has(c.serviceId));
    const broken = new Set(missing.flatMap((c) => (c.pkg ? [c.pkg.n] : [])));
    const keys = new Map<number, string>();
    const taken: Line[] = carry.lines.flatMap((c) => {
      const s = byId.get(c.serviceId);
      if (!s) return [];
      if (c.pkg && !broken.has(c.pkg.n)) {
        if (!keys.has(c.pkg.n)) keys.set(c.pkg.n, `${c.pkg.id}#${++packageSeq.current}`);
        return [{ ...toLine(s), pkg: { id: c.pkg.id, key: keys.get(c.pkg.n)!, title: c.pkg.title, priceMinor: c.pkg.priceMinor } }];
      }
      if (c.pkg) return [toLine(s)];
      return [{ ...toLine(s), ...(c.paidMinor !== undefined ? { paidMinor: c.paidMinor } : {}) }];
    });
    if (missing.length > 0) {
      const names = [...new Set(missing.map((c) => c.name || c.serviceId))];
      const titles = [...new Set(carry.lines.flatMap((c) => (c.pkg && broken.has(c.pkg.n) ? [c.pkg.title] : [])))];
      setCarryNote([t('carry.leftOff', { names: names.join(', ') }), ...titles.map((title) => t('carry.ownPrices', { title }))].join(' '));
    }
    // Round 8 (2) — nothing on it is on this menu: said above, and not taken again on the next open.
    if (carry.lines.length > 0 && taken.length === 0) dropCarry();
    if (taken.length > 0) {
      tokenFilled.current = true;
      setLines(taken);
      setOverride(null);
    }
    stylistHeld.current = false;
    pickStylist(carry.stylist);
    if (carry.client) setClient(carry.client.kind === 'existing' ? carry.client : { kind: 'named', name: carry.client.name, phone: carry.client.phone });
    // Once, when the menu and the branch are here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, servicesAt, location, session, branch.ready]);
  // Round 7 (C4) — on the bill, then sent (it may be saved) or cleared (Clear, Hold, the last line out, another branch): not carried again.
  useEffect(() => {
    if (carried.current !== 'taken' && carried.current !== 'on') return;
    if (carried.current === 'taken') {
      if (lines.length > 0 && saving === null) carried.current = 'on';
      return;
    }
    if (saving !== null || lines.length === 0) {
      // Back to 'taken', not 'no': not taken again in this open, though the address still says `carry=1`.
      carried.current = 'taken';
      dropCarry();
      setCarryNote(null);
    }
  }, [saving, lines.length]);
  /*
   * Jira GRW-800 (FR-7) — the bill on this till now, kept on every change: the next load of a till in this tab shows it as it was, under
   * its key, so that one sent before the load is one sale. Not one that waits on Hold already (`parkLost`). Leaving the till, paying,
   * clearing and holding drop it. After the effect above: the branch remembered arrives a moment late, and empties the bill.
   */
  const drafts = productsOnly && !addingTo && session?.phone ? draftKeyOf(heldKey) : null;
  const draftRead = useRef<string | null>(null);
  useEffect(() => {
    if (!drafts || !branch.ready || draftRead.current === drafts) return;
    // Only for the branch the page opened on: another one chosen starts empty.
    const first = draftRead.current === null;
    draftRead.current = drafts;
    const [draft] = first ? loadHeldBills<DraftBill>(drafts) : [];
    if (draft && !loadHeldBills<HeldBill>(heldKey).some((h) => h.key === draft.key)) resumeHeldBill(draft.id, draft);
    // Once for each branch, with what this render reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, branch.ready]);
  const onBillNow = productsOnly && !addingTo && lines.length > 0 && sale === null && step !== 'done';
  // Items being added to an order too: they are no draft, and a page loaded anew would lose them.
  const tillBusy = productsOnly && (sale !== null || (lines.length > 0 && step !== 'done'));
  useEffect(() => {
    if (tillBusy) return markBillOnTill();
  }, [tillBusy]);
  const draftReadAt = draftRead.current;
  useEffect(() => {
    // Not before it was looked for: the empty bill of a page just opened would take its place.
    if (!drafts || draftReadAt !== drafts) return;
    saveHeldBills(drafts, onBillNow ? [{ ...heldNow(), discountPct, firstWay, mode: selectedMode, sellAnyway: [...sellAnyway] } satisfies DraftBill] : []);
    // What a bill is made of; the rest is this render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, draftReadAt, onBillNow, lines, client, override, discountPct, orderFrom, appOrderNo, orderTab, atTable, guests, couponCode, firstWay, selectedMode, sellAnyway, attemptKey, lost, refusals]);
  useEffect(() => {
    if (!drafts) return;
    return () => saveHeldBills(drafts, []);
  }, [drafts]);

  // Jira GRW-801 (FR-2) — every till is one, the desk too: its copy of the products and the money rules is made when it opens, and renewed
  // while it is open (`KeepTillCopy`). Not before the branch is known: the first branch of several stands here until then.
  useEffect(() => {
    if (!location || !branch.ready) return;
    return tillOpen(location);
  }, [location, branch.ready]);

  const guestOptional = productsOnly && !counted;
  /*
   * Owner, 2026-12-29 — at a shop, a bill that has only products needs no customer name.
   *
   * "Complete sale" works at once with nobody added, and no "Add a name" is said; the sale is the branch's walk-in
   * sale, kept with no client the way a kitchen's is. The customer field stays where it is, so a cashier can still add
   * a customer in one tap. This replaces the shop part of the owner's 2026-11-22 rule (Jira GRW-747), under which a
   * shop asked for a name on every sale. Not changed: a salon's bill and any bill with a service on it need a name.
   *
   * A shop's till has no "Keep payment pending" (`onOpenQueue` is a kitchen's alone, `hasOrderQueue`), so no shop
   * bill is kept unpaid from here. The API still asks whose an unpaid shop bill is; that rule is the API's only.
   *
   * Not `guestOptional`: that is the kitchen's, and it also holds the ways to pay back for a guest and keeps a name
   * with no number on the bill. A shop does neither.
   */
  const shopTill = productsOnly && shopNoName;
  const serviceOnBill = lines.some((l) => !l.product);
  const walkInSale = shopSaleNeedsNoName({ shopTill, serviceOnBill });
  // Owner, 2026-12-29 — a number with no name is a customer on a shop's bill of products, as it is at a kitchen: the
  // customer sheet saves it, and the sale finds or makes the customer by the number.
  const numberAlone = numberAloneIsACustomer({ kitchenTill: guestOptional, shopTill, serviceOnBill });
  const canGoOn = hasService && (token !== undefined || client.kind !== 'none' || fromApp !== null);
  /*
   * Both complaints at once (owner, 2026-10-10).
   *
   * Next used to stop at the first thing missing: with neither a client nor a service it said only "Tap a
   * service first", and the owner learnt about the client on the NEXT tap. Two round trips to be told two
   * things the screen already knew. Each is now marked where it is missing, so one look answers both.
   */
  const onNext = () => {
    if (addingTo) {
      void addToOrder();
      return;
    }
    const service = !hasService;
    const client_ = !token && client.kind === 'none' && !fromApp && !guestOptional && !walkInSale;
    if (service || client_) {
      setMissing({ client: client_, service });
      // The sheet opens over the screen, so it may only open when the client is the ONE thing missing —
      // otherwise it would cover the mark that says a service is missing too.
      if (client_ && !service) setWhoOpen('add');
      return;
    }
    setMissing(null);
    // An app's order has nothing to collect: no "how did they pay" step.
    if (fromApp) {
      void pay('other');
      return;
    }
    setStep('how');
  };

  /**
   * Jira GRW-572 — the wide till has no Next: a payment tile does Next's check first, and marks what is missing.
   * `allowWithoutGuest` is true only for "Keep payment pending", which only a kitchen's till has: its order may wait
   * with nobody on it. A shop's bill of products is paid with nobody on it (`walkInSale`, owner, 2026-12-29).
   */
  const readyToPay = (allowWithoutGuest = false) => {
    const service = !hasService;
    const client_ =
      !token && client.kind === 'none' && !fromApp && !(guestOptional && (allowWithoutGuest || payNowNoGuest)) && !walkInSale;
    if (service || client_) {
      setMissing({ client: client_, service });
      if (client_ && !service) setWhoOpen('add');
      return false;
    }
    setMissing(null);
    return true;
  };

  // Marked only while still true, so answering one clears its own mark without clearing the other's.
  const badClient = Boolean(missing?.client) && !token && client.kind === 'none' && !fromApp;
  const badService = Boolean(missing?.service) && !hasService;

  // Progressive step guidance on the wide POS order card:
  // 1) Dishes added → highlight Guest input (`guideClient`)
  // 2) Guest picked → highlight Payment mode tiles (`guideMode`)
  // 3) Payment mode picked (or delivery app order) → light up Complete sale (`guideReady`)
  const hasWho = Boolean(token) || client.kind !== 'none';
  const hidePayUntilGuest = guestOptional && !hasWho && !fromApp && !payNowNoGuest;
  /** Where the tiles are held back for a guest, the desk may still choose to be paid now (owner, 2026-11-22). */
  const payNowButton =
    hidePayUntilGuest && lines.length > 0 && !atTable ? (
      <button type="button" className="btn btn-ghost pos-charge-paynow" onClick={() => setPayNowNoGuest(true)} disabled={saving !== null || freeBlock !== null}>
        {t('desk.payNowNoGuest')}
      </button>
    ) : null;
  // Owner, 2026-12-29 — a shop's bill of products needs nobody, so its next step is the way to pay, not the customer field.
  const whoDone = hasWho || payNowNoGuest || walkInSale;
  // Owner, 2026-11-05 (Jira GRW-679, UX-01) — a counter where the guest is optional gets the same step-1 mark as every
  // other shop: the tiles are held back until a guest is chosen, so the Guest field IS the next step there too. It used
  // to be left out (`!guestOptional`), which is why the wide till showed no tiles and nothing pointing at why.
  const guideClient = Boolean(productsOnly && wide && lines.length > 0 && !whoDone && !fromApp && !badClient);
  const guideMode = Boolean(productsOnly && wide && lines.length > 0 && whoDone && !fromApp && !selectedMode && !splitting && !firstWay);
  const guideReady = Boolean(productsOnly && wide && lines.length > 0 && (fromApp !== null || (whoDone && (selectedMode !== null || firstWay !== null))));

  const [addingBusy, setAddingBusy] = useState(false);
  const addToOrder = async () => {
    if (!addingTo || addingBusy) return;
    if (lines.length === 0) {
      setMissing({ client: false, service: true });
      return;
    }
    setMissing(null);
    setError(null);
    setAddingBusy(true);
    try {
      const amounts = spread(baseAmounts.map((priceMinor) => ({ priceMinor })), totalMinor);
      await addingTo.onAdd(withSellAnyway(groupProductLines(lines, amounts, baseAmounts), canSellExpired ? sellAnyway : new Set<string>()));
      nextCustomer();
    } catch (e) {
      // Jira GRW-785 — more for an open order is checked the same way: said under the line, the shelf read again.
      const expired = e instanceof ApiError ? expiredRefusal(e.body) : null;
      if (expired) {
        askExpiry(expired.productId, expired.variantId);
        void api.products(location).then(productsFor(location)).catch(() => {});
      }
      setError(expired ? t(expired.held ? 'expiry.atSaveHeld' : 'expiry.atSave') : e instanceof Error && e.message ? e.message : t('desk.addToOrderFailed'));
    } finally {
      setAddingBusy(false);
    }
  };
  const addingBanner = addingTo ? (
    <div className="pos-charge-adding" role="status">
      <span className="pos-charge-adding-text">{t('desk.addingToOrder', { token: addingTo.tokenLabel })}</span>
      <button type="button" className="pos-charge-adding-stop" onClick={addingTo.onStop} disabled={addingBusy}>
        {t('desk.stopAdding')}
      </button>
    </div>
  ) : null;
  const addButton = addingTo ? (
    <button
      type="button"
      className="btn pos-charge-cta"
      disabled={addingBusy}
      aria-busy={addingBusy}
      onClick={() => void addToOrder()}
    >
      {addingBusy ? t('desk.addingBusy') : t('desk.addToOrder', { token: addingTo.tokenLabel, amount: money(totalMinor) })}
    </button>
  ) : null;

  const completePosSale = () => {
    if (addingTo) {
      void addToOrder();
      return;
    }
    if (saving !== null || lines.length === 0) return;
    const ok = readyToPay(false);
    if (fromApp) {
      if (ok) void pay('other');
      return;
    }
    if (!selectedMode || firstWay?.mode === selectedMode) {
      setBadMode(true);
      return;
    }
    setBadMode(false);
    if (!ok) return;
    if (selectedMode === 'upi' && paymentQr && !firstWay) setStep('qr');
    else void pay(selectedMode);
  };

  const sendPosPending = () => {
    if (addingTo || saving !== null || lines.length === 0 || fromApp) return;
    setBadMode(false);
    if (!readyToPay(true)) return;
    void pay('cash', true);
  };

  useEffect(() => {
    if (inactive || !productsOnly || !wide || step !== 'what') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F4') {
        e.preventDefault();
        setWhoOpen('find');
      } else if (e.key === 'F8') {
        e.preventDefault();
        completePosSale();
      } else if (e.key === 'F9') {
        e.preventDefault();
        // Nothing to hold while adding to a waiting order: Stop is how to leave it.
        if (addingTo) return;
        if (lines.length > 0) holdBill();
        else if (heldBills.length > 0) openHeld();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const leave = (asked?: unknown): void => {
    /*
     * QA 2026-10-28 — somewhere to go beats starting again.
     *
     * `productsOnly` was tested first, so on a shop's or a restaurant's till — which is products-only by
     * definition — Back always meant `nextCustomer()`: clear the lines and stay. On an empty till that
     * clears nothing and goes nowhere, so the owner tapped Back on "Take an order" and the screen sat
     * there. `backTo` is '/orders' on exactly that screen and was never reached.
     *
     * The order is the fix: if this till was opened FROM somewhere, Back returns there. `nextCustomer()`
     * is for the till that is nobody's second screen — `/products/sell` reached from the nav, where there
     * is no "there" to go back to and starting the next customer is the useful thing.
     *
     * QA 2026-12-29 — and it never empties a bill. From the ways of paying (a phone's own step) it goes back to the bill; from
     * the bill it leaves, with the bill on Hold, where the till shows it on return. Only a finished sale is cleared.
     */
    if (saving && productsOnly && lines.length > 0) return;
    if (step === 'how' || step === 'qr') {
      setStep('what');
      return;
    }
    // Jira GRW-800 (FR-6) — with no internet the other page cannot come: asked first, and then the rest of this.
    if (step === 'what' && asked !== true) return leaveTill(() => leave(true));
    // Blind QA (F2) — Hold full: the bill stays, and so does the till, with the words why. Code review — only then: while a send is on its
    // way Back leaves as before, and the bill is held as the page goes (`parkLost`).
    if (productsOnly && !addingTo && step === 'what' && lines.length > 0 && holdBill() === 'full') return;
    if (backTo) {
      router.push(backTo);
      return;
    }
    /*
     * Owner, 2026-11-03 — and only while there is a bill to clear.
     *
     * On a till reached from the nav or from Home there IS no `backTo`, so Back meant `nextCustomer()` whatever
     * the screen held. With nothing on the bill that clears nothing and goes nowhere: the arrow at the top of
     * the screen looked broken, which is what it was reported as. An arrow has to arrive somewhere.
     */
    if (productsOnly && lines.length > 0 && (addingTo || step === 'done')) {
      nextCustomer();
      return;
    }
    router.push('/');
  };
  // Assigned on every render: `leave` closes over state that moves (backTo, the lines), so a stale one would
  // clear a bill that is no longer on the screen. Cleared when the flow unmounts, for the same reason: the
  // owner of the ref outlives this component, and a Back arrow left pointing at a gone screen's `leave` is the
  // stale closure this effect exists to prevent.
  useEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = leave;
    return () => {
      leaveRef.current = null;
    };
  });
  /* Owner, 2026-11-26 (option A) — "Back to Home" from the phone till's ⋮ asks how many lines leaving would drop. */
  useEffect(() => {
    if (!homeRef) return;
    homeRef.current = () => (willHold ? 0 : lines.length);
    return () => {
      homeRef.current = null;
    };
  });
  /*
   * QA 2026-12-29 — the paid screen of a bill kept on this device follows it: sent, it is the saved bill, under its number;
   * refused, it is not paid (below); taken off this device there, the till starts a new one.
   */
  const keptId = sale?.savedAs ? sale.appointmentId : null;
  const keptItem = useOfflineOrders().find((i) => i.id === keptId);
  const keptRefused = keptItem?.state === 'refused';
  const answered = useAnsweredAs(keptId);
  const wasRefused = useRef(false);
  useEffect(() => {
    if (wasRefused.current && !keptItem && !answered) nextCustomer();
    wasRefused.current = keptRefused;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keptRefused, keptItem, answered]);
  const savedAs = sale?.savedAs;
  useEffect(() => {
    if (!answered || !savedAs) return;
    let gone = false;
    // Security review of GRW-801 (#1) — with the bill's number, the GST its own document says: Print bill is then the server's bill.
    // Review #2 — no answer in time: the till's own GST rows stay (`undefined`), and the server's take their place when it does answer.
    void billFactsWithin(answered.appointmentId, { issue: countedShelf }).then(({ number: no, taxInside: inside, known }) => {
      if (gone) return;
      setSale((was) => (was?.savedAs === savedAs ? { ...was, ...savedAs(answered, no, known ? inside : undefined) } : was));
      onSaleCompleted?.(answered.appointmentId);
      refreshWhenFree(router);
      if (known) return;
      void billFactsOf(answered.appointmentId, { issue: false }).then((later) => {
        if (gone || !later.known) return;
        setSale((was) => (was?.appointmentId === answered.appointmentId ? { ...was, ...savedAs(answered, later.number ?? no, later.taxInside) } : was));
      });
    });
    return () => {
      gone = true;
    };
    // Once per answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered, savedAs]);
  const payToken = token ? `&token=${encodeURIComponent(token.id)}${token.locationId ? `&location=${encodeURIComponent(token.locationId)}` : ''}` : '';
  // Round 4 (Q1) — opened for products from the one-page form (`?tab=products`): between 861 and 1100px only that address draws this screen.
  const simpleForm = `/appointments/new?purpose=payment${initialTab === 'products' ? '&tab=products' : ''}${payToken}`;
  const fullForm = `/appointments/new?purpose=payment&full=1${payToken}`;

  /* ---------- ③ Done ---------- */
  // The same screen the one-page form ends on (owner, 2026-10-10): `PaymentDone`, sound, Next customer and all.
  /** Owner, 2026-11-16 — Print KOT the moment the order is placed: under the "sent to queue" banner, phone and wide alike. */
  /** Jira GRW-716 — offline, or orders waiting to send: one amber line over the till; nothing when all is well. */
  const offlineBar = productsOnly ? <OfflineTillBar branch={location} branches={tillBranches} {...(hasOrderQueue(areas) ? { onReprint: (saleId: string) => void printer.reprintKots(saleId) } : {})} /> : null;
  /** Why the bill was not taken, and — QA 2026-12-29 — beside a refusal that stands for this bill, the way on: a new bill, or today's bookings. */
  const errorBox = (tray = false) =>
    error ? (
      // GRW-796, QA (F4) — on the wide till the words were half behind the payment block: a new refusal is scrolled into view whole.
      <div role="alert" key={error} ref={tray ? undefined : inWholeView} className={tray ? 'pf-error pf-error-tray' : 'pf-error'}>
        {error}
        <RestoreCustomer refused={deletedGuest} shown={reason} finishes={!refusedPending} />
        {visit ? (
          refused || lostWords ? (
            <Link href="/appointments" className="btn pf-error-go">
              {t('openBookings')}
            </Link>
          ) : null
        ) : refused ? (
          <button type="button" className="btn pf-error-go" onClick={nextCustomer} disabled={saving !== null}>
            {t('clearAndNew')}
          </button>
        ) : null}
        {quoteLate ? (
          <button type="button" className="btn pf-error-go" onClick={askQuoteAgain} disabled={saving !== null}>
            {t('askAgain')}
          </button>
        ) : null}
      </div>
    ) : null;
  /** Not said of a payment that got no answer: that is most likely why the booking is not open, and `lostWords` says what to do. */
  const bookingGone = visitGone && !lostWords;
  const waitingGone = tokenGone && !lostWords;
  /** The bills on Hold: in the wide till's panel, and on a phone, where a lost bill also waits (QA 2026-12-29). */
  const heldStrip =
    !addingTo && !visit && !token && heldBills.length === 0 && heldTaken ? (
      <div className="pos-held-strip" role="status">
        <span className="pos-held-label pos-held-taken">{t('desk.heldTaken')}</span>
      </div>
    ) : !addingTo && !visit && !token && heldBills.length > 0 ? (
      <div className="pos-held-strip" role="status">
        <span className="pos-held-label">
          {t('desk.heldBills', { count: heldBills.length })}
          {heldAs(heldBills[0]) ? <span className="pos-held-lost">{t(heldAs(heldBills[0]) === 'noAnswerTable' ? 'desk.heldSent' : 'desk.heldSaved')}</span> : null}
          {heldTaken ? <span className="pos-held-lost pos-held-taken">{t('desk.heldTaken')}</span> : null}
        </span>
        <div className="pos-held-actions">
          <button type="button" className="pos-bill-action pos-bill-resume" onClick={openHeld} disabled={saving !== null}>
            {t(heldBills.length > 1 ? 'desk.pickHeld' : 'desk.resumeBill')} {productsOnly ? <kbd>F9</kbd> : null}
          </button>
          {heldBills.length > 1 ? null : (
            <button type="button" className="pos-bill-action pos-bill-discard" onClick={() => discardHeldBill(heldBills[0]!.id)}>
              {t('desk.discardHeld')}
            </button>
          )}
        </div>
      </div>
    ) : null;
  /** Jira GRW-804 (FR-5) — the sheet's pieces go on as one row of their own, each at the typed price; the code goes with it. */
  const addQuick = (item: QuickItemTyped) => {
    const room = Math.max(0, MAX_LINES - lines.length);
    if (room < item.pieces) {
      felt(BUZZ.tooMany);
      setScanNote(t('desk.scanFull'));
      return;
    }
    const id = `${QUICK_PREFIX}${crypto.randomUUID()}`;
    const line: Line = { serviceId: '', name: item.name, priceMinor: item.priceMinor, product: { id, quick: { name: item.name, gstRateBp: item.gstRateBp, barcode: item.barcode } } };
    felt(BUZZ.added);
    setLines((prev) => [...prev, ...Array.from({ length: item.pieces }, () => joinRow(prev, line))]);
    setOverride(null);
    setQuickFor(null);
    setQuickAsk(null);
  };
  /** The shop's most used GST rate: what a quick item starts at. 18% when none is set. */
  const usualRateBp = useMemo(() => {
    const n = new Map<number, number>();
    for (const p of products) if (typeof p.gstRateBp === 'number') n.set(p.gstRateBp, (n.get(p.gstRateBp) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1800;
  }, [products]);
  const quickStrip =
    quickAsk && offlineNow ? (
      <div className="pf-quick-ask" role="status">
        <span className="pf-quick-ask-words">{t('quickItem.ask', { code: quickAsk.code })}</span>
        <span className="pf-quick-ask-actions">
          <button type="button" className="btn btn-primary" onClick={() => setQuickFor(quickAsk.code)} disabled={full}>
            {t('quickItem.offer')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setQuickAsk(null)}>
            {t('quickItem.notNow')}
          </button>
        </span>
      </div>
    ) : null;
  const shopDialogs = (
    <>
      {handAsk ? (
        <ConfirmDialog
          title={t('byHand.title')}
          body={t('byHand.body')}
          detail={t('byHand.detail', { time: asOfWords })}
          confirmLabel={t('byHand.yes')}
          cancelLabel={t('byHand.no')}
          onConfirm={() => {
            const { product, size } = handAsk;
            setByHand((was) => new Set([...was, expiryKey(product.id, size?.id)]));
            setHandAsk(null);
            addProduct(product, size, undefined, false, true);
          }}
          onCancel={() => setHandAsk(null)}
        />
      ) : null}
      {swapAsk ? (
        <ConfirmDialog
          title={t('desk.heldSwapTitle')}
          body={t('desk.heldSwapBody')}
          confirmLabel={t('desk.heldSwapYes')}
          cancelLabel={t('desk.heldSwapNo')}
          onConfirm={() => {
            const id = swapAsk;
            setSwapAsk(null);
            takeHeldBill(id);
          }}
          onCancel={() => setSwapAsk(null)}
        />
      ) : null}
      {heldListOpen && heldBills.length > 0 && !discarding ? (
        <HeldBillsSheet
          rows={heldBills.map((h) => {
            const name = h.client.kind === 'existing' ? (h.client.name ?? (h.client.phone ? displayPhone(h.client.phone) : null)) : h.client.kind === 'named' ? h.client.name || null : null;
            const first = heldFirst(h.lines);
            const row = first.qty > 1 ? t('desk.heldOneLine', { name: first.name, qty: first.qty }) : first.name;
            const warn = heldAs(h);
            return {
              id: h.id,
              who: name ?? (first.more > 0 ? t('desk.heldFirstItem', { name: row, more: first.more }) : row),
              total: money(h.override ?? h.lines.reduce((sum, l) => sum + lineMinor(l), 0)),
              heldAt: savedAtWords(new Date(h.heldAt).toISOString()),
              ...(warn ? { warn: t(warn === 'noAnswerTable' ? 'desk.heldSent' : 'desk.heldSaved') } : {}),
            };
          })}
          onResume={askResume}
          onDiscard={(id) => discardHeldBill(id)}
          onClose={() => setHeldListOpen(false)}
        />
      ) : null}
      {quickFor !== null ? (
        <QuickItemSheet barcode={quickFor} rateBp={usualRateBp} maxPieces={Math.min(999, Math.max(1, MAX_LINES - lines.length))} onDone={addQuick} onClose={() => setQuickFor(null)} />
      ) : null}
    </>
  );
  const discardDialog = discarding ? (
    <ConfirmDialog
      title={t('desk.heldDiscardTitle')}
      body={t(heldAs(heldBills.find((h) => h.id === discarding)) === 'noAnswerTable' ? 'desk.heldDiscardTable' : 'desk.heldDiscardBody', { menu: salesMenu })}
      confirmLabel={t('desk.discardHeld')}
      cancelLabel={t('desk.heldKeep')}
      tone="danger"
      onConfirm={() => discardHeldBill(discarding, true)}
      onCancel={() => setDiscarding(null)}
    />
  ) : null;
  // On the way out by default: Enter, or a tap beside it, takes no money twice.
  // Jira GRW-806 (AC-6) — by default, the booking: one visit is never billed twice.
  // QA-B1 — the booking is the main answer, with the focus; "No" is pressed twice. QA-A — Yes takes this bill's lines with it, as extras.
  const sameVisitDialog = sameVisit ? (
    <SameVisitDialog
      title={tb('sameTitle')}
      body={tb('sameBody', { name: sameVisit.visit.guest ?? '', time: clockWords(sameVisit.visit.startAt, locale, timezone), services: sameVisit.visit.services.map((x) => x.name).join(', ') })}
      onNo={() => {
        notSameVisit.current = attemptKey;
        const { mode } = sameVisit;
        setSameVisit(null);
        setSaving(mode);
        void completePay(mode, false);
      }}
      onYes={() => {
        const { visit: booked, day } = sameVisit;
        setSameVisit(null);
        if (!keepForBooking(booked.id, lines, { tenantId: session?.tenantId, userId: session?.userId })) {
          setSameStuck(true);
          return;
        }
        router.push(`/appointments/new?purpose=payment&visit=${encodeURIComponent(booked.id)}&on=${day}${lines.length > 0 ? `&${SAME_VISIT_PARAM}=1` : ''}`);
      }}
      onClose={() => setSameVisit(null)}
    />
  ) : null;
  const twinDialog = sameVisitDialog ?? (twin ? (
    <ConfirmDialog
      title={t('sameSale.title')}
      body={t(`sameSale.${twinWords(twin.bill).body}`, { token: twin.bill.token, amount: formatMoney(String(twin.bill.totalMinor), 'INR', locale), time: savedAtWords(twin.bill.takenAt) })}
      confirmLabel={t('sameSale.no')}
      cancelLabel={t(`sameSale.${twinWords(twin.bill).yes}`)}
      tone="danger"
      onConfirm={() => {
        newSale.current = attemptKey;
        setTwin(null);
        setSaving(twin.mode);
        void completePay(twin.mode, false);
      }}
      onCancel={() => {
        notAgain(twin.bill);
        if (twin.bill.state === 'refused') setOpened(twin.bill.id);
      }}
    />
  ) : opened ? (
    <RefusedBillDialog id={opened} branches={tillBranches} onRetry={(token) => setError(t('sameSale.kept', { token }))} onClose={() => setOpened(null)} />
  ) : null);
  const queuedPrint =
    queuedBanner?.saleId && queuedBanner.kot ? (
      <TillPrintActions
        printer={printer}
        saleId={queuedBanner.saleId}
        kot={queuedBanner.kot}
        order={{ tokenNo: queuedBanner.tokenNo, channel: queuedBanner.channel ?? 'counter' }}
      />
    ) : null;

  if (step === 'done' && sale) {
    // QA 2026-12-29 — kept on this device, then refused: a green "received" stood here over a bill nobody has. What the till's own
    // bar says of it is said here, with its way out.
    if (keptRefused) {
      return (
        <div className="pf pf-done-page is-till">
          <div className="pf-done">
            <h1 className="pf-done-title" role="alert">
              {t('offline.notSaved', { amount: money(sale.totalMinor) })}
            </h1>
          </div>
          {offlineBar}
          <div className="pf-done-actions">
            <button type="button" className="btn btn-ghost pf-go-alt" onClick={nextCustomer}>
              {t('nextCustomer', { client: nounInSentence(clientNoun) })}
            </button>
          </div>
        </div>
      );
    }
    return (
      <PaymentDone
        appointmentId={sale.appointmentId}
        // Jira GRW-805 — a visit kept on this device is not in the diary yet: it can be put right once it is sent.
        fixHref={sale.productOnly || sale.savedAs ? null : fixVisitHref(sale.appointmentId, sale.day)}
        totalMinor={sale.totalMinor}
        mode={sale.mode}
        modeLabel={sale.paidBy}
        title={sale.title}
        summary={sale.summary}
        bill={sale.bill}
        billWith={sale.billWith}
        phone={sale.phone}
        guestOnFile={(token ?? visit?.appointment)?.guestOnFile === true}
        onNextCustomer={nextCustomer}
        onDone={leave}
        sound={sound}
        onToggleSound={toggleSound}
        printSlot={
          sale.productOnly ? (
            <TillPrintActions
              printer={printer}
              saleId={sale.appointmentId}
              kot={sale.kot}
              {...(sale.offlineSlips ? { offlineSlips: sale.offlineSlips } : {})}
              order={{ tokenNo: sale.tokenNo, offlineToken: sale.offlineToken, channel: sale.channel }}
              bill={sale.channel === 'counter'}
              receipt={sale.receipt}
            />
          ) : null
        }
      />
    );
  }

  /*
   * Jira GRW-648 — the points, where the money is decided.
   *
   * One switch and one figure, drawn only when this client has enough for this bill: no client, no scheme, or
   * too few points and there is nothing here at all, which is what the till looked like before. It sits with
   * the ways of paying rather than with the bill, because that is what it is — part of how this bill is being
   * settled, not a line of what was bought (the lines keep their own prices; the API takes the discount off
   * them, and the receipt says so).
   *
   * Tapping it spends the most this bill allows. There is no box to type a number into: the cap, the floor
   * and the balance already decide the answer, and a till is not the place to do arithmetic at somebody.
   */
  /*
   * Jira GRW-648 — one row, both tills (`RedeemRow`), so they cannot grow different words for the same
   * balance or a toggle on one screen and not the other.
   */
  const redeemRow = <RedeemRow rewards={rewards} usePoints={usePoints} onToggle={toggleRedeem} disabled={saving !== null} checking={pointsChecking} />;

  /*
   * Owner, 2026-11-15 — Discount on the whole bill, as a % or an amount, on every business's till. It sets the same
   * total "Change the total" does (that is what the API is sent); the % is named on the bill and the receipt while
   * the total is still exactly what that % gave.
   */
  const offPct = shownPercent(discountPct, listMinor, totalMinor, listMinor - (offersHere ? billOffers.bogoMinor : 0));
  const billOffMinor = listMinor - totalMinor;
  /*
   * Owner, 2026-11-15 — "give discount option at the final payment screen only": where money is being taken. Not
   * while the payment ways are held back for a guest (only "Keep payment pending" can happen then — the discount is
   * given at the Queue's payment instead), and not for a delivery app's order, whose money the app collects.
   */
  const discountRow =
    lines.length > 0 && !addingTo && !hidePayUntilGuest && !fromApp ? (
      <button type="button" className={`pf-discount-open${billOffMinor > 0 ? ' is-on' : ''}`} onClick={() => setDiscountOpen(true)} disabled={saving !== null}>
        <span className="pf-discount-badge" aria-hidden="true">
          %
        </span>
        <span className="pf-discount-open-words">
          {billOffMinor > 0 ? (offPct !== null ? t('discount.onPct', { pct: offPct }) : t('discount.on')) : t('discount.add')}
        </span>
        {billOffMinor > 0 ? (
          <>
            <strong className="pf-discount-open-amount">−{money(billOffMinor)}</strong>
            <span className="pf-discount-open-change">{t('discount.change')}</span>
          </>
        ) : null}
      </button>
    ) : null;
  /*
   * Jira GRW-725 — beside the discount: on a ₹0 bill, the plain sentence for anyone but the owner, and the owner's
   * required Reason. Drawn wherever the bill is ₹0, not only where the Discount button is, because a typed total gets
   * there too.
   */
  /*
   * Jira GRW-735 — the buy-get offers this bill takes, the Coupon code and the GST added on top. Jira GRW-801 (UI/UX): drawn in the order the
   * money is worked out (BR-1), on every till: the items, the offer, the discount or coupon, the points, the GST, and last the total taken.
   */
  const offerLinesRow = offersHere ? <OfferLines bogo={billOffers.bogo} /> : null;
  const gstRow =
    offersHere && billOffers.taxOnTop && billOffers.taxMinor > 0 ? (
      <p className="pf-tax-line">
        <span>{t('offers.gst')}</span>
        <strong>{money(billOffers.taxMinor)}</strong>
      </p>
    ) : null;
  const couponRow =
    offersHere && !(fromApp || hidePayUntilGuest) ? (
        <CouponRow
          code={couponCode}
          coupon={couponLost ? { code: couponCode, name: couponLost, offMinor: 0 } : billOffers.coupon}
          refusal={couponOn ? billOffers.couponRefusal : null}
          kept={couponLost ? 'discount' : (couponWon ?? billOffers.kept)}
          // Jira GRW-801 (FR-7) — no answer in time: the till's own figure for the code is said, "needs the internet" among them.
          checking={couponOn && billOffers.checking && !(billOffers.late && billOffers.worked)}
          disabled={saving !== null}
          onApply={(code) => {
            setCouponLost(null);
            setCouponWon(null);
            setCouponCode(code);
          }}
          onRemove={() => {
            setCouponCode(null);
            setCouponLost(null);
            setCouponWon(null);
          }}
        />
    ) : null;
  const freeBillRow = freeBill ? <FreeBillReason block={freeBlock} reason={freeReason} onReason={setFreeReason} disabled={saving !== null} /> : null;
  const discountSheet = discountOpen ? (
    <DiscountSheet
      ownerOnlyFree={!isOwner}
      listMinor={listMinor}
      // Jira GRW-801 (BR-1) — the offers come first: a % of the bill is of what they leave.
      offersMinor={offersHere ? billOffers.bogoMinor : 0}
      current={billOffMinor > 0 ? { pct: offPct, offMinor: billOffMinor } : null}
      askFor={billOffers.taxOnTop ? (offMinor) => offersAskAt(listMinor - offMinor) : undefined}
      onApply={(offMinor, pct) => {
        setOverride(offMinor > 0 ? listMinor - offMinor : null);
        setDiscountPct(pct);
        setCouponWon(null);
        setDiscountOpen(false);
      }}
      onRemove={() => {
        setOverride(null);
        setDiscountPct(null);
        setCouponWon(null);
        setDiscountOpen(false);
      }}
      onClose={() => setDiscountOpen(false)}
    />
  ) : null;

  /** The amount to collect, and — when points are coming off — the bill it was before they did. */
  const dueLine = (
    <p className="pf-how-total">
      <span className="pf-how-total-label">{discountMinor > 0 ? t('toPay') : t('total')}</span>
      <strong>{money(dueMinor)}</strong>
      {discountMinor > 0 ? (
        <span className="pf-how-total-off">{t('rewards.wasOff', { bill: money(totalMinor), amount: money(discountMinor) })}</span>
      ) : null}
    </p>
  );

  /** The wide till's Total, which can be typed over (owner, 2026-10-14: the pencil and the word say so). `shown`: the figure on it. */
  const wideTotal = (shown: number) => (
    <button type="button" className="pf-wide-total" aria-label={t('changeTotal')} onClick={() => setKeypad(rupeesText(shown))} disabled={lines.length === 0}>
      <span className="pf-wide-total-words">
        {t('total')}
        <span className="pf-wide-total-edit">
          <IconEdit />
          {t('changeTotal')}
        </span>
      </span>
      <strong className="pf-total-figure">{money(shown)}</strong>
    </button>
  );

  /* ---------- ②b Let them scan ---------- */
  /*
   * The owner's own QR, as big as the phone will draw it (owner, 2026-10-11).
   *
   * Three things and nothing else: what to pay, the code, and the one button that says the money arrived. The
   * amount is above the code because the customer types it into their own app — a static QR carries no amount —
   * and because an owner holding up a phone should not have to remember the figure.
   */
  if (step === 'qr' && paymentQr) {
    return (
      <div className="pf">
        <header className="pf-head">
          <button type="button" className="pf-back" aria-label={nv.back} onClick={() => setStep(wide ? 'what' : 'how')} disabled={saving !== null}>
            <IconArrowLeft />
          </button>
          <h1 className="pf-title">{t('qrTitle')}</h1>
          <span className="pf-head-gap" aria-hidden="true" />
        </header>
        {/* The figure the customer types into their own app, so it is what is left to pay, not the bill. */}
        {dueLine}
        {/* Owner, 2026-10-23 — a scan taken here is answered, not ignored. */}
        {scanNote ? (
          <div role="status" className="pf-error">
            {scanNote}
          </div>
        ) : null}
        {errorBox()}
        <div className="pf-qr">
          {qrBroken ? (
            /* Not an error the owner caused, so it is said plainly, with the one screen that fixes it one tap away. */
            <div className="pf-qr-missing">
              <IconPayUpi />
              <p className="pf-qr-missing-title">{t('qrMissing')}</p>
              <Link className="btn btn-ghost" href="/settings/payments">
                {t('qrAddIt')}
              </Link>
            </div>
          ) : (
            <>
              {/* The salon's own picture, not a logo: `alt` says what it is for, since nothing else on screen does. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="pf-qr-code" src={paymentQr} alt={t('qrAlt')} onError={() => setQrBroken(true)} />
            </>
          )}
        </div>
        {/* "They type the amount in their own app" is advice about a code that is on screen; with no code it is noise. */}
        {!qrBroken && <p className="pf-qr-hint">{t('qrHint')}</p>}
        <button type="button" className="btn pf-go pf-qr-paid" onClick={() => void pay('upi')} disabled={saving !== null || pointsChecking} aria-busy={saving === 'upi'}>
          {saving === 'upi' ? t('saving') : t('qrPaid')}
        </button>
        {/* The large-amount question is asked from here too: a typo'd total answered 409 and waited for a dialog nobody drew. */}
        {dialog}
        {twinDialog}
      </div>
    );
  }

  /*
   * The four payment tiles. On a phone they are ② — a screen of their own; on the wide till they sit under the
   * bill. One element, so UPI's QR rule and the save are written once.
   */
  const restMinor = firstWay ? Math.max(0, dueMinor - firstWay.minor) : 0;
  // An app's order has nothing to collect: no tiles (its note is drawn in their place).
  /*
   * Jira GRW-679 (UX-01) — why there is nothing to pay with yet.
   *
   * At a counter that needs no guest to ring a bill, the tiles are held back until one is chosen, and the step
   * offered only "Keep payment pending in queue". Nothing said why: a desk about to take cash had to guess that the
   * way forward was a guest. The flow is unchanged; this says it, and the button beside it opens the same sheet the
   * guest field does.
   *
   * On a PHONE only. Owner, 2026-11-05: on the wide till the Guest field sits two rows above where this would go, so
   * the note repeated what was already on screen (and showed on an empty bill). There the field itself is marked as
   * the next step once a dish is on the bill (`guideClient`), which costs no extra row.
   */
  const guestToPay = (
    <div className="pf-guest-first" role="note" data-testid="guest-to-pay">
      <p className="pf-guest-first-say">{t('desk.guestToPay', { client: nounInSentence(clientNoun) })}</p>
      <button type="button" className="btn pf-guest-first-add" onClick={() => setWhoOpen('add')} disabled={saving !== null}>
        {t('desk.guestToPayAdd', { client: nounInSentence(clientNoun) })}
      </button>
    </div>
  );
  // Jira GRW-721 — a table's order waits for its money until the guests leave: no way of paying is asked here.
  const payTiles = fromApp || atTable ? null : (
    hidePayUntilGuest ? (wide ? null : guestToPay) : (
    <div className="pf-pay" data-step={guideMode ? 'next' : badMode && !selectedMode ? 'bad' : undefined} role="group" aria-label={t('howTitle')}>
      {firstWay ? (
        /* The first way, held, and what the next tile is for. × puts the bill back to one way. */
        <p className="pf-split-held" role="status">
          <span>{t(splitTooBig ? 'split.tooBig' : 'split.then', { amount: money(firstWay.minor), mode: modeWord(firstWay.mode), rest: money(restMinor) })}</span>
          <button type="button" className="icon-btn pf-split-clear" aria-label={t('split.clear')} onClick={clearSplit}>
            <IconClose />
          </button>
        </p>
      ) : splitting ? (
        <p className="pf-split-held" role="status">
          <span>{t('split.first')}</span>
          <button type="button" className="icon-btn pf-split-clear" aria-label={t('split.clear')} onClick={clearSplit}>
            <IconClose />
          </button>
        </p>
      ) : null}
      {(['cash', 'upi', 'card', 'other'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          className={`pf-pay-tile pf-pay-${mode}${productsOnly && wide && selectedMode === mode ? ' is-selected' : ''}`}
          aria-pressed={productsOnly && wide && !splitting ? selectedMode === mode : undefined}
          /*
           * UPI is the one tile that may not be the save.
           *
           * With a QR uploaded it opens the QR for the customer to scan, and the money is recorded on the
           * next screen when it has actually arrived — recording it here would mark a sale paid before
           * anybody had scanned anything. Every other tile still saves on the tap (the Square model): cash
           * is in the hand, and the done screen's Fix a mistake is the way back.
           */
          onClick={() => {
            if (productsOnly && wide && !splitting) {
              setSelectedMode((prev) => (prev === mode ? null : mode));
              setBadMode(false);
              return;
            }
            if (wide && !readyToPay()) return;
            // "Which way first?" — this tile is the first way; the keypad asks how much came that way.
            if (splitting && !firstWay) {
              setSplitKeypad(mode);
              setSplitAmount('');
              return;
            }
            // A bill paid two ways is recorded as the tap says: the QR screen is for the whole bill by UPI.
            if (mode === 'upi' && paymentQr && !firstWay) setStep('qr');
            else void pay(mode);
          }}
          // QA 2026-10-23 — the second way cannot be the first one again: the tile says so instead of a tap that does nothing.
          disabled={saving !== null || pointsChecking || splitTooBig || firstWay?.mode === mode || freeBlock !== null}
          aria-busy={saving === mode}
        >
          <span className="pf-pay-icon" aria-hidden="true">
            {PAY_ICONS[mode]}
          </span>
          <span className="pf-pay-word">{saving === mode ? t('saving') : mode === 'other' ? t('other') : modeWord(mode)}</span>
          {/* What it means, for the owner who is not sure which word is theirs. Never the only label. */}
          <span className="pf-pay-sub">{t(`sub.${mode}`)}</span>
        </button>
      ))}
      {!productsOnly && !splitting && !firstWay ? (
        <button type="button" className="pf-split-link" onClick={startSplit} disabled={saving !== null}>
          {t('split.link')}
        </button>
      ) : null}
    </div>
    )
  );
  /** The keypad for how much came the first way; the rest is the next tile's. Enough for the whole bill is one way. */
  const splitTyped = Math.round((Number(splitAmount) || 0) * 100);
  /** QA 2026-12-29 — ₹4000 typed for a ₹999 bill was saved as ₹999, with no question. */
  const splitOver = splitTyped > dueMinor;
  /** A typed 0 closed the keypad and went back to one way, with no word. An empty one is only closed. */
  const splitZero = splitAmount !== '' && splitTyped <= 0;
  const splitKeypadEl =
    splitKeypad !== null ? (
      <Keypad
        title={t('split.howMuch', { mode: modeWord(splitKeypad) })}
        value={splitAmount}
        hint={t('split.restHint')}
        problem={splitOver ? t('split.overBill', { amount: money(splitTyped), due: money(dueMinor) }) : splitZero ? t('split.zero') : null}
        onChange={setSplitAmount}
        onDone={() => {
          if (splitOver || splitZero) return;
          const minor = splitTyped;
          const mode = splitKeypad;
          setSplitKeypad(null);
          setSplitAmount('');
          setSplitting(false);
          if (minor <= 0) return;
          if (minor === dueMinor) {
            setFirstWay(null);
            // As a tap on its tile: the wide till chooses the way, and Complete sale saves it.
            if (productsOnly && wide) setSelectedMode(mode);
            else void pay(mode);
            return;
          }
          setFirstWay({ mode, minor });
        }}
        onClose={() => {
          setSplitKeypad(null);
          setSplitAmount('');
        }}
      />
    ) : null;

  /* ---------- ② How did they pay? ---------- */
  if (step === 'how') {
    return (
      <div className="pf">
        <header className="pf-head">
          <button type="button" className="pf-back" aria-label={nv.back} onClick={() => setStep('what')} disabled={saving !== null}>
            <IconArrowLeft />
          </button>
          <h1 className="pf-title">{atTable ? atTable.label : t('howTitle')}</h1>
          <span className="pf-head-gap" aria-hidden="true" />
        </header>
        {offerLinesRow}
        {discountRow}
        {couponRow}
        {freeBillRow}
        {redeemRow}
        {gstRow}
        {dueLine}
        {/* Owner, 2026-10-23 — a scan taken here is answered, not ignored. */}
        {scanNote ? (
          <div role="status" className="pf-error">
            {scanNote}
          </div>
        ) : null}
        {errorBox()}
        {/*
          Four tiles, two across (owner, 2026-10-10).
          Three coloured slabs down the page put 546px of saturation behind three words, and because each
          icon-and-word pair was centred as a unit the three words each began at a different x — nothing on the
          screen had a left edge. "Paid another way" was a text link below them, which made the one option a
          hesitant owner reaches for the hardest thing on the screen to hit.
          A 2×2 grid of tinted cards fixes all of it: colour down to an icon on a pale ground, every label on the
          same line, and Other a target the size of the rest.
        */}
        {payTiles}
        {productsOnly && !fromApp && !splitting && !firstWay ? (
          <div className="pos-charge-actions pos-charge-actions-mobile">
            {/* Owner, 2026-11-22 — gone once "Take payment now" is tapped: the desk has chosen to be paid upfront. */}
            {onOpenQueue && !payNowNoGuest ? (
              <button
                type="button"
                className="btn pos-charge-pending"
                disabled={saving !== null || lines.length === 0 || freeBlock !== null}
                onClick={sendPosPending}
              >
                <span>{atTable ? tTables('sendToKitchen') : t(qk('desk.keepPendingInQueue'))}</span>
              </button>
            ) : null}
            {payNowButton}
            {!hidePayUntilGuest ? (
              <button type="button" className="pf-split-link" onClick={startSplit} disabled={saving !== null}>
                {t('split.link')}
              </button>
            ) : null}
          </div>
        ) : null}
        {splitKeypadEl}
        {dialog}
        {twinDialog}
        {/*
          Jira GRW-679 (UX-01) — the guest sheet, on this step too. It was only drawn on the step before, so the
          "Add guest" button above had nothing to open; choosing one here brings the payment tiles up in place.
        */}
        {whoOpen ? (
          <ClientSheet
            location={location}
            nameStaysOnBill={guestOptional}
            numberAloneSaves={numberAlone}
            startAdding={whoOpen === 'add'}
            prefill={bookCheck}
            onPick={(c) => {
              setClient(c.id === null ? { kind: 'named', name: c.name ?? '', phone: c.waPhone } : { kind: 'existing', id: c.id, name: c.name, phone: c.waPhone });
              closeWho();
            }}
            onClose={closeWho}
            {...(guestOptional || walkInSale ? { onNobody: () => { setClient({ kind: 'none' }); closeWho(); } } : {})}
          />
        ) : null}
        {discountSheet}
      </div>
    );
  }

  /*
   * Owner, 2026-10-24 — Order from: Counter, or one of the business's delivery apps. Shown only where the business
   * has an app (a restaurant). Chips, not a select: two or three choices, each one tap, the chosen one plainly on.
   */
  /** The app's own order number, once an app is chosen: under the chips on a plain till, in the bill on a till with tables. */
  const orderNo =
    fromApp && !token ? (
      <>
        <button type="button" className="pf-from-no" onClick={() => setOrderNoOpen(true)} disabled={saving !== null}>
          <span className="pf-from-no-label">{t('from.orderNo', { app: appWord(fromApp) })}</span>
          <span className="pf-from-optional">{appOrderNo.trim() ? appOrderNo.trim() : t('from.addOrderNo')}</span>
        </button>
        {orderNoOpen ? (
          <AppOrderNoSheet
            app={appWord(fromApp)}
            value={appOrderNo}
            onDone={(no) => {
              setAppOrderNo(no);
              setOrderNoOpen(false);
            }}
            onClose={() => setOrderNoOpen(false)}
          />
        ) : null}
      </>
    ) : null;
  // Jira GRW-720 — the same row twice: with "Counter" first as it always was, and apps-only under the Delivery tab.
  const appRow = (withCounter: boolean) =>
    apps.length > 0 && !token ? (
      <div className="pf-row pf-from" role="group" aria-label={t('from.label')}>
        <span className="pf-row-label">{t('from.label')}</span>
        <div className="pf-chips">
          {(withCounter ? ['counter', ...apps] : apps).map((key) => (
            <button
              key={key}
              type="button"
              className={`pf-chip${(fromApp ?? 'counter') === key ? ' pf-chip-on' : ''}`}
              aria-pressed={(fromApp ?? 'counter') === key}
              disabled={saving !== null}
              onClick={() => {
                setError(null);
                pickFrom(key);
              }}
            >
              {key === 'counter' ? t('from.counter') : appWord(key)}
            </button>
          ))}
        </div>
        {withCounter ? orderNo : null}
      </div>
    ) : null;
  const fromRow = appRow(true);
  const fromAppChips = appRow(false);

  /*
   * Jira GRW-720 — Dine-in · Takeaway · Delivery, for a branch that seats its guests. A segmented control, each tab
   * 44px, the chosen one marked by more than its colour (aria-pressed and a filled tab). Delivery opens the app chips the
   * till already had, so picking Swiggy or Zomato is the same one tap it always was.
   */
  // Dine-in only where this branch seats its guests (owner, 2026-11-23).
  const typeTabs: Array<'dine_in' | 'takeaway' | 'delivery'> = [...(tablesHere ? (['dine_in'] as const) : []), 'takeaway', ...(apps.length > 0 ? (['delivery'] as const) : [])];
  /*
   * Jira GRW-745 — the switch has ONE place: the top of the till, on the table map and over the dishes alike (it used to
   * jump into the bill panel). Once the order has a table or a dish it is locked, and says why: a tap must never turn a
   * table's order into a takeaway (BR-01).
   */
  const typeLock = atTable ? t('type.lockedTable', { table: atTable.label }) : lines.length > 0 ? t('type.locked') : null;

  /** The tab the switch marks: in the POS bar, Pickup is Takeaway's and Return is none of them. */
  const tabShown = typeInBar && typeBar ? barTabShown(typeBar.mode, orderTab) : orderTab;
  const pickupCount = typeInBar ? (typeBar?.pickupCount ?? null) : null;
  const typeTabsEl = (
    <div className="pf-type-tabs">
      {typeTabs.map((key) => (
        <button
          key={key}
          type="button"
          className={`pf-type-tab${tabShown === key ? ' is-on' : ''}${key === 'takeaway' && pickupCount !== null ? ' has-pickup' : ''}`}
          aria-pressed={tabShown === key}
          aria-describedby={typeLock ? 'pf-type-lock' : undefined}
          disabled={saving !== null}
          aria-disabled={typeLock !== null && orderTab !== key ? true : undefined}
          onClick={() => {
            // From Pickup or Return, any tab is the way back to the till; the bill and its type are as they were.
            if (typeInBar && typeBar && typeBar.mode !== 'sell') {
              typeBar.toSell();
              if (key === orderTab) return;
            }
            if (typeLock) {
              if (orderTab !== key) setTypeNudge(true);
              return;
            }
            setError(null);
            setOrderTab(key);
            pickFrom(key === 'delivery' ? (fromApp ?? apps[0] ?? 'counter') : 'counter');
          }}
        >
          <span className="pf-type-tab-main">
            <TypeIcon type={key} />
            {t(`type.${key}`)}
            {/* Design review D1 — a locked choice says so with a padlock (on a laptop; a phone says why on a tap), not by fading. */}
            {typeLock !== null && orderTab !== key ? (
              <span className="pf-type-lockicon" aria-hidden="true">
                <IconLock />
              </span>
            ) : null}
          </span>
          {/* Owner, 2026-11-22 — Pickup's count rides on Takeaway, where those orders are ("keep the name as pickup"). */}
          {/* A laptop says "Pickup 4" beside the word; a phone has room only for the 4, as a badge on the tab's corner
              (owner, 2026-11-22 — "not looking good on mobile"). The words stay for a screen reader either way. */}
          {key === 'takeaway' && pickupCount !== null ? (
            <span className={`pf-type-pickup${pickupCount > 0 ? ' is-live' : ''}`}>
              <span className="pf-type-pickup-word">{t('type.pickupCount', { count: pickupCount })}</span>
              <span className="pf-type-pickup-n" aria-hidden="true">
                {pickupCount}
              </span>
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
  const typeLockEl = typeLock ? (
    <p className="pf-type-lock" id="pf-type-lock">
      <IconLock />
      {typeLock}
    </p>
  ) : null;
  const typeClass = `pf-type pf-type-top${typeLock ? ' is-locked' : ''}${typeNudge ? ' is-nudged' : ''}`;
  /* QA 2026-11-21 — the lock is the switch's alone (BR-01): the app row stays once a dish is in, so Swiggy and Zomato can
     still be swapped (both are deliveries, same prices) and nothing under it moves (AC-07). */
  const appsRow = orderTab === 'delivery' && apps.length > 0 ? fromAppChips : null;

  const typeRow =
    typesHere && !token && !waiter && !addingTo ? (
      typeInBar && typeBar?.slot ? (
        <>
          {createPortal(
            <div className={`${typeClass} pf-type-inbar`} role="group" aria-label={t('type.label')}>
              {typeTabsEl}
              {typeLockEl}
            </div>,
            typeBar.slot,
          )}
          {appsRow ? <div className="pf-type pf-type-apps">{appsRow}</div> : null}
        </>
      ) : (
        <div className={typeClass} role="group" aria-label={t('type.label')}>
          {typeTabsEl}
          {typeLockEl}
          {appsRow}
        </div>
      )
    ) : null;
  /** Jira GRW-745 FR-03 — the bill names what it is for. A table's is the strip below; a takeaway or a delivery says so here. */
  /*
   * Owner, 2026-11-22 ("is this required?") — on a phone a new takeaway's card only repeated the Takeaway tab and New order
   * right above it. It stays where it says something: a delivery (its app and order number), an order being added to
   * ("Takeaway · #08"), and the laptop's bill panel, whose title it is.
   */
  const repeatsTheBar = typeInBar && !wide && !token && orderTab === 'takeaway';
  const orderHead =
    typesHere && !atTable && !addingTo && !waiter && !repeatsTheBar ? (
      <div className={`pf-order-head is-${token ? 'takeaway' : orderTab}`}>
        <strong className="pf-order-head-title">
          <TypeIcon type={token ? 'takeaway' : orderTab} />
          {token
            ? token.tokenNo !== null
              ? t('type.headToken', { token: nv.token(token.tokenNo) })
              : t('type.takeaway')
            : orderTab === 'delivery'
              ? t('type.headDelivery', { app: fromApp ? appWord(fromApp) : t('type.delivery') })
              : t('type.headTakeaway')}
        </strong>
        {/* Design review D6 — a delivery's head said "Paid to you by the app" over a bill that says "Paid on Swiggy. Nothing to
            collect here.": once is enough, and the bill is where the money is. */}
        {orderTab === 'delivery' && !token ? null : (
          <span className="pf-order-head-sub">{token ? queueName(token) : t('type.subTakeaway')}</span>
        )}
        {/* Owner, 2026-11-21 ("alignment issue") — the number belongs to this bill, so it sits here, not beside the switch. */}
        {orderTab === 'delivery' ? orderNo : null}
      </div>
    ) : null;

  /* ---------- ① What did they get? ---------- */
  // Jira GRW-723 — a waiter does not look up guests (that is the Clients page, which a waiter does not hold): the guest is named when they pay.
  const who = waiter ? null : token ? (
    <p className="pf-who-token">
      {token.tokenNo !== null ? `${nv.token(token.tokenNo)} · ` : ''}
      {queueName(token)}
    </p>
  ) : (
    <div className="pf-row" role="group" aria-label={t('who', { client: clientNoun })}>
      <span className="pf-row-label">{t('who', { client: clientNoun })}</span>
      {client.kind === 'existing' && nameEdit ? (
        /* Loophole L4 — the name put right in place: the chip becomes the box, Save or Cancel, and back. */
        <GuestNameForm
          value={nameEdit.value}
          busy={nameEdit.busy}
          failed={nameEdit.failed}
          onChange={(value) => setNameEdit({ ...nameEdit, value, failed: false })}
          onSave={() => void saveName()}
          onCancel={() => setNameEdit(null)}
        />
      ) : client.kind !== 'none' ? (
        /* Who it is, and the way to change it. A client on file shows their number; a name typed just now has none. */
        <div className="pf-who-picked">
          <span className="pf-face" aria-hidden="true">
            {(client.kind === 'existing' ? (client.name ?? '') : client.name).trim().charAt(0).toUpperCase() || (client.phone ? '#' : '?')}
          </span>
          {client.kind === 'existing' && mayEditClient ? (
            /*
             * Loophole L4 — the name IS the Edit name button, with a small pencil after it. A third round button
             * squeezed the chip at 344px: the name shortened to four letters and the number broke over two lines.
             */
            <button
              type="button"
              className="pf-who-picked-main"
              aria-label={`${t('editName')}: ${nameOrNumber(client.name, client.phone, nv.noName)}`}
              onClick={() => setNameEdit({ value: client.name ?? '', busy: false, failed: false })}
            >
              <span className="pf-who-picked-line">
                {/* Owner, 2026-12-29 — a customer who is a number alone is shown by the number, once: not "No name" over it. */}
                <span className="pf-who-picked-name">{nameOrNumber(client.name, client.phone, nv.noName)}</span>
                <IconEdit />
              </span>
              {client.phone && client.name?.trim() ? <span className="pf-who-picked-sub">{displayPhone(client.phone)}</span> : null}
            </button>
          ) : (
            <>
              <span className="pf-who-picked-name">{nameOrNumber(client.name, client.phone, nv.noName)}</span>
              {client.kind === 'existing' && client.phone && client.name?.trim() ? <span className="pf-who-picked-sub">{displayPhone(client.phone)}</span> : null}
            </>
          )}
          <button type="button" className="pf-who-clear" aria-label={nv.close} onClick={() => { setNameEdit(null); setClient({ kind: 'none' }); }}>
            <IconClose />
          </button>
        </div>
      ) : (
        /*
         * A bar that looks like search and a plus beside it (owner, 2026-10-09). The row held one small chip and
         * most of the width was empty; a bar says "type a name here" without a word of instruction, and the plus
         * is the one thing it cannot say — adding somebody who is not in the list yet. Both open the same sheet.
         */
        <div className={`pf-who-bar ${badClient ? 'pf-bad' : ''}`} data-step={guideClient ? 'next' : undefined} ref={whoChips}>
          <span className={`pf-who-field ${bookReady ? 'pf-who-field-book' : ''}`}>
            <button type="button" className="pf-who-search" onClick={() => setWhoOpen('find')}>
              <IconSearch />
              <span className="pf-who-search-text">{t('nameOrNumber')}</span>
            </button>
            {bookReady ? (
              <button type="button" className="pf-who-book" aria-label={t('fromContacts')} title={t('fromContacts')} onClick={() => void fromPhoneBook()} disabled={bookBusy} aria-busy={bookBusy}>
                <IconContacts />
              </button>
            ) : null}
          </span>
          <button type="button" className="pf-who-add" aria-label={t('addClient', { client: nounInSentence(clientNoun) })} onClick={() => setWhoOpen('add')}>
            <IconPlus />
          </button>
        </div>
      )}
      {badClient ? (
        <p className="pf-miss" role="alert">
          {/* Owner, 2026-12-29 — where a number alone is a customer (a shop's bill of products, a kitchen) the mark does not say a name is needed. */}
          {t(numberAlone ? 'needClientOrNumber' : 'needClient')}
        </p>
      ) : null}
    </div>
  );

  const stylists =
    shownProviders.length > 0 ? (
      <div className="pf-row" role="group" aria-label={providerNoun}>
        <span className="pf-row-label">{providerNoun}</span>
        <div className="pf-chips" ref={stylistChips}>
          {shownProviders.map((p) => {
            const on = stylistId === p.id;
            return (
              <button key={p.id} type="button" aria-pressed={on} className={`pf-chip ${on ? 'pf-chip-on' : ''}`} onClick={() => pickStylist(on ? null : p.id)}>
                {p.photoUrl ? (
                  <img className="pf-face" src={p.photoUrl} alt="" onError={(e) => (e.currentTarget.hidden = true)} />
                ) : (
                  <span className="pf-face" aria-hidden="true">
                    {p.displayName.trim().charAt(0).toUpperCase()}
                  </span>
                )}
                {p.displayName}
              </button>
            );
          })}
        </div>
        {/* Jira GRW-805 — no internet: nobody is shown as free or busy, since the diary is not on this device (D3). */}
        {diaryUnknown ? <p className="pf-diary-note">{t('offline.diaryChanged')}</p> : null}
      </div>
    ) : null;

  /*
   * Jira GRW-721 — Dine-in at a branch that seats guests opens on the room, not the dish grid: tap a free table to order
   * for it, a busy one to open its bill. The tabs stay above, so Takeaway and Delivery are one tap away.
   */
  const role = session?.role ?? 'owner';
  const seatHere = async () => {
    if (!atTable) return;
    setSeating(true);
    try {
      // Jira GRW-807 (FR-1) — seated once, whatever is tapped again after a lost answer.
      await tableOnce(`seat:${atTable.id}:${guests ?? ''}`, null, (keys) => api.seatTable(atTable.id, guests, keys), { scope: atTable.id });
      setTableSent(tTables('seatedOk', { table: atTable.label }));
    } catch (e) {
      // AC-02 — "T3 was just taken": the room is read again and shows who has it.
      setTableSent(e instanceof ApiError ? e.message : tTables('actionFailed'));
    } finally {
      setSeating(false);
      setAtTable(null);
      setGuests(null);
      setMapKey((k) => k + 1);
    }
  };
  /*
   * Owner, 2026-11-22 ("this UI is not good") — with the switch in the POS bar the strip is two rows at 344px, not three:
   * the table itself is the way back ("← T1 · Main Hall"), the Dine-in chip goes (the bar's Dine-in already says it), the
   * head count is People (not "Guests" right above the Guest who pays), and seating without an order is the quiet choice,
   * not a second green button beside Next. A waiter's till and full screen keep the chip and "← Tables" (no bar above).
   */
  const tableStrip = atTable ? (
    <div className={`pf-table-strip${typeInBar ? ' is-in-bar' : ''}`}>
      {typeInBar ? (
        <button type="button" className="btn btn-ghost pf-table-back" aria-label={`${tTables('backToTables')}: ${atTable.label}`} onClick={() => setAtTable(null)}>
          <IconArrowLeft />
          <span className="pf-table-label">{atTable.label}</span>
        </button>
      ) : (
        <>
          <button type="button" className="btn btn-ghost" onClick={() => setAtTable(null)}>
            ← {tTables('backToTables')}
          </button>
          {/* Always said: this bill is for a table, so it is Dine-in. */}
          <strong className="pf-table-name">
            <span className="pf-table-type">{t('type.dine_in')}</span>
            <span className="pf-table-label">{atTable.label}</span>
          </strong>
        </>
      )}
      {/* Jira GRW-734 — this area charges its own prices: said once, so a price on a tile is not a surprise. */}
      {hasAreaPrices(atTable.pricing) ? <span className="pf-table-prices field-hint">{tTables('areaPrices')}</span> : null}
      <div className="pf-guests" role="group" aria-label={tTables('peopleSkip')}>
        <span className="field-hint">{tTables('people')}</span>
        <button type="button" className="btn btn-ghost pf-guests-btn" aria-label={tTables('fewerGuests')} disabled={!guests} onClick={() => setGuests((g) => (g && g > 1 ? g - 1 : null))}>
          −
        </button>
        <span className="pf-guests-n" aria-live="polite">{guests ?? 0}</span>
        <button type="button" className="btn btn-ghost pf-guests-btn" aria-label={tTables('moreGuests')} onClick={() => setGuests((g) => Math.min(99, (g ?? 0) + 1))}>
          +
        </button>
      </div>
      {/*
        Jira GRW-732 — a Free table, nothing on the order yet: mark it Seated with the count above and go back to the room.
        The first order later turns it into Food cooking. Somebody seating it on another device a moment earlier: told so.
      */}
      {!atTable.billId && !atTable.seated && lines.length === 0 ? (
        <button type="button" className="btn pf-seat-btn" disabled={seating} onClick={() => void seatHere()}>
          {tTables('seatOnly')}
        </button>
      ) : null}
    </div>
  ) : null;
  // Jira GRW-723 AC-04 — a waiter at a branch that does not seat its guests is told so, and offered nothing else.
  if (waiter && session && !tablesHere) {
    return (
      <div className="pf-tables">
        <div className="tm-empty" role="status">
          <p className="tm-empty-title">{tTables('waiterOff')}</p>
          <p className="field-hint">{tTables('waiterOffHint')}</p>
        </div>
      </div>
    );
  }
  // Owner, 17 Nov 2026 — Add items on a queued order goes straight to the dishes: that order already has its place.
  if (tablesHere && orderTab === 'dine_in' && !atTable && !addingTo && !token && step === 'what' && location) {
    return (
      <div className="pf-tables">
        {typeRow}
        {tableSent ? (
          <p className="pf-table-sent" role="status">
            {tableSent}
          </p>
        ) : null}
        {/* Jira GRW-733 AC-02 — a station's slip that did not print is said over the room, with Print again for it alone. */}
        <PrintStatusLine printer={printer} />
        <RoomKeeperBar branch={location} room={room} />
        <TableMap
          location={location}
          offlineMap={room?.map ?? null}
          toSend={room?.toSend}
          canSetUp={role === 'owner' || role === 'manager'}
          refreshKey={mapKey}
          onFree={(table, area) => {
            setTableSent(null);
            setAtTable({ id: table.id, label: `${table.name} · ${area.name}`, ...(area.pricing ? { pricing: area.pricing } : {}) });
          }}
          onBusy={(table, area) => {
            setTableSent(null);
            setBillOf({ table, area: area.name, ...(area.pricing ? { pricing: area.pricing } : {}) });
          }}
        />
        {billOf && room && room.row.keeping && room.row.offlineSince !== null ? (
          <OfflineTableSheet
            branch={location}
            table={billOf.table}
            areaName={billOf.area}
            canManage={role === 'owner' || role === 'manager'}
            userId={session?.userId ?? null}
            tenantId={session?.tenantId ?? null}
            serviceChargeBp={session?.branches?.find((b) => b.id === location)?.serviceChargeBp ?? null}
            onAddDishes={() => {
              setAtTable({ id: billOf.table.id, label: `${billOf.table.name} · ${billOf.area}`, ...(billOf.pricing ? { pricing: billOf.pricing } : {}), ...(billOf.table.openBill ? { billId: billOf.table.openBill.saleId } : {}) });
              setBillOf(null);
            }}
            onDone={(said) => {
              setBillOf(null);
              setMapKey((k) => k + 1);
              if (said) setTableSent(said);
            }}
          />
        ) : billOf ? (
          <TableBillSheet
            table={billOf.table}
            areaName={billOf.area}
            location={location}
            canManage={role === 'owner' || role === 'manager'}
            printer={printer}
            onAddDishes={() => {
              const seatedHere = !billOf.table.openBill && billOf.table.seated ? billOf.table.seated : null;
              setAtTable({
                id: billOf.table.id,
                label: `${billOf.table.name} · ${billOf.area}`,
                ...(billOf.pricing ? { pricing: billOf.pricing } : {}),
                ...(billOf.table.openBill ? { billId: billOf.table.openBill.saleId } : {}),
                // Jira GRW-732 — a Seated table's first order: the count it was seated with is the one the order starts from.
                ...(seatedHere ? { seated: true } : {}),
              });
              // QA 2026-11-21 — a table with a bill already open shows that bill's count (it read "–"); a change is sent with the round.
              setGuests(billOf.table.openBill?.guests ?? seatedHere?.guests ?? null);
              setBillOf(null);
            }}
            onTakePayment={
              onPayTable && billOf.table.openBill
                ? (shown) => {
                    onPayTable({ saleId: billOf.table.openBill!.saleId, tableName: billOf.table.name, shown });
                    setBillOf(null);
                  }
                : undefined
            }
            onDone={(said) => {
              setBillOf(null);
              setMapKey((k) => k + 1);
              if (said) setTableSent(said);
            }}
          />
        ) : null}
      </div>
    );
  }

  /* ---------- ① on a wide desk (Jira GRW-572): who · what · the bill, side by side ---------- */
  if (wide) {
    return (
      <div className="pf pf-wide">
        {hideHead ? null : (
          <header className="pf-head">
            <button type="button" className="pf-back" aria-label={nv.back} onClick={leave}>
              <IconArrowLeft />
            </button>
            <span className="pf-head-stack">
              <h1 className="pf-title">{productsOnly ? (heading ?? t('sellTitle', { product: nouns.product })) : t('whatTitle')}</h1>
              {token || carryBranch ? (
                branchName ? <span className="pf-at">{t('at', { branch: branchName })}</span> : null
              ) : (
                <HeaderBranchPicker variant="line" />
              )}
            </span>
            {/*
              Owner, 2026-10-14 — no Simple / Full switch on the wide till. The one-page form earned its door on
              the phone for the sale the three taps could not write: a package, a client added by name and number.
              The Desk sells packages and adds clients, so the switch here was a way to a smaller screen that does
              less. `?full=1` still opens the one-page form for anyone who types it.
            */}
            <span className="pf-head-gap" aria-hidden="true" />
          </header>
        )}
        {scanNote ? <div role="status" className="pf-error">{scanNote}</div> : null}
        {quickStrip}
        {/* Jira GRW-785 — a product with nothing in date is not on the bill to say it under: said here. */}
        {expiryBlock(false)}
        {addingBanner}
        {queuedBanner ? (
          <div className="pos-charge-queued" role="status">
            <span className="pos-charge-queued-check" aria-hidden="true">
              <IconCheck />
            </span>
            <span className="pos-charge-queued-text">
              {queuedBanner.tokenNo !== null
                ? t(qk('desk.sentToQueueBannerWithToken'), {
                    token: nv.token(queuedBanner.tokenNo),
                    amount: money(queuedBanner.amountMinor),
                  })
                : t(qk('desk.pendingDoneTitle'), { amount: money(queuedBanner.amountMinor) })}
            </span>
            <button
              type="button"
              className="pos-charge-queued-link"
              onClick={() => {
                setQueuedBanner(null);
                if (onOpenQueue) onOpenQueue();
                else router.push('/pos?mode=queue');
              }}
            >
              {t(qk('desk.viewInQueue'))}
            </button>
            <button
              type="button"
              className="pos-charge-queued-close"
              aria-label={nv.close}
              onClick={() => setQueuedBanner(null)}
            >
              <IconClose />
            </button>
          </div>
        ) : null}
        {offlineBar}
        {queuedPrint}
        {waitingGone ? (
          <div role="alert" className="pf-error">
            {nv.tokenGone}
          </div>
        ) : null}
        {bookingGone ? (
          <div role="alert" className="pf-error">
            {nv.visitGone}
          </div>
        ) : null}
        {typeRow}
        <div className="pf-wide-grid">
          <aside className="pf-wide-left">
            {who}
            {productsOnly ? (
              <DeskProductCategories
                picked={productCategory}
                categories={sellableCategories}
                allCount={products.length}
                noneCount={noneCount}
                onPick={setProductCategory}
              />
            ) : (
              <>
                {stylists}
                <DeskUnpaid location={location} timezone={timezone} currentTokenId={token?.id ?? null} currentVisitId={visit?.appointment.id ?? null} readAgain={unpaidRead} />
              </>
            )}
          </aside>
          {(productsOnly ? !productsLoaded : services === null) ? (
            <section className="pf-wide-mid" aria-busy="true">
              <div className="pf-tiles pf-wide-tiles">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="pf-tile pf-tile-wait" />
                ))}
              </div>
            </section>
          ) : !productsOnly && services!.length === 0 && initialTab !== 'products' ? (
            <section className="pf-wide-mid">
              <div className="empty" role={servicesMissing ? 'alert' : undefined}>{servicesMissing ? t('offline.servicesMissing') : nv.noServicesYet}</div>
            </section>
          ) : (
            <DeskServiceGrid
              services={ranked_all}
              countOf={countOf}
              onMore={addOne}
              onLess={oneLess}
              full={full}
              money={money}
              packages={offers.filter((o) => o.serviceIds.every((id) => (services ?? []).some((s) => s.id === id)))}
              packageCountOf={packageCountOf}
              onLessPackage={oneLessPackage}
              onPickPackage={pickPackage}
              products={products}
              productCountOf={productCountOf}
              onMoreProduct={addSaying}
              onLessProduct={(id) => oneLess(`p:${id}`)}
              initialTab={initialTab}
              productsOnly={productsOnly}
              productCategory={productCategory}
              searchSeed={searchSeed}
              onCameraScan={counted ? cameraScan : undefined}
              cameraStatus={cameraStatus}
              onCameraOpen={() => setCameraLast(null)}
              cameraCloseN={cameraCloseN}
              asOf={offlineNow ? asOfWords || null : null}
              categoryBar={
                productsOnly ? (
                  <DeskProductCategories
                    picked={productCategory}
                    categories={sellableCategories}
                    allCount={products.length}
                    noneCount={noneCount}
                    onPick={setProductCategory}
                  />
                ) : null
              }
            />
          )}
          <aside ref={setWideRight} className="pf-wide-right">
            {/* Adding to a waiting order: it already has its guest and where it came from. */}
            {productsOnly && !addingTo ? (
              <div className="pos-bill-client">
                {typesHere ? (atTable ? tableStrip : orderHead) : fromRow}
                {who}
              </div>
            ) : null}
            {heldStrip}
            {/* Owner, 2026-10-14 — the lines scroll inside the panel on a long bill, so a link opens the whole bill as a card. */}
            <div className="pf-wide-bill-head">
              <h2 className="pf-wide-h">{t('billTitle')}</h2>
              {lines.length > 0 ? (
                <div className="pos-bill-head-actions">
                  {productsOnly ? (
                    <>
                      {addingTo ? null : (
                        <button type="button" className="pos-bill-action pos-bill-hold" onClick={holdBill} disabled={saving !== null}>
                          {t('desk.holdBill')} <kbd>F9</kbd>
                        </button>
                      )}
                      <button type="button" className="pos-bill-action pos-bill-clear" onClick={clearBill} disabled={saving !== null}>
                        {t('desk.clearBill')}
                      </button>
                    </>
                  ) : null}
                  <button type="button" className="pf-wide-link" onClick={() => setBillOpen(true)}>
                    {t('onBill', { count: itemsOnBill(lines) })} · {t('viewDetails')}
                  </button>
                </div>
              ) : null}
            </div>
            {productsOnly ? (
              badService ? (
                <p className="pf-miss pf-miss-wide" role="alert">
                  {t('pickProduct')}
                </p>
              ) : null
            ) : badService ? (
              <p className="pf-miss pf-miss-wide" role="alert">
                {lines.length > 0 ? t('needService') : t('pickOne')}
              </p>
            ) : null}
            {lines.length === 0 ? (
              <p className="pf-wide-empty">{productsOnly ? t('desk.emptyProductBill', { product: nouns.product }) : t('desk.emptyBill')}</p>
            ) : productsOnly ? (
              <PosBillRows
                offLabel={offPct !== null ? t('discount.billOffPct', { pct: offPct }) : undefined}
                lines={lines}
                products={products}
                listMinor={listMinor}
                totalMinor={totalMinor}
                full={full}
                onLess={oneLess}
                onMore={addProduct}
                onClearLine={clearLine}
                onEditPrice={openRowKeypad}
                noteFor={noteOnLine}
                offline={offlineNow}
              />
            ) : (
              <BillRows
                lines={lines}
                listMinor={listMinor}
                totalMinor={totalMinor}
                onLess={oneLess}
                onPrice={openRowKeypad}
                offLabel={offPct !== null ? t('discount.billOffPct', { pct: offPct }) : undefined}
                noteFor={noteOnLine}
              />
            )}
            {/* Jira GRW-801 (UI/UX) — in the order the money is worked out: the offer, the discount or coupon, then the points and the GST. */}
            {offerLinesRow}
            {discountRow}
            {couponRow}
            {freeBillRow}
            {full ? (
              <div role="alert" className="pf-error">
                {nv.billFull(MAX_LINES)}
              </div>
            ) : null}
            {carryNote ? (
              <p role="status" className="pf-error pf-left-off">
                {carryNote}
              </p>
            ) : null}
            {addedNote ? (
              <p role="status" className="pf-added">
                {addedNote}
              </p>
            ) : null}
            {sameLost ? (
              <p role="alert" className="pf-error">
                {tb('sameLost')}
              </p>
            ) : null}
            {sameStuck ? (
              <p role="alert" className="pf-error">
                {tb('sameStuck')}
              </p>
            ) : null}
            {errorBox()}
            {addingTo ? (
              <>
                {wideTotal(totalMinor)}
                {addButton}
              </>
            ) : (
              <>
            {/* Jira GRW-648 — between what the bill comes to and how it is being paid, which is what it is. */}
            {redeemRow}
            {gstRow}
            {/*
              * Jira GRW-801 (UI/UX) — last, and what is taken: with a coupon, an offer, points or GST on top too. It was "Total ₹100" over
              * "GST ₹5" over "To pay ₹105"; the figure typed over is still the bill before them (the keypad says so when GST is added on top).
              */}
            {wideTotal(dueMinor)}
            {/* Owner, 2026-11-22 — how it is paid, kept in view at the panel's foot on the till (`.pf-wide-pay`, 99-pos). */}
            <div className="pf-wide-pay">
            {hidePayUntilGuest ? null : (
              <>
                {fromApp ? null : <h2 className="pf-wide-h">{atTable ? atTable.label : t('howTitle')}</h2>}
              </>
            )}
            {badMode && !selectedMode && !hidePayUntilGuest ? (
              <p className="pf-miss" role="alert">
                {t('desk.needPaymentMode')}
              </p>
            ) : null}
            {fromApp ? (
              <p className="pf-from-paid" role="status">
                {t('from.nothingToCollect', { app: appWord(fromApp) })}
              </p>
            ) : null}
            {payTiles}
            {productsOnly ? (
              <div className="pos-charge-actions">
                {!hidePayUntilGuest ? (
                  <button
                    type="button"
                    className="btn pos-charge-cta"
                    data-step={guideReady ? 'ready' : lines.length > 0 ? 'waiting' : undefined}
                    disabled={saving !== null || lines.length === 0 || freeBlock !== null}
                    onClick={completePosSale}
                  >
                    <span>{fromApp ? t('from.complete', { amount: money(dueMinor) }) : t('desk.chargeNow', { amount: money(dueMinor) })}</span>
                    <kbd className="pos-charge-kbd">F8</kbd>
                  </button>
                ) : null}
                {!fromApp && !splitting && !firstWay ? (
                  <>
                    {/* Owner, 2026-11-22 — gone once "Take payment now" is tapped: the desk has chosen to be paid upfront. */}
                    {onOpenQueue && !payNowNoGuest ? (
                      <button
                        type="button"
                        className="btn pos-charge-pending"
                        // QA 2026-11-17 — off, like Cash, until a ₹0 bill has its owner and reason: the tap did nothing and said nothing.
                        disabled={saving !== null || lines.length === 0 || freeBlock !== null}
                        onClick={sendPosPending}
                      >
                        <span>{atTable ? tTables('sendToKitchen') : t(qk('desk.keepPendingInQueue'))}</span>
                      </button>
                    ) : null}
                    {payNowButton}
                    {!hidePayUntilGuest ? (
                      <button type="button" className="pf-split-link" onClick={startSplit} disabled={saving !== null}>
                        {t('split.link')}
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
            </div>
              </>
            )}
          </aside>
        </div>
        {/* Not in the panel: it is sticky, so they lay under the drawings and counts of the product tiles, and a tap went through. */}
        {splitKeypadEl}
        {dialog}
        {discardDialog}
        {twinDialog}
        {shopDialogs}
        {choosing !== null && products.some((p) => p.id === choosing) ? (
          <ChoiceSheet
            product={products.find((p) => p.id === choosing)!}
            groups={groupsOf(choosing)}
            onAdd={(choice, qty) => addChoice(products.find((p) => p.id === choosing)!, choice, qty)}
            onClose={() => setChoosing(null)}
          />
        ) : null}
        {sizing !== null && products.some((p) => p.id === sizing) ? (
          <SizeSheet
            counted={counted}
            asOf={offlineNow ? asOfWords || null : null}
            product={products.find((p) => p.id === sizing)!}
            onBill={(variantId) => productCountOf(sizing, variantId)}
            full={full}
            onAdd={(size) => addProduct(products.find((p) => p.id === sizing)!, size)}
            onLess={(size) => oneLess(productLineKey(sizing, size.id))}
            onClose={() => setSizing(null)}
          />
        ) : null}
        {whoOpen ? (
          <ClientSheet
            location={location}
            nameStaysOnBill={guestOptional}
            numberAloneSaves={numberAlone}
            startAdding={whoOpen === 'add'}
            prefill={bookCheck}
            onPick={(c) => {
              setClient(c.id === null ? { kind: 'named', name: c.name ?? '', phone: c.waPhone } : { kind: 'existing', id: c.id, name: c.name, phone: c.waPhone });
              closeWho();
            }}
            onClose={closeWho}
            {...(guestOptional || walkInSale ? { onNobody: () => { setClient({ kind: 'none' }); closeWho(); } } : {})}
          />
        ) : null}
        {discountSheet}
        {billOpen && lines.length > 0 ? (
          <BillCard
            offLabel={offPct !== null ? t('discount.billOffPct', { pct: offPct }) : undefined}
            lines={lines}
            listMinor={listMinor}
            totalMinor={totalMinor}
            onLess={(key) => {
              oneLess(key);
              if (lines.length === 1) setBillOpen(false);
            }}
            onPrice={openRowKeypad}
            onClose={() => setBillOpen(false)}
            noteFor={noteOnLine}
          />
        ) : null}
        {keypad !== null ? (
          <Keypad
            title={keypadFor ? t(keypadFor.one ? 'desk.priceForOne' : 'desk.priceFor', { name: keypadFor.name }) : t('keypadTitle')}
            value={keypad}
            paise={Boolean(fromApp)}
            hint={keypadFor ? t('listPrice', { amount: money(keypadFor.list) }) : t('billAddsUp', { amount: money(listMinor) })}
            onChange={setKeypad}
            onDone={() => {
              const rupees = Number(keypad);
              const ok = Number.isFinite(rupees) && keypad !== '';
              if (keypadFor) {
                if (ok) setRowPrice(keypadFor.key, Math.round(rupees * 100));
              } else if (ok) takeTotal(Math.round(rupees * 100));
              setKeypad(null);
              setKeypadFor(null);
            }}
            onClose={() => {
              setKeypad(null);
              setKeypadFor(null);
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="pf">
      {/*
        One header line, not three. The branch sits under the title as its second line — where you are, then
        which counter you are at — so the whole of the screen's chrome costs ~50px instead of the 100px that
        a title row, a branch row and the gap between them used to.

        The step dots went with that row. They marked 1 of 3 on a flow whose every screen already says what
        it is ("Record payment", "How did they pay?", "₹600 received") and whose button says what comes next,
        so they were the one thing on the line that no owner needed.
      */}
      {productsOnly ? (
        <>
          {hideHead ? null : (
            <header className="pf-head">
              <button type="button" className="pf-back" aria-label={nv.back} onClick={leave}>
                <IconArrowLeft />
              </button>
              <span className="pf-head-stack">
                <h1 className="pf-title">{heading ?? t('sellTitle', { product: nouns.product })}</h1>
                <HeaderBranchPicker variant="line" />
              </span>
              <span className="pf-head-gap" aria-hidden="true" />
            </header>
          )}
          {scanNote ? <div role="status" className="pf-error">{scanNote}</div> : null}
        {quickStrip}
          {/* Jira GRW-785 — on a phone the bill is behind a tap: every expiry message is said here, by the tiles. */}
          {expiryBlock(true)}
          {addingBanner}
          {queuedBanner ? (
            <div className="pos-charge-queued" role="status">
              <span className="pos-charge-queued-check" aria-hidden="true">
                <IconCheck />
              </span>
              <span className="pos-charge-queued-text">
                {queuedBanner.tokenNo !== null
                  ? t(qk('desk.sentToQueueBannerWithToken'), {
                      token: nv.token(queuedBanner.tokenNo),
                      amount: money(queuedBanner.amountMinor),
                    })
                  : t(qk('desk.pendingDoneTitle'), { amount: money(queuedBanner.amountMinor) })}
              </span>
              <button
                type="button"
                className="pos-charge-queued-link"
                onClick={() => {
                  setQueuedBanner(null);
                  if (onOpenQueue) onOpenQueue();
                  else router.push('/pos?mode=queue');
                }}
              >
                {t(qk('desk.viewInQueue'))}
              </button>
              <button
                type="button"
                className="pos-charge-queued-close"
                aria-label={nv.close}
                onClick={() => setQueuedBanner(null)}
              >
                <IconClose />
              </button>
            </div>
          ) : null}
          {offlineBar}
          {queuedPrint}
        </>
      ) : (
        <header className="pf-head">
          <button type="button" className="pf-back" aria-label={nv.back} onClick={leave}>
            <IconArrowLeft />
          </button>
          <span className="pf-head-stack">
            <h1 className="pf-title">{t('whatTitle')}</h1>
            {token || carryBranch ? (
              branchName ? <span className="pf-at">{t('at', { branch: branchName })}</span> : null
            ) : (
              <HeaderBranchPicker variant="line" />
            )}
          </span>
          {/* The ☰ that used to live here was the way to the full form: an icon that looked like a menu, did
              something else, and had no way back. The labelled switch takes its corner. */}
          {/* QA Q2b (Jira GRW-806) — not on a booking's bill: a booking is settled on this screen at every width (owner, 2026-10-11), and the
              one-page form writes a counter sale beside it, so Full could only be the same screen under another name. At a desk it is hidden
              too (CSS), as the one-page form's is: 861–1100px has no three-tap walk-in screen to come back to. */}
          {visit || visitGone ? null : <FormModeSwitch now="simple" simpleHref={simpleForm} advancedHref={fullForm} />}
        </header>
      )}
      {waitingGone ? (
        <div role="alert" className="pf-error">
          {nv.tokenGone}
        </div>
      ) : null}
      {/*
        The booking named in the address is not settleable — paid on another phone, moved, cancelled. Said
        here for the same reason a stale token is (Jira GRW-403): the screen that follows looks like an
        ordinary sale, and the money would go in a second time against nothing.
      */}
      {bookingGone ? (
        <div role="alert" className="pf-error">
          {nv.visitGone}
        </div>
      ) : null}
      {heldStrip}
      {discardDialog}
      {twinDialog}
      {shopDialogs}
      {addingTo ? null : typesHere ? (
        <>
          {typeRow}
          {atTable ? tableStrip : orderHead}
        </>
      ) : (
        fromRow
      )}
      {addingTo ? null : who}
      {productsOnly ? null : stylists}

      {/*
        The whole menu, under the two rows that name people and above the tiles it searches (owner, 2026-10-10).
        It was a "More…" tile at the END of the grid — eight photos away from the eye, and only reachable by
        scrolling past everything it exists to shortcut. A bar reads as "type what you are looking for"; the
        tiles below it stay the fast path for what is sold all day.
      */}
      {productsOnly && products.length > 0 ? (
        <>
          <div className="pf-row" role="group" aria-label={t(counted ? 'desk.products' : 'desk.menu')}>
            <span className="pf-row-label">{t(counted ? 'desk.products' : 'desk.menu')}</span>
            <div className="pf-who-bar">
              <button type="button" className="pf-who-search pf-find-service" onClick={() => setMenuOpen(true)}>
                <IconSearch />
                <span className="pf-who-search-text">{t(counted ? 'desk.searchProducts' : 'desk.searchDishes', { count: products.length })}</span>
              </button>
              {/* Owner, 2026-11-30 — the phone's camera scans onto the bill exactly as a USB scanner does (onScans). A
                  kitchen's dishes carry no codes, so its slot stays empty. */}
              {counted ? (
                <ScanBarcodeButton
                  className="pf-who-add pf-who-scan"
                  keepOpen
                  status={cameraStatus}
                  onOpen={() => setCameraLast(null)}
                  closeN={cameraCloseN}
                  onScan={cameraScan}
                />
              ) : (
                <span className="pf-who-add pf-who-gap" aria-hidden="true" />
              )}
            </div>
          </div>
          {sellableCategories.length > 0 ? (
            <div className="pf-chips">
              <button
                type="button"
                className={`pf-chip ${productCategory === ALL_CATEGORIES ? 'pf-chip-on' : ''}`}
                aria-pressed={productCategory === ALL_CATEGORIES}
                onClick={() => setProductCategory(ALL_CATEGORIES)}
              >
                {t(counted ? 'allCategories' : 'allDishes')}
              </button>
              {sellableCategories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`pf-chip ${productCategory === c.id ? 'pf-chip-on' : ''}`}
                  aria-pressed={productCategory === c.id}
                  onClick={() => setProductCategory(c.id)}
                >
                  {c.name}
                </button>
              ))}
              {noneCount > 0 ? (
                <button
                  type="button"
                  className={`pf-chip ${productCategory === NO_CATEGORY ? 'pf-chip-on' : ''}`}
                  aria-pressed={productCategory === NO_CATEGORY}
                  onClick={() => setProductCategory(NO_CATEGORY)}
                >
                  {t('noCategory')}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {/* Owner, 2026-10-19 — Sell product sells from the shelf: no Services row, which only searched the same products again. */}
      {!productsOnly && services && (services.length > TILES || products.length > 0 || offers.length > 0) ? (
        /*
          A labelled row like Who? and Stylist above it, so the screen reads as three questions down one column
          rather than two questions and a loose bar. The empty span holds the width the + takes on the Who? row,
          which is what makes the two search bars the same box and not two boxes of different lengths.
        */
        <div className="pf-row" role="group" aria-label={t('services')}>
          <span className="pf-row-label">{t('services')}</span>
          <div className="pf-who-bar">
            <button
              type="button"
              className="pf-who-search pf-find-service"
              onClick={() => {
                setMenuKind(undefined);
                setMenuOpen(true);
              }}
            >
              <IconSearch />
              <span className="pf-who-search-text">{t('searchCount')}</span>
            </button>
            <span className="pf-who-add pf-who-gap" aria-hidden="true" />
          </div>
        </div>
      ) : null}
      {/*
        Jira GRW-805 (round 4, Q1 — AC-4, "344px first") — a salon's products on the same bill, one row under the services: at 344px the
        Products chip sat past the kinds of service, off the edge, and the desk never found it. Online and offline alike (the copy's shelf).
      */}
      {!productsOnly && services && products.length > 0 ? (
        <div className="pf-row" role="group" aria-label={productsWord}>
          <span className="pf-row-label">{productsWord}</span>
          <div className="pf-who-bar">
            <button
              type="button"
              className="pf-who-search pf-find-service pf-find-product"
              onClick={() => {
                setMenuKind('products');
                setMenuOpen(true);
              }}
            >
              <IconSearch />
              <span className="pf-who-search-text">{t('searchNoun', { noun: nounInSentence(productsWord) })}</span>
            </button>
            <span className="pf-who-add pf-who-gap" aria-hidden="true" />
          </div>
        </div>
      ) : null}

      {productsOnly ? (
        badService ? (
          <p className="pf-miss pf-miss-wide" role="alert">
            {t('pickProduct')}
          </p>
        ) : null
      ) : (
        <>
          {badService ? (
            <p className="pf-miss pf-miss-wide" role="alert">
              {lines.length > 0 ? t('needService') : t('pickOne')}
            </p>
          ) : null}
        </>
      )}
      {productsOnly ? (
        !productsLoaded ? (
          <div className="pf-tiles" aria-busy="true">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="pf-tile pf-tile-wait" />
            ))}
          </div>
        ) : phoneProducts.length === 0 ? (
          <div className="empty">
            {products.length === 0 ? t(counted ? 'desk.noProducts' : 'desk.noDishes') : t(counted ? 'desk.noProductMatch' : 'desk.noDishMatch')}
          </div>
        ) : (
          <div className="pf-tiles">
            {phoneProducts.map((p) => {
              const count = productCountOf(p.id);
              const price = Number(p.priceMinor ?? 0);
              return (
                <div key={p.id} className={`pf-tile ${count > 0 ? 'pf-tile-on' : ''}`}>
                  <button
                    type="button"
                    className="pf-tile-tap"
                    aria-label={t('tileA11y', { name: p.name, price: money(price) })}
                    aria-pressed={count > 0}
                    onClick={() => addProduct(p)}
                    disabled={full && count === 0}
                  >
                    <ProductPhoto className="pf-tile-photo" product={p} />
                    <span className="pf-tile-name" title={p.name}>{p.name}</span>
                    <span className="pf-tile-price">
                      {money(price)}
                      {/* How many are left is a count; a kitchen's tile is the dish and its price, and nothing else. */}
                      {counted ? (
                        <span className={`pf-tile-mins ${p.stock <= 0 ? 'pf-tile-out' : ''}`}>
                          {p.stock <= 0 && !offlineNow ? t('outOfStock') : t('left', { n: leftToSell(p, null, (k) => sellAnyway.has(k)) })}
                          {/* Jira GRW-804 (FR-2) — "0 left (as of 9:10 am)": the count is the till's own while there is no internet. */}
                          {offlineNow && p.stock <= 0 && asOfWords ? <span className="pf-tile-asof">{t('asOf', { time: asOfWords })}</span> : null}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {count > 0 && hasSizes(p) ? (
                    // Jira GRW-599 — which size to take off is chosen in the size sheet; the tile only says how many are on the bill.
                    <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                      <span className="pf-qty-n">{count}</span>
                    </span>
                  ) : count > 0 ? (
                    <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneLess', { name: p.name })} onClick={() => oneLess(`p:${p.id}`)}>
                        <IconMinus />
                      </button>
                      <span className="pf-qty-n" aria-live="polite">
                        {count}
                      </span>
                      <button type="button" className="pf-qty-btn" aria-label={t('oneMore', { name: p.name })} onClick={() => addProduct(p)} aria-disabled={full || undefined}>
                        <IconPlus />
                      </button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      ) : services === null ? (
        <div className="pf-tiles" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="pf-tile pf-tile-wait" />
          ))}
        </div>
      ) : services.length === 0 ? (
        <div className="empty" role={servicesMissing ? 'alert' : undefined}>{servicesMissing ? t('offline.servicesMissing') : nv.noServicesYet}</div>
      ) : (
        <div className="pf-tiles">
          {tiles!.map((s) => {
            const count = countOf(s.id);
            return (
              <div key={s.id} className={`pf-tile ${count > 0 ? 'pf-tile-on' : ''}`}>
                <button
                  type="button"
                  className="pf-tile-tap"
                  aria-label={t('tileA11y', { name: s.name, price: money(Number(s.priceMinor ?? 0)) })}
                  aria-pressed={count > 0}
                  onClick={() => addOne(s)}
                  disabled={full && count === 0}
                >
                  <ServicePhoto className="pf-tile-photo" service={s} />
                  <span className="pf-tile-name" title={s.name}>{s.name}</span>
                  <span className="pf-tile-price">{money(Number(s.priceMinor ?? 0))}</span>
                </button>
                {count > 0 ? (
                  /*
                    Owner, 2026-10-10 — a − with no + taught nothing: the only way to a second haircut was to
                    tap the photo again and hope. − 2 + says outright that the number can go either way, the
                    same three-part control the full form uses (GRW-… "qty on bill"), at 44px a side.
                  */
                  <span className="pf-tile-qty" role="group" aria-label={t('onBill', { count })}>
                    <button type="button" className="pf-qty-btn" aria-label={t('oneLess', { name: s.name })} onClick={() => oneLess(s.id)}>
                      <IconMinus />
                    </button>
                    <span className="pf-qty-n" aria-live="polite">
                      {count}
                    </span>
                    <button type="button" className="pf-qty-btn" aria-label={t('oneMore', { name: s.name })} onClick={() => addOne(s)} aria-disabled={full || undefined}>
                      <IconPlus />
                    </button>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {full ? (
        <div role="alert" className="pf-error">
          {nv.billFull(MAX_LINES)}
        </div>
      ) : null}
      {carryNote ? (
        <p role="status" className="pf-error pf-left-off">
          {carryNote}
        </p>
      ) : null}
      {addedNote ? (
        <p role="status" className="pf-added">
          {addedNote}
        </p>
      ) : null}
      {sameLost ? (
        <p role="alert" className="pf-error">
          {tb('sameLost')}
        </p>
      ) : null}
      {sameStuck ? (
        <p role="alert" className="pf-error">
          {tb('sameStuck')}
        </p>
      ) : null}

      {/*
        Round 4 of GRW-805 — with no internet the visit goes on the stylist lit above, and at 344px that chip can be past the edge of its
        row (the phone's last answer is lit on the next bill). Said by the total, where the money is taken: who it goes on, or nobody.
      */}
      {diaryUnknown && lines.some((l) => !l.product) ? (
        <p className="pf-diary-note pf-offline-who" aria-live="polite">
          {stylistId ? t('offline.goesOn', { name: shownProviders.find((p) => p.id === stylistId)?.displayName ?? '' }) : t('offline.goesOnNobody', { noun: nounInSentence(pickNoun(locale, providerNoun, tNouns('staff'))) })}
        </p>
      ) : null}
      <div className="pf-tray">
        {/*
          Two rows, not two columns: the label spans the width and the figure sits BESIDE the button, so the two
          things the eye compares share a centre line. Centring a button against a label-plus-figure block put
          ₹450 twelve pixels below Next, which reads as crooked even though the block itself was centred.
        */}
        {/*
          The whole strip opens the bill, not the two words at the end of it (owner, 2026-10-10).
          "View details" as a link inside a line of 14px text was a 23px-tall target sitting 2px above the total
          figure — a thumb aimed at one hit the other. One 44px button across the row is a target nobody can miss,
          and it reads the same.
        */}
        {lines.length > 0 ? (
          <button type="button" className="pf-total-label pf-total-label-tap" onClick={() => setBillOpen(true)}>
            <span className="pf-total-words">
              {t('onBill', { count: itemsOnBill(lines) })}
              {/* QA, 2026-12-29 — the figure below is the amount to be taken, the GST added on top in it; while it is asked, GST is still to come. */}
              {offersHere && billOffers.taxOnTopLast ? ` · ${t(taxOnTopNow ? 'withGst' : 'plusGst')}` : ''}
              {override !== null && override !== listMinor ? ` · ${t('billAddsUp', { amount: money(listMinor) })}` : ''}
              {/* A no-break space after the dot: a plain one sits at the end of an inline box and collapses away. */}
              {' · '}
            </span>
            <span className="pf-view-bill">{t('viewDetails')}</span>
          </button>
        ) : (
          <span className="pf-total-label">{t('total')}</span>
        )}
        <button
          type="button"
          className="pf-total"
          aria-label={t('changeTotal')}
          onClick={() => setKeypad(rupeesText(dueMinor))}
          disabled={lines.length === 0}
        >
          <strong className="pf-total-figure">{money(dueMinor)}</strong>
        </button>
        {/* Blind QA (F3) — a phone had no Hold at all (F9 only, which a phone has not got): here, beside Next, as the wide till's is beside Clear all. */}
        {productsOnly && !addingTo && lines.length > 0 ? (
          <button type="button" className="pf-tray-hold" onClick={() => void holdBill()} disabled={saving !== null}>
            {t('desk.holdBill')}
          </button>
        ) : null}
        {/*
          Two things stop Next, and each says which (owner, 2026-10-10). `aria-disabled` rather than `disabled`:
          a button that cannot answer teaches nothing, and "nothing happened" is the worst state on this screen.
          Missing a client opens the sheet as well as saying so — the complaint and the fix in one tap.
        */}
        {addingTo ? (
          <button type="button" className="btn pf-go" onClick={() => void addToOrder()} disabled={addingBusy} aria-busy={addingBusy}>
            {addingBusy ? t('desk.addingBusy') : t('desk.addToOrderShort', { token: addingTo.tokenLabel })}
          </button>
        ) : (
          <button type="button" className="btn pf-go" onClick={onNext} aria-disabled={!(canGoOn || ((guestOptional || walkInSale) && hasService))}>
            {/* An app's order is saved by this tap (nothing to collect), so it says so. */}
            {fromApp ? t('from.completeShort') : t('next')}
          </button>
        )}
      </div>
      {errorBox(true)}

      {whoOpen ? (
        <ClientSheet
          location={location}
          nameStaysOnBill={guestOptional}
          numberAloneSaves={numberAlone}
          startAdding={whoOpen === 'add'}
          prefill={bookCheck}
          onPick={(c) => {
            // No id means a name and nothing else: there is no client row yet, and the sale is what writes it.
            setClient(c.id === null ? { kind: 'named', name: c.name ?? '', phone: c.waPhone } : { kind: 'existing', id: c.id, name: c.name, phone: c.waPhone });
            closeWho();
          }}
          onClose={closeWho}
          {...(guestOptional || walkInSale ? { onNobody: () => { setClient({ kind: 'none' }); closeWho(); } } : {})}
        />
      ) : null}
      {discountSheet}
      {billOpen && lines.length > 0 ? (
        <BillCard
          offLabel={offPct !== null ? t('discount.billOffPct', { pct: offPct }) : undefined}
          lines={lines}
          listMinor={listMinor}
          totalMinor={totalMinor}
          dueMinor={taxOnTopNow ? dueMinor : undefined}
          onLess={(serviceId) => {
            oneLess(serviceId);
            if (lines.length === 1) setBillOpen(false);
          }}
          onPrice={openRowKeypad}
          onClose={() => setBillOpen(false)}
          noteFor={noteOnLine}
        />
      ) : null}
      {choosing !== null && products.some((p) => p.id === choosing) ? (
        <ChoiceSheet
          product={products.find((p) => p.id === choosing)!}
          groups={groupsOf(choosing)}
          onAdd={(choice, qty) => addChoice(products.find((p) => p.id === choosing)!, choice, qty)}
          onClose={() => setChoosing(null)}
        />
      ) : null}
      {sizing !== null && products.some((p) => p.id === sizing) ? (
        <SizeSheet
          counted={counted}
          asOf={offlineNow ? asOfWords || null : null}
          product={products.find((p) => p.id === sizing)!}
          onBill={(variantId) => productCountOf(sizing, variantId)}
          full={full}
          onAdd={(size) => addProduct(products.find((p) => p.id === sizing)!, size)}
          onLess={(size) => oneLess(productLineKey(sizing, size.id))}
          onClose={() => setSizing(null)}
        />
      ) : null}
      {menuOpen && (services || productsOnly) ? (
        <ServiceSheet
          services={services ?? []}
          counts={new Map((services ?? []).map((s) => [s.id, countOf(s.id)]))}
          onPick={(s) => {
            addOne(s);
            setMenuOpen(false);
          }}
          products={products}
          productCounts={new Map(products.map((p) => [p.id, productCountOf(p.id)]))}
          onPickProduct={(p, size) => {
            addSaying(p, size);
            setMenuOpen(false);
            setSearchSeed(null);
          }}
          onClose={() => {
            setMenuOpen(false);
            setSearchSeed(null);
          }}
          packageCountOf={packageCountOf}
          onLessPackage={oneLessPackage}
          initialKind={productsOnly ? 'products' : menuKind}
          productsOnly={productsOnly}
          initialTerm={searchSeed?.text ?? ''}
        />
      ) : null}
      {keypad !== null ? (
        <Keypad
          title={keypadFor ? t(keypadFor.one ? 'desk.priceForOne' : 'desk.priceFor', { name: keypadFor.name }) : t('keypadTitle')}
          value={keypad}
            paise={Boolean(fromApp)}
          hint={keypadFor ? t('listPrice', { amount: money(keypadFor.list) }) : t('billAddsUp', { amount: money(listMinor) })}
          onChange={setKeypad}
          onDone={() => {
            const rupees = Number(keypad);
            const ok = Number.isFinite(rupees) && keypad !== '';
            if (keypadFor) {
              if (ok) setRowPrice(keypadFor.key, Math.round(rupees * 100));
            } else if (ok) takeTotal(Math.round(rupees * 100));
            setKeypad(null);
            setKeypadFor(null);
          }}
          onClose={() => {
            setKeypad(null);
            setKeypadFor(null);
          }}
        />
      ) : null}
    </div>
  );
}
