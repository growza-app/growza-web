'use client';
/**
 * A UUID for one attempt at recording a visit. Jira GRW-204.
 *
 * `crypto.randomUUID()` requires a SECURE CONTEXT, and the dev box is reached
 * over plain http on a LAN — where it is `undefined` in Chrome and Safari. So
 * the fallback is not theoretical; it is the path taken every time anybody
 * tests this from a phone on the office wifi.
 *
 * Built as 32 hex characters formatted 8-4-4-4-12, because the server validates
 * the shape (`uuidish`) and the column is a Postgres `uuid`. A first draft
 * concatenated `Date.now().toString(16)` into the first group, which is eleven
 * characters, not eight — a string that looks like a UUID at a glance and is
 * rejected by the cast.
 *
 * Not cryptographic, and does not need to be: this value only has to be unique
 * within one tenant for the few seconds between a request and its retry.
 */
function newAttemptKey(): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

import { lostAfter, noAnswer, type LostSend } from '../lib/offline-till';
import { changedWords } from '../lib/sent-again';
import { useSalesMenu } from '../lib/use-sales-menu';
import Link from '../../shared/AppLink';
import { copyForTill } from '../lib/till-copy';
import { carriedLines, carryToTill, dropCarry } from '../lib/till-carry';
import { readBookings } from '../lib/till-copy';
import { clockWords, paidHere, readDayList, sameVisitAs, type DayListRead, type DayVisit } from '../lib/till-bookings';
import { useOfflineOrders } from '../lib/offline-till';
import { SameVisitDialog } from './SameVisitDialog';
import { keepForBooking, SAME_VISIT_PARAM } from '../lib/same-visit-carry';
import { nounInSentence, pickNoun } from '../lib/nouns';
import { useNewVisitCopy } from '../lib/use-copy';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate, formatDateWithWeekday } from '../lib/format';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  api,
  ApiError,
  BookingConflictError,
  formatMoney,
  type AvailabilityResponse,
  type ChairNow,
  type Customer,
  type VisitRewards,
  type Offer,
  type PaymentMode,
  type Provider,
  type QueueEntry,
  type Service,
} from '../lib/api';
import { RedeemRow } from './RedeemRow';
import { useRewardQuote } from '../lib/use-reward-quote';
import { asMinor, matchItems, MIN_CHARS } from '../lib/service-match';
import { extraSuggestions } from '../lib/service-suggest';
import { useServiceSuggestions } from '../lib/useServiceSuggestions';
import { useLabel } from './LabelsProvider';
import { LargeAmountDeclined, useLargeAmountGuard } from './LargeAmountConfirm';
import { useBranch } from './BranchProvider';
import { useAreas, useSession } from './SessionProvider';
import { canSee, type MemberRole } from '../lib/nav-policy';
import { PhoneField } from './PhoneField';
import { deletedCustomer, type RefusedNumber } from '../lib/deleted-customer';
import { RestoreCustomer } from './RestoreCustomer';
import { FormModeSwitch } from '../appointments/new/FormModeSwitch';
import { BookAgainCard, type BookAgainPlan } from './BookAgainCard';
import type { FreeTime } from '../lib/book-again';
import { fromStoredPhone, toStoredPhone } from '../lib/phone';
import { usePhoneProblem } from '../lib/use-phone-problem';
import { PAYMENT_MODES } from '../lib/payment-modes';
import { Pagination } from './Pagination';
import { PackageDetails } from './PackageDetails';
import { fixVisitHref, payVisitHref } from '../lib/pay-token';
import { ServiceSheet } from './ServiceSheet';
import { DeskServiceGrid } from '../appointments/new/DeskServiceGrid';
import { BillRows, itemsOnBill, type BillLine } from '../appointments/new/BillCard';
import { spread } from '../appointments/new/row-price';
import { autoFocusField, useAutoFocusField } from '../../shared/a11y/soft-keyboard';
import { ReceiptShare } from './ReceiptShare';
import { PaymentDone } from './PaymentDone';
import { confirmRows, receiptRows, type ReceiptRow } from '../lib/receipt-text';
import { thankYouFrom } from '../lib/social-links';
import {
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconMapPin,
  IconScissors,
  IconMinus,
  IconPayCard,
  IconPayCash,
  IconPayOther,
  IconPayUpi,
  IconPlus,
  IconSearch,
  IconUser,
} from './icons';
import { ServicePhoto } from './ServicePhoto';
import { servicePhotoUrl } from '../lib/service-photos';
import { useDialog } from '../../shared/a11y/useDialog';
import { useNoProvider } from '../lib/use-no-provider';
import { SEARCH_DEBOUNCE_MS, SEARCH_MIN_CHARS } from '../lib/search-tuning';
import { billGoesByNumber, billNumberWithin, tokenOnBill } from '../lib/bill-number';
import { SearchClear } from './SearchClear';
import { nameOrNumber, numberBeside, realName } from '../lib/name-or-number';

/**
 * Jira GRW-199 · GRW-219 — the walk-in sheet: client first, then the booking.
 *
 * The FAB's "Walk-in now" used to open the free-times grid, on the argument
 * that a walk-in is a booking that starts now. That screen cannot book "now"
 * (the availability engine clamps every start to `now + 60min`) and refuses
 * outright when the chairs are full — which is the exact moment a walk-in flow
 * is for.
 *
 * The order of the two stages is the whole design. A salon running
 * first-come-first-serve does not need a calendar; it needs to know WHO this
 * is, because the client record is the product.
 *
 * ## A name is required and a phone is not
 *
 * The inverse of what the booking API has always asked for, and the right way
 * round for a room with a person standing in it. The salon always has something
 * to call them; it frequently has no number. A record with a number and no name
 * is a row nobody can recognise — and a mandatory phone field just produces
 * 9999999999, which collides, so every anonymous walk-in merges into one
 * fictional client.
 */

/** Only digits and the marks a number is written with, and at least one digit: what a phone number looks like as it is typed. */
export function isNumberLike(value: string): boolean {
  return /^[+\d\s()-]+$/.test(value) && /\d/.test(value);
}

function digitsOf(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

/** A picked service or combo leg, in the order it will happen. */
export interface PickedItem {
  serviceId: string;
  name: string;
  durationMin: number;
  priceMinor: string | null;
  /**
   * Jira GRW-290 — Record payment only: what they paid for this line, as typed
   * (rupees). Prefilled from the price, or the line's share of a combo price.
   */
  paidRupees?: string;
  /**
   * QA 2026-12-29 (F6) — Record payment only: this line is a service of one more package on the bill, beside the first (`offerId`).
   * `key` — one per package on the bill. `typed` — the amount for the whole package, as typed.
   */
  pkg?: { id: string; key: string; title: string; priceMinor: string; typed: string };
}

/** Rupees as typed → minor units, or null when it is not a usable amount (BR-02: 0 is fine, blank or negative is not). */
export function rupeesToMinor(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/**
 * A combo's fixed price spread over its lines by each line's list price, the
 * remainder on the last line with a price so the shares always sum to the combo price —
 * the till's own `spread`, and the same rule CheckoutSheet's `splitComboDefaults` uses for a booked combo.
 */
export function splitComboRupees(items: PickedItem[], comboPriceMinor: string | null): string[] {
  const list = items.map((i) => Number(i.priceMinor ?? 0));
  if (!comboPriceMinor) return list.map((m) => String(m / 100));
  return spread(list.map((priceMinor) => ({ priceMinor })), Number(comboPriceMinor)).map((share) => String(share / 100));
}

/** Total minutes of a chosen list — what "starts now" runs until. */
export function totalMinutes(items: PickedItem[]): number {
  return items.reduce((sum, i) => sum + i.durationMin, 0);
}

/** Sum of list prices, or the combo's fixed price when one is in play; and what is `beside` it (QA 2026-12-29, F3: a ₹500 Manicure was left out). */
export function totalMinor(items: PickedItem[], comboPriceMinor: string | null, beside: PickedItem[] = []): string {
  const list = (of: PickedItem[]) => of.reduce((sum, i) => sum + Number(i.priceMinor ?? 0), 0);
  return String((comboPriceMinor ? Number(comboPriceMinor) : list(items)) + list(beside));
}

/**
 * The lines one more package puts on the bill (Record payment). Review, 2026-12-29 — an offer with no price of its own is its services as
 * plain lines: checkout refuses such an offer on an extra, and by then the visit is saved and its lines are locked.
 */
export function packageLines(items: PickedItem[], offer: Pick<Offer, 'id' | 'title' | 'comboPriceMinor'>, key: string): PickedItem[] {
  const priceMinor = offer.comboPriceMinor;
  const shares = splitComboRupees(items, priceMinor);
  const pkg = priceMinor ? { id: offer.id, key, title: offer.title, priceMinor, typed: String(Number(priceMinor) / 100) } : null;
  return items.map((item, i) => ({ ...item, paidRupees: shares[i], ...(pkg ? { pkg } : {}) }));
}

/** An offer with no price is taken off: one of each of its services goes, the one added last first. Its lines are plain, among the others. */
export function withoutOffer(lines: PickedItem[], serviceIds: string[]): PickedItem[] {
  const left = [...lines];
  for (const id of serviceIds) {
    const at = left.map((x) => x.serviceId).lastIndexOf(id);
    if (at >= 0) left.splice(at, 1);
  }
  return left;
}

/** The packages beside the first one, each a row of its own. */
export function packagesBeside(extras: PickedItem[]): Array<NonNullable<PickedItem['pkg']> & { legs: PickedItem[] }> {
  const rows = new Map<string, NonNullable<PickedItem['pkg']> & { legs: PickedItem[] }>();
  for (const x of extras) if (x.pkg) rows.set(x.pkg.key, { ...x.pkg, legs: [...(rows.get(x.pkg.key)?.legs ?? []), x] });
  return [...rows.values()];
}

/** One amount for the whole of such a package, shared over its services as the first one's is; blank or not a number: none. */
export function withPackageAmount(extras: PickedItem[], key: string, typed: string): PickedItem[] {
  const minor = rupeesToMinor(typed);
  const shares = minor === null ? [] : splitComboRupees(extras.filter((x) => x.pkg?.key === key), String(minor));
  let at = 0;
  return extras.map((x) => (x.pkg?.key === key ? { ...x, paidRupees: shares[at++] ?? '', pkg: { ...x.pkg, typed } } : x));
}

/** The first package was taken off: the next one takes its place. Null when there is none. */
export function nextPackage(extras: PickedItem[]) {
  const pkg = extras.find((x) => x.pkg)?.pkg;
  if (!pkg) return null;
  const legs = extras.filter((x) => x.pkg?.key === pkg.key).map((x): PickedItem => ({ ...x, pkg: undefined }));
  return { pkg, legs, rest: extras.filter((x) => x.pkg?.key !== pkg.key) };
}

/** Jira GRW-524 — the stylist dropdown's two values that are not a stylist's id. */
const WI_WHOEVER = '__whoever__';
const WI_NO_STYLIST = '__none__';
/** The icon above each way of paying — the design's four tiles. Keyed by the mode the API stores. */
const PAY_ICONS: Record<string, ReactNode> = {
  cash: <IconPayCash />,
  card: <IconPayCard />,
  upi: <IconPayUpi />,
  other: <IconPayOther />,
};

/**
 * Record payment's menu, rows per page. Three rows are 184px and the pager under them 54px. Measured at 375×667,
 * the shortest phone this ships to, the form above the list ends at 382px and the tray starts at 516px, so two
 * rows show above the tray and the pager is a ~100px scroll away; from about 780px tall the whole page is on
 * screen. What matters is that it is bounded: three rows and a pager, never a list as long as the menu.
 */
const SERVICES_PER_PAGE = 3;
/**
 * Jira GRW-805 (round 4, Q9) — from 860px tall (the CSS's own height breakpoint; a Galaxy Z Fold closed is 344×882) four rows and the
 * pager end above the tray (382px of form, 4 × 61px, a 54px pager: 681px, the tray from ~710px), so fifty-four services are fourteen pages
 * and not eighteen. A fifth row would put the pager under the tray. Shorter screens keep three.
 */
const SERVICES_PER_TALL_PAGE = 4;
/** The most lines one sale may carry — `POST /api/v1/counter-sales` takes 1–12, so + stops there. */
const BILL_MAX_LINES = 30;
/** Up to this many people, Record payment shows them as a row of names; more, and it keeps the dropdown. */
const STYLIST_CHIPS_MAX = 6;
/** The chip that lists the Packages tab's packages rather than one kind of service. Not a category name anyone can type. */
const PACKAGES_CHIP = '\u0000packages';

/**
 * A bill line's name, numbered when the same service is on the bill more than once — "Haircut (2/3)" — so three
 * lines that each take an amount can be told apart (a child's cut may cost less than the parent's).
 */
function numberedName(list: { serviceId: string; name: string; pkg?: unknown }[], i: number): string {
  const item = list[i]!;
  const same = list.filter((x) => x.serviceId === item.serviceId && !x.pkg).length;
  if (same < 2) return item.name;
  const nth = list.slice(0, i + 1).filter((x) => x.serviceId === item.serviceId && !x.pkg).length;
  return `${item.name} (${nth}/${same})`;
}

type PickedClient =
  /** Jira GRW-392 — `locationId`: the branch this client belongs to, which is where their visit is. */
  /** `guestOnFile` — they have a number, and this login is not sent it (review, 2026-12-29). */
  | { kind: 'existing'; id: string; name: string | null; phone: string | null; locationId?: string; guestOnFile?: boolean }
  | { kind: 'new'; name: string; phone: string };

type Stage =
  /** Jira GRW-514 — find them, or add them: one screen (there was a separate `newClient` step). */
  | { step: 'client' }
  | { step: 'details'; client: PickedClient }
  /** `later` only — which day and which slot. A walk-in's answer is "now". */
  | { step: 'when'; client: PickedClient }
  | { step: 'saving'; client: PickedClient }
  /**
   * `confirm` is the message for this client, built HERE rather than at render (owner, 2026-10-07), for the
   * same reason the bill is: the page refreshes after a save and the state the message is made of moves.
   * Null for a visit starting now — there is nothing to tell somebody already in the chair.
   */
  | { step: 'done'; client: PickedClient; result: WalkInDone; confirm: ReceiptRow[] | null }
  /** Jira GRW-222 — waiting in the queue; no stylist and no visit yet. */
  | { step: 'queued'; client: PickedClient; tokenNo: number | null; confirm: ReceiptRow[] | null }
  /** `changed`: this form's bill was sent before and changed since; only a new one can be taken. */
  | { step: 'error'; client: PickedClient; message: string; changed?: boolean }
  /** Jira GRW-290 — Record payment settled in one go. */
  | {
      step: 'paid';
      client: PickedClient;
      result: WalkInDone;
      totalMinor: number;
      mode: PaymentMode;
      /** Jira GRW-648 — what this bill did to the client's points: spent, earned, and what is left. */
      rewards: VisitRewards | null;
      /** The WhatsApp bill, built once as the payment landed: the page refreshes after it, and the token goes with it. */
      bill: ReceiptRow[];
      /** Owner, 2026-12-02 — a shop's bill number, asked for as the payment lands (billGoesByNumber). Null elsewhere. */
      billNo?: string | null;
    };

interface WalkInDone {
  appointmentId: string;
  customerId: string;
  /** Jira GRW-403 — the token this visit is: the one it was paid from, or the branch's next number. */
  tokenNo?: number | null;
  /** Every leg, in running order — the whole visit is settled in one checkout. */
  legIds: string[];
  /** Jira GRW-293 — null for a visit recorded with no stylist. */
  schedulableId: string | null;
  startAt: string;
  overlapping: boolean;
  /** Jira GRW-676 (SAL-05) — a booking this client already had at the time just booked, when there is one. */
  clientAlsoBooked?: { startAt: string; staffName: string | null };
}

function clientName(client: PickedClient): string {
  return nameOrNumber(client.name, client.phone, '');
}

/**
 * `now` records a visit that is happening; `later` reserves a future slot.
 *
 * One sheet rather than two, because the first two questions — who is this, and
 * what are they having — are identical, and duplicating a searchable client
 * picker is how two screens start drifting apart. Only the last question and
 * the write path differ, and both differ for a stated reason: a walk-in is a
 * RECORD and never refuses, an advance booking is a RESERVATION and must.
 */
export type VisitMode = 'now' | 'later';

/**
 * `payment` is "Record payment" on Home: the same walk-in steps — who, what,
 * which stylist — for a visit that has already happened, so it ends in the
 * till rather than in a started visit. It is always a walk-in (money is never
 * taken for a future slot), so the phone stays optional: a client who will not
 * give a number must not stop the money being recorded.
 */
export type VisitPurpose = 'visit' | 'payment';

/** Jira GRW-403 — who a token was issued for, as the client this sheet records a visit for. */
function clientOfToken(token: QueueEntry): PickedClient {
  return token.customerId
    ? { kind: 'existing', id: token.customerId, name: token.customerNumber || token.guestOnFile ? null : token.customerName, phone: token.customerPhone, locationId: token.locationId, ...(token.guestOnFile ? { guestOnFile: true } : {}) }
    : { kind: 'new', name: token.customerName, phone: token.customerPhone ?? '' };
}

/** Review R7-3 — today's list is read again this often while the form stays open with a guest named. */
const DAY_LIST_FRESH_MS = 60_000;

export function NewVisitSheet({
  onClose,
  onAnother,
  timezone,
  mode: initialMode = 'now',
  purpose = 'visit',
  presentation = 'sheet',
  token,
  tokenGone = false,
  desk = false,
}: {
  onClose: () => void;
  /** Next customer on the payment done screen: a fresh form. Without it, Next customer closes like Done. */
  onAnother?: () => void;
  timezone: string;
  mode?: VisitMode;
  purpose?: VisitPurpose;
  /**
   * Jira GRW-403 (epic GRW-283) — Record payment for a token that is still waiting.
   *
   * The client is the token's, so the sheet opens on the services step; whatever the token was issued with is
   * already picked; the branch is the one they wait at. The stylist is who DID the work, or nobody ("No stylist",
   * the default) — "Whoever is free" is not offered, because it reserves a chair and the work is already done.
   * Mark done pays the token (`POST /counter-sales` with `queueEntryId`), which closes it: the board reads Paid.
   */
  token?: QueueEntry;
  /**
   * Paying a token whose link no longer finds it waiting (paid on another phone, or left): the form opens as a plain
   * Record payment with a warning above it, so the money is not taken twice without anyone noticing.
   */
  tokenGone?: boolean;
  /**
   * Jira GRW-297 — `'page'` renders the same stages, the same markup and
   * copy, without the backdrop and the fixed-position bottom-sheet frame:
   * the New Booking route (`/appointments/new`), not a pop-up over it.
   * `onClose` is what a page presentation navigates back with; a sheet
   * unmounts on it as before.
   */
  presentation?: 'sheet' | 'page';
  /**
   * Jira GRW-572 — New booking on a wide desk (≥1101px, decided by `NewBookingClient`): the same form in three
   * panels, as the till is. Who and who-with on the left, the menu as tiles in the middle, what was chosen and
   * when on the right. The same state and the same three writes; nothing here is a second booking form.
   */
  desk?: boolean;
}) {
  const tmin = useTranslations('services');
  const nv = useNewVisitCopy();
  // Jira GRW-480 (S-18c) — "That is a large amount" before a typo is saved as takings.
  const { guard: guardLargeAmount, dialog: largeAmountDialog } = useLargeAmountGuard();
  const locale = useLocale();
  // Jira GRW-363 — the same phrase the row this choice makes carries on Home and in Reports.
  const noProviderWord = useNoProvider();
  /*
   * Jira GRW-519 — the Booking date decides the kind of visit; there are no Walk-in / For later tabs.
   *
   * Left alone it is a walk-in now. Once the owner chooses a date — even today's, which means "later today" —
   * it is a booking for that day. `initialMode` ('later', from a link that asks for one) starts with a date
   * already chosen. Before GRW-519 this was a control of its own (two tabs), which the date made redundant: a
   * receptionist who realises the customer wants Saturday just changes the date.
   */
  const forPayment = purpose === 'payment';
  const [dateChosen, setDateChosen] = useState(!forPayment && initialMode === 'later');
  /**
   * Jira GRW-527 — the Booking time ('HH:mm', or '' for none). Setting one is what makes a booking for TODAY,
   * which the date alone cannot (today is the walk-in): "later today" is a time, "another day" is a date.
   */
  const [timeWanted, setTimeWanted] = useState('');
  const timeWantedRef = useRef('');
  timeWantedRef.current = timeWanted;
  const mode: VisitMode = dateChosen || timeWanted !== '' ? 'later' : 'now';
  const later = mode === 'later';
  /** The New Booking page (not Record payment): every question on one screen, instead of find-them then what-are-they-having. */
  const pageForm = presentation === 'page' && !token;
  /** Record payment on its own routed page — the one-screen till the mock draws, not the New booking form. */
  const payPage = forPayment && presentation === 'page';
  /*
   * New booking's own page, and ONLY it (owner, 2026-10-10).
   *
   * `pageForm` is true on Record payment too, so every gate below has to say `!forPayment` as well or the till
   * loses the menu it was deliberately given. The two screens do different jobs: the till rings up what has
   * already happened and wants its catalogue in front of it; New booking records a decision that has not been
   * made yet, and a catalogue there is 52 services asked of someone who already knows which one they want.
   *
   * What this flag turns off: the browsable menu (kinds, photos, pager), the stylist row, and the Booking date
   * and time pair. Each becomes ONE line saying its answer, which opens the full control. Three questions, each
   * asked once, instead of eleven controls two of which could contradict each other.
   */
  const bookForm = pageForm && !forPayment;
  /** Jira GRW-572 — New booking's own page at a wide desk: the three panels instead of the one column. */
  const deskForm = bookForm && desk;
  /** Which question is open over the form. `null` is the form itself. */
  const [asking, setAsking] = useState<'services' | null>(null);
  /** The desk's bottom bar shows the lines of the bill on demand, so the screen is menu first. */
  const [detailsOpen, setDetailsOpen] = useState(false);
  /**
   * Both routed pages — New booking and Record payment — pick services the same way (owner, 2026-10-07).
   *
   * They had drifted into two pickers over the same catalogue: a photo menu you could browse by kind, paged,
   * tapped on and off; and a text list that appeared only once you had typed a name you were expected to
   * already know. One owner called it out as "a bit different", and it is the same job on both screens — the
   * receptionist taking the booking is the one who rings it up an hour later.
   *
   * A sheet keeps the compact list: it opens over something else, with no room for a menu.
   */
  const onPage = presentation === 'page';
  /**
   * What happens to this visit now: it waits, or it starts (owner, 2026-10-07).
   *
   * A page asks it as chips, in the slot where Record payment asks how they paid, with ONE filled button under
   * them. Two competing buttons was the old shape, and it needed GRW-458's swap — "Start now" moved below the
   * queue when no chair was free, because leading with it offered something the branch could not do, and
   * GRW-456 had to disable it outright at a branch with nobody on. A chip row has no such problem: with no
   * chair free "Waiting" is simply the one already chosen, and "Start now" is still there to be tapped.
   *
   * `null` means nobody has chosen, so the branch's own state answers. A sheet keeps the two buttons: its tray
   * has no room for a row of chips above one.
   */
  const [outcomeWanted, setOutcomeWanted] = useState<'queue' | 'start' | null>(null);
  const checkPhone = usePhoneProblem();
  const tcr = useTranslations('chrome');
  const tcm = useTranslations('common');
  /** Points are the till's words wherever a bill is settled, so both screens say the same thing. */
  const tRewards = useTranslations('payFlow.rewards');
  const tPay = useTranslations('payFlow');
  const salesMenu = useSalesMenu();
  const tw = useTranslations('staffWizard');
  const router = useRouter();
  const clientNoun = useLabel('customer', 'Client');
  const providerNoun = useLabel('provider', 'Staff member');
  const servicesNoun = useLabel('services', 'Services');
  const productsLabel = useLabel('products', 'Products');
  const tNounsAll = useTranslations('nouns');

  const [stage, setStage] = useState<Stage>(() => (token && forPayment ? { step: 'details', client: clientOfToken(token) } : { step: 'client' }));
  /** The deleted customer whose number the save refused, for a login that may restore them. */
  const [refused, setRefused] = useState<RefusedNumber | null>(null);
  /** On the single page the form stays on screen while it saves and when a save fails. */
  const onForm = stage.step === 'client' || stage.step === 'saving' || stage.step === 'error';
  /** The single page: who was picked from the search, if anyone (otherwise the name and phone typed in). */
  const [selected, setSelected] = useState<PickedClient | null>(null);
  /** Jira GRW-403 — paying a waiting token: its client, its branch, its services. */
  const paysToken = forPayment && token ? token : null;

  // Jira GRW-342 — the pop-up form is a dialog: focus in, Tab kept inside, Escape closes (not mid-save). The routed
  // page is a page, and is left alone. Up here, before any early return, so the hook order never changes.
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, { onClose: stage.step === 'saving' ? undefined : onClose, active: presentation !== 'page' });

  /*
   * Jira GRW-204 — one token for this attempt, generated once and reused.
   *
   * `useState` with an initialiser, NOT `useMemo` and not a fresh value per
   * render: this must survive every re-render between pressing Start and the
   * response arriving, because the whole point is that the RETRY carries the
   * same token as the request that already succeeded.
   *
   * The sheet unmounts when it closes, so the next visit gets a new one. That
   * is the correct scope — a key that outlived the sheet would make the second
   * genuine walk-in of the day return the first one's visit.
   *
   * `crypto.randomUUID()` needs a secure context; on plain http over a LAN it
   * is undefined in some browsers, which is exactly how the dev box is
   * reached. The fallback is not cryptographic and does not need to be — this
   * value only has to be unique within one tenant.
   */
  const [attemptKey] = useState(newAttemptKey);
  /** QA 2026-12-29 — the visit's payment was sent and nobody answered: it may be saved, whatever goes wrong next. */
  const payLost = useRef<LostSend | null>(null);
  // What the last send under that key left behind: it may be saved, or (`changed`) an earlier version of it is.
  const sentBefore = useRef<{ message: string; changed?: boolean } | null>(null);

  // Stage 1 — find them
  const [term, setTerm] = useState('');
  // On the New booking and Record payment PAGES this box is part of the server's HTML, so the keyboard question is
  // asked after hydration through this ref rather than through `autoFocus`, which the two sides would disagree on.
  const searchRef = useAutoFocusField<HTMLInputElement>();
  // Jira GRW-520 — the matches are a dropdown under the box: open while typing, closed by a pick, Escape or
  // tapping elsewhere; `activeIdx` is the row the arrow keys are on (-1: none).
  const [comboOpen, setComboOpen] = useState(true);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [results, setResults] = useState<Customer[]>([]);
  /**
   * Jira GRW-454 — the same search, at the other branches. Offered only once something has been typed: it is a
   * second question ("do they exist elsewhere?"), and putting those rows in the browsable list would be GRW-453's
   * bug again, where most of what the picker offered belonged to a branch nobody had chosen.
   */
  const [elsewhere, setElsewhere] = useState<Customer[]>([]);
  const [searching, setSearching] = useState(false);

  // Stage 1, the second half of it (Jira GRW-514) — add them, on the same screen as the search
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  // Another number typed, or another client picked: Restore was for the one before.
  useEffect(() => setRefused(null), [newPhone, selected]);
  const [nameError, setNameError] = useState(false);
  // Record payment: Mark done was pressed with no service on the bill.
  const [servicesError, setServicesError] = useState(false);
  /*
   * A returning client picked with no number on file, who gives one now: the number the desk types for them. It is
   * saved to the client with the visit (Mark done, Start, Book it), and cleared whenever a different client is picked.
   */
  const [addingPhone, setAddingPhone] = useState(false);
  const [pickedPhone, setPickedPhone] = useState('');
  const [pickedPhoneError, setPickedPhoneError] = useState<string | null>(null);
  const [phoneSaving, setPhoneSaving] = useState(false);
  const selectedId = selected?.kind === 'existing' ? selected.id : null;
  useEffect(() => {
    setAddingPhone(false);
    setPickedPhone('');
    setPickedPhoneError(null);
  }, [selectedId]);
  // Record payment: a package was picked that would take the bill past its line limit. Cleared by any change to the bill.
  const [billFull, setBillFull] = useState(false);
  // Record payment: which kind of service the list shows ('' is all of them).
  const [serviceCategory, setServiceCategory] = useState('');
  const [servicePage, setServicePage] = useState(1);
  /** The package whose "View details" is open, if any. */
  const [pkgDetailsId, setPkgDetailsId] = useState<string | null>(null);
  /*
   * Record payment keeps the Name and Phone number fields closed until they are asked for.
   *
   * The search box above already seeds the name from whatever is typed into it (see its `onChange`), so for the
   * usual counter sale the two fields are a copy of what the desk has just written — 148px of a phone, under a
   * search box that did the job. They are still one tap away, for a number, or to correct the name.
   */
  const [addingNew, setAddingNew] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  /**
   * Jira GRW-514 — the search seeds the add block (a typed number goes to Phone, anything else to Name) so
   * nothing is typed twice, but only until the person has typed in that block themselves: a seed must never
   * overwrite what the desk wrote.
   */
  const nameEdited = useRef(false);
  const phoneEdited = useRef(false);
  const addNewRef = useRef<HTMLDivElement>(null);

  // Stage 2
  const [services, setServices] = useState<Service[] | null>(null);
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [serviceTerm, setServiceTerm] = useState('');
  const [picked, setPicked] = useState<PickedItem[]>([]);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [comboPriceMinor, setComboPriceMinor] = useState<string | null>(null);
  /**
   * Jira GRW-291 — a combo is one line, not its services split apart: the
   * title, and the amount typed for it (Record payment only; otherwise the
   * fixed combo price).
   */
  const [comboTitle, setComboTitle] = useState<string | null>(null);
  const [comboAmountText, setComboAmountText] = useState('');
  /**
   * Jira GRW-292 — a service added while a combo is chosen used to dissolve
   * the whole combo back to full-price rows: `assertOfferPricesTheseServices`
   * on the server refuses an offer whose `serviceIds` are not EXACTLY its own
   * set, so the sheet cleared `offerId` the moment the list changed — silently,
   * with the discount gone and nothing on screen saying so.
   *
   * Extras are the fix: the combo's own `picked` never changes, so the walk-in
   * still books it at its offer price, and anything added alongside it lives
   * here instead — its own row, its own price. Record payment settles both in
   * one checkout via `extraServices` (the same mechanism a stylist already
   * uses to sell something extra in the chair). Walk-in now and For later have
   * no such second step, so there the primary button stays disabled with an
   * explanation while an extra sits next to a combo — see the footer.
   */
  const [extras, setExtras] = useState<PickedItem[]>([]);
  const [schedulableId, setSchedulableId] = useState<string | null>(null);
  /**
   * Jira GRW-293 (epic GRW-283) — Record payment only: the desk can settle a
   * visit without choosing anyone. A separate boolean rather than overloading
   * `schedulableId === null`, which already means "whoever is free" for
   * Walk-in now / For later — those two modes must keep reserving a chair
   * exactly as before, so this can only ever be true when `forPayment` is.
   */
  // Jira GRW-403 — a token's visit has happened: nobody, unless the desk names who did it.
  // Record payment is the same everywhere (owner, 2026-10-09): the work is done, so nobody is the answer until a name
  // is tapped, and "Whoever is free" and "No stylist" are no longer chips to pick between.
  const [noStylist, setNoStylist] = useState(forPayment);
  // GRW-198 — the booking in the chosen chair whose client never turned up. Declared here: a branch change clears it.
  const [reclaim, setReclaim] = useState<string | null>(null);
  // Jira GRW-290 — Record payment: how they paid, and the visit once it exists.
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  /*
   * Kept after the walk-in saves, so a retry after a failed payment pays for
   * THAT visit instead of asking for a second one. The lines are locked from
   * then on — the visit's services are already written — but the amounts and
   * the mode can still be corrected before trying again.
   */
  const [savedVisit, setSavedVisit] = useState<WalkInDone | null>(null);
  /*
   * Jira GRW-235 — which branch the client is at, for a business with more
   * than one. "Whoever is free" and the chairs below are that branch's staff
   * only; without it an Indiranagar client could be handed a stylist at MG
   * Road. Defaults to the main branch; absent (one branch) the API behaves as
   * it always has.
   *
   * OWNER ONLY (product decision, 2026-09-14: "multi branch is only for
   * owner"). A receptionist books as before — "whoever is free" across the
   * business, and the booking still lands at its stylist's branch (GRW-230) —
   * until members have a branch of their own. A degraded session with no role
   * is treated as owner, as everywhere else (GRW-157 BR-03).
   */
  const session = useSession();
  const areas = useAreas();
  const isOwner = (session?.role ?? 'owner') === 'owner';
  const branches = isOwner ? (session?.branches ?? []) : [];
  // Jira GRW-377 — opens on the branch the dashboard is looking at; the chips below change it for this visit only.
  const branchContext = useBranch();
  const [branchId, setBranchId] = useState<string | null>(
    branches.length > 1 ? (branches.find((b) => b.id === branchContext.one)?.id ?? branches[0]!.id) : null,
  );
  // QA (Jira GRW-377) — on a full reload the sheet renders before the shared branch is `ready`, so the default
  // above is the main branch. Take the remembered one when it arrives, unless the person already tapped a chip.
  const branchTouched = useRef(false);
  useEffect(() => {
    if (!branchContext.ready || branchTouched.current || branches.length < 2) return;
    const shared = branches.find((b) => b.id === branchContext.one);
    if (shared) setBranchId(shared.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchContext.ready, branchContext.one]);
  /*
   * Jira GRW-379 — the branch whose menu this visit is booked from. A service is sold at ONE branch, so the
   * list, the combos, the suggestions and the stylists all follow it: the owner's chip, or for anyone else the
   * dashboard's own branch (a pinned receptionist's is theirs, and their session lists no other). Every write
   * names it, so a queue entry or a visit lands where its services are sold.
   */
  /*
   * Jira GRW-453 — the branch is chosen FIRST, and nothing picked afterwards may change it.
   *
   * Jira GRW-392 made a client picked from the list decide the branch instead, because a client belongs to one
   * branch and the database refuses a booking that pairs them with another (`appointment_client_same_branch_fk`).
   * But the picker below offered every branch's clients, so at a branch selling one service, 19 of the 20 rows
   * on offer silently moved the booking somewhere else — menu, stylists, times and the write all followed, and
   * the only sign was the branch radio group turning into a single chip naming a branch nobody had asked for.
   *
   * Owner decision 2026-10-03: a client record is unique per branch (`customer_tenant_location_wa_phone`, and a
   * number is optional, so the branch is part of telling two same-named clients apart), and the same person is
   * shared across branches by having a record at each. So the branch leads: the picker shows that branch's own
   * clients, and the client picked from it is already one of them. Nothing has to move.
   *
   * Paying a token is the one exception, and not really one: that visit already exists, at its own branch.
   */
  const tokenBranch = paysToken?.locationId ?? null;
  const listBranch = tokenBranch ?? (branches.length > 1 ? branchId : branchContext.one);
  /** Settled, so it is said rather than asked: a token's own branch, or the one the picked client was found at. */
  const branchSettled = Boolean(tokenBranch) || ('client' in stage && stage.client.kind === 'existing');
  /*
   * One person can be a client of two branches, so each row says whose client it is.
   * Jira GRW-392 (review): this was owner-only, and a manager saw two identical rows and booked the wrong branch.
   */
  const openBranches = session?.branches ?? [];
  const branchNameOf = (locationId: string | undefined) =>
    openBranches.length > 1 && locationId ? openBranches.find((b) => b.id === locationId)?.name : undefined;
  /**
   * A client row's second line: how many visits, their number if they have one, their branch if there
   * is more than one. Built as a string so the row is a name over one quiet line, rather than three
   * facts and a count fighting for the same row (owner, 2026-10-04).
   */
  const clientMetaLine = (c: Customer) =>
    [nv.visits(c.totalBookings), numberBeside(c.name, c.waPhone), branchNameOf(c.locationId)].filter(Boolean).join(' · ');
  /*
   * A client of a branch that has since closed is served at an open one: carried over as that branch's client by
   * name and number (the upsert finds or makes their record there), never booked at the closed branch.
   */
  const pickClient = (c: Customer) => {
    const closed = Boolean(c.locationId) && openBranches.length > 0 && !openBranches.some((b) => b.id === c.locationId);
    // Owner, 2026-12-29 — known by a number alone: this branch needs a name to take them on, so the add form opens with the
    // number in it. It used to save the words "No name" as their name.
    if (closed && !c.name?.trim()) return bringHere(c);
    const client: PickedClient = closed
      ? { kind: 'new', name: c.name!.trim(), phone: c.waPhone ?? '' }
      : { kind: 'existing', id: c.id, name: c.name, phone: c.waPhone, locationId: c.locationId };
    if (pageForm) {
      // The single page: the person is shown in place of the name and phone fields, and the rest stays on screen.
      setSelected(client);
      setTerm('');
      setComboOpen(false);
      return;
    }
    setStage({ step: 'details', client });
  };
  /**
   * Jira GRW-454 — "Add them to {branch}": a client of another branch, taken on here.
   *
   * It does not pick them — it cannot, because the booking must use a client of its own branch
   * (`appointment_client_same_branch_fk`). It opens the add step with their name and number already in it, so
   * the desk sees exactly what will be made here and can correct a spelling first. Saving upserts by number, so
   * doing it twice finds the record rather than making a second one.
   *
   * Only the name and the number travel. Their visits, spend and history stay with the branch they made them
   * at: a client record is unique per branch, and this is a different record of the same person.
   */
  const bringHere = (c: Customer) => {
    setNewName(c.name?.trim() ?? '');
    setNewPhone(fromStoredPhone(c.waPhone));
    // Their details are now what the desk is confirming, so the search must not seed over them.
    nameEdited.current = true;
    phoneEdited.current = true;
    setSelected(null);
    setStage({ step: 'client' });
    setComboOpen(false);
    // Jira GRW-514 — the add block is on this screen now, below the list: bring it into view.
    window.setTimeout(() => addNewRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  };
  const atBranch = listBranch ? { location: listBranch } : {};
  // What was picked is on the menu of the branch it was picked at; another branch sells its own rows. The chosen
  // stylist and reclaimed chair are that branch's too — however the branch changed (a chip, or picking a client of
  // another branch after Back), none of it may ride along to the new one.
  const [menuBranch, setMenuBranch] = useState(listBranch);
  if (menuBranch !== listBranch) {
    setMenuBranch(listBranch);
    /*
     * The client least of all (Jira GRW-453): a client record belongs to ONE branch, and
     * `appointment_client_same_branch_fk` refuses a visit that pairs them with another. The branch dropdown
     * clears `selected` itself, but on a full reload the shared branch arrives late and moves the branch with
     * nobody having touched it — that path left the old branch's client attached to the new branch's visit,
     * and the refusal only surfaced at the save.
     */
    setSelected(null);
    setSchedulableId(null);
    setReclaim(null);
    setPicked([]);
    setExtras([]);
    setOfferId(null);
    setComboPriceMinor(null);
    setComboTitle(null);
    setComboAmountText('');
    setServiceTerm('');
  }

  /*
   * The REAL appointment rows for this visit, fetched before checkout opens.
   *
   * The first version handed `CheckoutSheet` an object literal cast through
   * `any`, carrying only the four fields the sheet's header renders. That was
   * wrong in three visible ways at once: the total came out ₹0 (the price
   * fields were absent, so `splitComboDefaults` had nothing to seed from), the
   * stylist read "No stylist set" (`providerId` was absent), and a three-service
   * walk-in offered ONE service to pay for, because `groupMembers` was empty.
   *
   * A walk-in's whole point is capturing the money, so a till that opens at ₹0
   * and settles a third of the visit is worse than not offering it.
   */

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.providers(), api.offers().catch(() => [] as Offer[])])
      .then(([prov, offs]) => {
        if (cancelled) return;
        setProviders(prov);
        setOffers(offs.filter((o) => o.active));
      })
      .catch(() => {
        /* Each picker renders its own empty state. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /*
   * Jira GRW-805 (round 4, Q1) — this form bills services alone. Where the branch sells products, Record payment says where they go on
   * the bill: the till (`?tab=products`), at every width. Its copy's shelf with no internet. Nothing said when there are none.
   */
  const [sellsProducts, setSellsProducts] = useState(false);
  // Round 4 (Q9) — rows per page by the screen's height, followed as it changes (a phone turned, a window resized).
  const [servicesPerPage, setServicesPerPage] = useState(SERVICES_PER_PAGE);
  useEffect(() => {
    const tall = window.matchMedia('(min-height: 860px)');
    const update = () => setServicesPerPage(tall.matches ? SERVICES_PER_TALL_PAGE : SERVICES_PER_PAGE);
    update();
    tall.addEventListener('change', update);
    return () => tall.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!forPayment || !onPage || !branchContext.ready) return;
    let cancelled = false;
    void api
      .products(listBranch ?? undefined)
      .then((rows) => {
        if (!cancelled) setSellsProducts(rows.length > 0);
      })
      .catch(async () => {
        const copy = listBranch ? await copyForTill(listBranch).catch(() => null) : null;
        if (!cancelled) setSellsProducts((copy?.products.length ?? 0) > 0);
      });
    return () => {
      cancelled = true;
    };
  }, [forPayment, onPage, listBranch, branchContext.ready]);

  // Jira GRW-379 — the branch's own menu, read again whenever the branch changes. Not before the remembered
  // branch has arrived (`ready`), or an Indiranagar desk would be shown MG Road's menu for a moment.
  useEffect(() => {
    if (!branchContext.ready) return;
    let cancelled = false;
    setServices(null);
    void api
      .services(listBranch ?? undefined)
      .then((svc) => {
        if (!cancelled) setServices(svc);
      })
      .catch(() => {
        if (!cancelled) setServices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [listBranch, branchContext.ready]);

  /*
   * Debounced client search — the shape SearchClient established.
   *
   * `api.customers`, NOT `api.search`: `GET /api/v1/search` is not on the
   * receptionist's allow-list, and a receptionist is who lives in this screen.
   * The picker would have returned nothing for exactly the role it is for.
   */
  useEffect(() => {
    if (term.trim().length < SEARCH_MIN_CHARS) {
      setResults([]);
      setElsewhere([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void api
        // Jira GRW-453 — this branch's own clients. A name is not unique and a number is optional, so a search
        // across the business would offer two indistinguishable rows for one booking that can only be at one.
        .customers({ search: term.trim(), limit: 8, location: listBranch })
        .then((page) => {
          if (!cancelled) setResults(page.rows);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
      /*
       * Jira GRW-454 — and the same search across the business, so the desk can say "they come to Indiranagar"
       * and add them here without typing a name and a number that are already on file.
       *
       * Only when there is more than one branch to look at, which in this sheet means an owner: `branches` is
       * already owner-only, and a branch's own desk is scoped to it server-side by design (GRW-393, where being
       * told a client "belongs to another branch" was itself the leak). They reach the same place by typing.
       */
      if (branches.length > 1) {
        void api
          .customers({ search: term.trim(), limit: 8 })
          .then((page) => {
            if (!cancelled) setElsewhere(page.rows.filter((c) => c.locationId && c.locationId !== listBranch));
          })
          .catch(() => {
            if (!cancelled) setElsewhere([]);
          });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [term, listBranch, branches.length]);

  const serviceById = useMemo(() => new Map((services ?? []).map((s) => [s.id, s])), [services]);

  /**
   * Jira GRW-375 — services closest in MEANING, when a provider is configured.
   *
   * Jira GRW-449 — asked only once the typist pauses and has typed enough to mean something, cached per
   * branch, and switched off for the life of the sheet by a 503. All four rules, and the reasons for them,
   * now live in `useServiceSuggestions` — the package builder and the Services screen ask the same way.
   */
  const remote = useServiceSuggestions(serviceTerm, listBranch);

  /**
   * Jira GRW-375 — "phacial" finds Facial. The whole catalogue is already in
   * this component, so the matching happens here: no request, no waiting, and
   * it works on a bad connection at the desk. `service-match.ts` explains how.
   */
  const filteredServices = useMemo(() => {
    if (!services) return [];
    const q = serviceTerm.trim();
    if (q.length < MIN_CHARS) return services.slice(0, 6);
    return matchItems(
      services.map((s) => ({ item: s, text: [s.name], priceMinor: asMinor(s.priceMinor) })),
      q,
      20,
    );
  }, [services, serviceTerm]);

  /**
   * Record payment lists the whole menu, because a counter rings up what was done and cannot be expected to
   * know a name to type: the first six alphabetically are what New booking offers before anyone has typed, and
   * on this screen that left 46 of 52 services reachable only by guessing at the search box. A kind narrows it.
   */
  const categories = useMemo(
    () => (onPage && services ? [...new Set(services.map((s) => s.categoryName).filter((c): c is string => Boolean(c)))] : []),
    [onPage, services],
  );
  /** Record payment's Packages chip: the Packages tab's bundles, listed in the menu's place. */
  const packageMode = onPage && serviceCategory === PACKAGES_CHIP;
  const shownServices = useMemo(() => {
    if (!onPage) return filteredServices;
    if (serviceCategory === PACKAGES_CHIP) return [];
    const typed = serviceTerm.trim().length >= MIN_CHARS;
    const pool = typed ? filteredServices : (services ?? []);
    return serviceCategory ? pool.filter((s) => s.categoryName === serviceCategory) : pool;
  }, [onPage, filteredServices, services, serviceTerm, serviceCategory]);


  /**
   * Meaning-based extras, shown as their own "Also try" row under the list rather than appended to it: QA found
   * appended rows landing below the list's four-row fold, where nobody saw them.
   */
  const alsoTry = useMemo(
    () => extraSuggestions(filteredServices, remote, serviceTerm, (id) => serviceById.get(id)),
    [filteredServices, remote, serviceTerm, serviceById],
  );

  /**
   * Combos only — an offer with no fixed price is an announcement, not something to book.
   *
   * Jira GRW-379 — and only where every one of its services is on this branch's menu: the server refuses a
   * combo whose services are sold elsewhere, or that is missing one, so it is never offered here.
   */
  const combos = useMemo(
    () => (offers ?? []).filter((o) => o.serviceIds.length > 0 && o.serviceIds.every((id) => serviceById.has(id))),
    [offers, serviceById],
  );

  /**
   * Jira GRW-290 — the search bar finds combos too, not only the chips under an
   * empty search. Jira GRW-375 — and by the services inside them, so "phacial"
   * offers the bridal package that contains a Facial.
   */
  const matchingCombos = useMemo(() => {
    const q = serviceTerm.trim();
    if (q.length < MIN_CHARS) return [];
    return matchItems(
      combos.map((o) => ({
        item: o,
        text: [o.title, ...o.serviceIds.map((id) => serviceById.get(id)?.name ?? '')],
        priceMinor: asMinor(o.comboPriceMinor),
      })),
      q,
    );
  }, [combos, serviceTerm, serviceById]);

  /*
   * Record payment shows its menu a few rows at a time, never as one long scroll. Eighteen Hair services, or all
   * fifty-two, are a long way to drag a thumb, a long way to tab through, and fifty-two buttons for a screen reader
   * to read out. A page is three rows: it sits on the screen with the tray on a phone's height, and the shared
   * Pagination under it says where you are. Narrowing (a kind, or typing) starts again at page one.
   */
  const shownPackages = packageMode ? (serviceTerm.trim().length >= MIN_CHARS ? matchingCombos : combos) : [];
  const shownCount = packageMode ? shownPackages.length : shownServices.length;
  const serviceLastPage = Math.max(1, Math.ceil(shownCount / servicesPerPage));
  const serviceAt = Math.min(servicePage, serviceLastPage);
  const pagedServices = onPage
    ? shownServices.slice((serviceAt - 1) * servicesPerPage, serviceAt * servicesPerPage)
    : shownServices;
  const pagedPackages = shownPackages.slice((serviceAt - 1) * servicesPerPage, serviceAt * servicesPerPage);
  useEffect(() => setServicePage(1), [serviceCategory, serviceTerm]);

  /*
   * Jira GRW-403 — what the token was issued with, picked once the branch's menu (and its combos) have loaded. A
   * token issued by name alone (GRW-284) picks nothing: services are chosen here, at payment.
   */
  const tokenPrefilled = useRef(false);
  useEffect(() => {
    if (!paysToken || tokenPrefilled.current || !services || offers === null) return;
    tokenPrefilled.current = true;
    const items = paysToken.serviceIds.map((id) => serviceById.get(id)).filter((sv): sv is Service => Boolean(sv));
    // QA 2026-12-29 — the package as it was when the token was issued: its price may have moved since, or it may be stopped.
    const combo =
      paysToken.offerId && paysToken.offerServiceIds?.length && paysToken.comboPriceMinor
        ? { id: paysToken.offerId, title: paysToken.offerTitle ?? nv.combo, comboPriceMinor: paysToken.comboPriceMinor, serviceIds: paysToken.offerServiceIds }
        : combos.find((o) => o.id === paysToken.offerId);
    if (combo && combo.serviceIds.every((id) => items.some((sv) => sv.id === id))) {
      applyCombo(combo);
      // What was picked beside it: each of the package's own services is in it once.
      const own = new Set(combo.serviceIds);
      setExtras(items.filter((sv) => !own.delete(sv.id)).map(toItem));
      return;
    }
    if (items.length > 0) setPicked(items.map(toItem));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paysToken, services, offers]);

  const toItem = (s: Service): PickedItem => ({
    serviceId: s.id,
    name: s.name,
    durationMin: s.durationMin,
    priceMinor: s.priceMinor,
    ...(forPayment ? { paidRupees: String(Number(s.priceMinor ?? 0) / 100) } : {}),
  });

  const addService = (s: Service) => {
    const item = toItem(s);
    // Jira GRW-292 — beside the combo, not instead of it.
    if (comboActive) {
      setExtras((prev) => [...prev, item]);
    } else {
      setPicked((prev) => [...prev, item]);
    }
    setServiceTerm('');
  };

  /** Each further package's own key; a counter, because two taps can land in the same millisecond. */
  const packageSeq = useRef(0);
  /** `instead` — Book again: in place of the package that is on, never one more. */
  const applyCombo = (offer: Pick<Offer, 'id' | 'title' | 'comboPriceMinor' | 'serviceIds'>, instead = false) => {
    const items = offer.serviceIds
      .map((id) => serviceById.get(id))
      .filter((s): s is Service => Boolean(s))
      .map((s) => ({ serviceId: s.id, name: s.name, durationMin: s.durationMin, priceMinor: s.priceMinor }));
    if (items.length === 0) return;
    const shares = forPayment ? splitComboRupees(items, offer.comboPriceMinor) : [];
    /*
     * Record payment: a package joins the bill, it does not replace it (owner, 2026-10-07 — a facial rung up, then
     * a package picked, left only the package). Whatever single services were already on the bill move beside it,
     * as extras, with the amounts already typed for them. New booking keeps replacing: it books one package.
     *
     * QA 2026-12-29 (F6) — and a second package joins the first, the same one included, as on the desk's till (`pickPackage`).
     * Review, 2026-12-29 — an offer with no price joins what is on the bill as plain services (`packageLines`), in the list the bill shows.
     */
    if (forPayment && !instead && (comboActive || (picked.length > 0 && !offer.comboPriceMinor))) {
      if (picked.length + extras.length + items.length > BILL_MAX_LINES) {
        setBillFull(true);
        return;
      }
      const lines = packageLines(items, offer, `${offer.id}#${++packageSeq.current}`);
      const add = (prev: PickedItem[]) => [...prev, ...lines];
      if (comboActive) setExtras(add);
      else setPicked(add);
      setServiceTerm('');
      return;
    }
    const singles = comboActive ? extras : picked;
    // `POST /counter-sales` takes at most BILL_MAX_LINES lines: say so now, not as a refusal at Mark done.
    if (forPayment && singles.length + items.length > BILL_MAX_LINES) {
      setBillFull(true);
      return;
    }
    setPicked(forPayment ? items.map((item, i) => ({ ...item, paidRupees: shares[i] })) : items);
    setOfferId(offer.id);
    setComboPriceMinor(offer.comboPriceMinor);
    setComboTitle(offer.title);
    setComboAmountText(offer.comboPriceMinor ? String(Number(offer.comboPriceMinor) / 100) : '');
    setExtras(forPayment ? singles : []);
    setServiceTerm('');
  };

  /**
   * Jira GRW-291 — one amount for the whole combo, not one per service.
   *
   * Typed value drives the per-service split that `payFor` already reads
   * (`item.paidRupees`), so checkout still settles each leg with its own
   * share and nothing downstream of Mark done has to know a combo is one
   * line on screen. An amount that doesn't parse is written straight to
   * every line as blank, so the existing per-line validity check is what
   * disables Mark done — one rule, not two.
   */
  const setComboAmount = (value: string) => {
    setComboAmountText(value);
    const minor = rupeesToMinor(value);
    if (minor === null) {
      setPicked((prev) => prev.map((item) => ({ ...item, paidRupees: '' })));
      return;
    }
    const shares = splitComboRupees(picked, String(minor));
    setPicked((prev) => prev.map((item, i) => ({ ...item, paidRupees: shares[i] })));
  };

  /**
   * Removing the combo does not throw away whatever was added beside it —
   * those rows just stop being "beside a combo" and become the plain list.
   */
  const removeCombo = () => {
    setPicked(extras);
    setExtras([]);
    setOfferId(null);
    setComboPriceMinor(null);
    setComboTitle(null);
    setComboAmountText('');
    // Review, 2026-12-29 — with no price it is not one row: what was added after it is in `picked` too, and stays.
    if (!comboActive) {
      setPicked([...withoutOffer(picked, combos.find((o) => o.id === offerId)?.serviceIds ?? []), ...extras]);
      return;
    }
    // One more package beside it is still a package.
    const next = nextPackage(extras);
    if (!next) return;
    setPicked(next.legs);
    setExtras(next.rest);
    setOfferId(next.pkg.id);
    setComboPriceMinor(next.pkg.priceMinor);
    setComboTitle(next.pkg.title);
    setComboAmountText(next.pkg.typed);
  };

  /** How many of a package are on the bill. */
  const packageCount = (id: string) => (offerId === id ? 1 : 0) + packagesBeside(extras).filter((p) => p.id === id).length;
  const removePackageBeside = (key: string) => setExtras((prev) => prev.filter((x) => x.pkg?.key !== key));
  /** One off, the last one added first. */
  const onePackageLess = (id: string) => {
    const last = packagesBeside(extras).filter((p) => p.id === id).pop();
    if (last) removePackageBeside(last.key);
    else removeCombo();
  };

  /**
   * Jira GRW-341 — "Book again": fill in what the client had last time. A combo comes back as the combo, at its
   * offer price; anything else as plain services. The stylist is set only when they are still here — otherwise
   * it stays "whoever is free", as for any new booking.
   */
  const applyPlan = (plan: BookAgainPlan) => {
    if (plan.offer) {
      applyCombo(plan.offer, true);
    } else {
      setPicked(plan.services.map(toItem));
      setExtras([]);
      setOfferId(null);
      setComboPriceMinor(null);
      setComboTitle(null);
      setComboAmountText('');
    }
    setSchedulableId(plan.providerId);
    setNoStylist(false);
  };

  /** A time chosen on the Book again card, waiting for the time step to load its own list of slots. */
  const pendingSlot = useRef<string | null>(null);

  const bookAgainAt = (client: PickedClient, plan: BookAgainPlan, time: FreeTime) => {
    applyPlan(plan);
    setDay(time.day);
    // A time picked on the Book again card is a booking, whichever day it is on.
    setDateChosen(true);
    pendingSlot.current = time.utc;
    if (!pageForm) setStage({ step: 'when', client });
  };

  const removeExtraAt = (index: number) => {
    setExtras((prev) => prev.filter((_, i) => i !== index));
  };

  const setExtraAmountAt = (index: number, value: string) => {
    setExtras((prev) => prev.map((item, i) => (i === index ? { ...item, paidRupees: value } : item)));
  };

  const removeAt = (index: number) => {
    setPicked((prev) => prev.filter((_, i) => i !== index));
    setOfferId(null);
    setComboPriceMinor(null);
    setComboTitle(null);
    setComboAmountText('');
  };

  /*
   * Record payment: one service more than once — a parent and two children all having a haircut. Each one is its
   * own line on the bill, which is what the API already takes (one leg per line) and what makes reports count three
   * haircuts, not one.
   */
  const countOnBill = (serviceId: string) =>
    // With a package on the bill, `picked` is the package's own services: a Haircut inside it is not a Haircut
    // the row's counter added, and − on it must not take the package apart.
    (comboActive ? 0 : picked.filter((x) => x.serviceId === serviceId).length) +
    extras.filter((x) => x.serviceId === serviceId && !x.pkg).length;

  /** One more of a service. Unlike `addService`, the search it was found by stays, so + can be tapped again. */
  const addOneMore = (s: Service) => {
    const item = toItem(s);
    if (comboActive) setExtras((prev) => [...prev, item]);
    else setPicked((prev) => [...prev, item]);
  };

  /** One fewer: the line added last goes first, so an amount typed on an earlier line is kept. */
  const removeOneOf = (serviceId: string) => {
    const e = extras.map((x) => (x.pkg ? null : x.serviceId)).lastIndexOf(serviceId);
    if (e >= 0) return removeExtraAt(e);
    if (comboActive) return;
    const p = picked.map((x) => x.serviceId).lastIndexOf(serviceId);
    if (p >= 0) removeAt(p);
  };

  /** Off the bill altogether: the row's own tap, as it always was. */
  const removeAllOf = (serviceId: string) => {
    setExtras((prev) => prev.filter((x) => x.pkg || x.serviceId !== serviceId));
    if (!comboActive && picked.some((x) => x.serviceId === serviceId)) {
      setPicked((prev) => prev.filter((x) => x.serviceId !== serviceId));
      setOfferId(null);
      setComboPriceMinor(null);
      setComboTitle(null);
      setComboAmountText('');
    }
  };

  const setAmountAt = (index: number, value: string) => {
    setPicked((prev) => prev.map((item, i) => (i === index ? { ...item, paidRupees: value } : item)));
  };

  /**
   * Jira GRW-451 — everything this visit is, in running order: the combo's own legs and anything beside them.
   *
   * Every line that tells the desk what just happened — "Token 4 · …", "Recorded · …", "Paid ₹900 · …", and the
   * one under a chosen slot — mapped `picked` alone, so a service added beside a combo was booked, charged and
   * never named. The slot line also measured `totalMinutes(picked)`, which undercounts the span the
   * availability query had already asked for (it sums `picked` AND `extras`): a 30-minute summary over a
   * 50-minute booking.
   */
  const everything = useMemo(() => [...picked, ...extras], [picked, extras]);
  const everythingNamed = everything.map((p) => p.name).join(' + ');

  // Jira GRW-291 — a combo renders as one line: what the services list for, what it saves, what it costs.
  const comboActive = Boolean(offerId && comboPriceMinor);
  const comboListMinor = picked.reduce((sum, item) => sum + Number(item.priceMinor ?? 0), 0);
  const comboSavingMinor = comboPriceMinor ? Math.max(0, comboListMinor - Number(comboPriceMinor)) : 0;

  const amountsValid =
    picked.every((item) => rupeesToMinor(item.paidRupees) !== null) &&
    extras.every((item) => rupeesToMinor(item.paidRupees) !== null);
  // Shown only while it is still true: the first service put on the bill answers it.
  const showServicesError = servicesError && picked.length === 0;
  useEffect(() => setBillFull(false), [picked.length, extras.length]);
  const paidTotalMinor =
    picked.reduce((sum, item) => sum + (rupeesToMinor(item.paidRupees) ?? 0), 0) +
    extras.reduce((sum, item) => sum + (rupeesToMinor(item.paidRupees) ?? 0), 0);
  // Jira GRW-292 — the combo's own price (typed, in Record payment) plus whatever sits beside it.
  const comboWithExtrasTotalMinor = forPayment
    ? (rupeesToMinor(comboAmountText) ?? 0) + extras.reduce((sum, item) => sum + (rupeesToMinor(item.paidRupees) ?? 0), 0)
    : Number(comboPriceMinor ?? 0) + extras.reduce((sum, item) => sum + Number(item.priceMinor ?? 0), 0);
  /** Record payment: the money being taken, as the bill below adds it up — what the tray shows beside Mark done. */
  const billTotalMinor = comboActive ? comboWithExtrasTotalMinor : paidTotalMinor;

  /*
   * Jira GRW-648, owner 2026-10-27 — reward points on this bill.
   *
   * This sheet takes money on four paths and had no rewards on any of them: a client could spend their
   * points at the counter and not here, on the same bill, for the same business. The quote, the row and
   * the sending are the counter's, so the two tills answer the same question the same way.
   *
   * Only while taking money: a booking for later earns and spends nothing until somebody pays for it.
   */
  const rewardClientId = forPayment ? (selectedId ?? paysToken?.customerId ?? savedVisit?.customerId ?? null) : null;
  const { rewards, usePoints, toggle: toggleRedeem, redeemPoints, redeemMinor, checking: pointsChecking, late: pointsLate, askAgain: askPointsAgain } = useRewardQuote(rewardClientId, billTotalMinor);
  /*
   * Record payment: what is being charged sits beside Mark done. The bill's lines are under the menu, and with the
   * tray pinned over the bottom of the page they were a scroll below it — the person was asked to take money for an
   * amount the screen was not showing. Tapping the total takes them to the lines, where each amount can be changed.
   */
  const billCount = picked.length + extras.length;
  /*
   * Jira GRW-648 — what is being COLLECTED, which with points on the bill is less than the lines come to.
   *
   * The bill's own Total above stays the sum of the lines, because that is what it is; this is the figure
   * the desk takes money for, and it was showing the gross with a ₹42 discount switched on right beside it.
   */
  const dueMinor = Math.max(0, billTotalMinor - redeemMinor);
  const trayTotal =
    payPage && billCount > 0 ? (
      <button
        type="button"
        className="wi-tray-total"
        aria-label={nv.trayTotalA11y(billCount, formatMoney(String(dueMinor)))}
        onClick={() => {
          const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          document.getElementById('wi-bill')?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
        }}
      >
        <span className="wi-tray-total-label">{nv.trayTotal(billCount)}</span>
        <span className="wi-tray-total-amount">
          {formatMoney(String(dueMinor))}
          {redeemMinor > 0 ? (
            <span className="wi-tray-total-off">
              {tRewards('wasOff', { bill: formatMoney(String(billTotalMinor)), amount: formatMoney(String(redeemMinor)) })}
            </span>
          ) : null}
        </span>
      </button>
    ) : null;
  // --- `later` only: which day, and which slot on it ---
  /** Jira GRW-518 — today in the salon's zone: the Booking date's default, and the earliest it can be. */
  const todayIso = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()), [timezone]);
  // Jira GRW-521 — the date shows today unless a link asked for a later booking, which starts on tomorrow: a
  // booking for today is a walk-in, so "later" with today's date would not be one.
  // Jira GRW-527 — now, as 'HH:mm' in the salon's zone: the earliest a booking TODAY can be.
  const hmFormat = useMemo(() => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), [timezone]);
  const nowHm = hmFormat.format(new Date());
  const [day, setDay] = useState(() => {
    if (!dateChosen) return todayIso;
    const d = new Date(`${todayIso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  });
  /*
   * Jira GRW-533 — the Booking time is a list of quarter-hours, never a free-typed box, so a time that has
   * passed is simply not in it. Today it starts at the next quarter-hour after now; any other day is the whole
   * day. The first entry (empty) is no time: a walk-in now.
   */
  // Rebuilt only when the day, the quarter-hour or the language changes — not on every keystroke in Name / Phone.
  const firstMin = day === todayIso ? (Math.floor((Number(nowHm.slice(0, 2)) * 60 + Number(nowHm.slice(3, 5))) / 15) + 1) * 15 : 0;
  const timeOptions = useMemo(() => {
    const label = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true });
    const out: Array<{ value: string; label: string }> = [];
    for (let m = firstMin; m < 24 * 60; m += 15) {
      const value = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      out.push({ value, label: label.format(new Date(Date.UTC(2000, 0, 1, Math.floor(m / 60), m % 60))) });
    }
    return out;
  }, [firstMin, locale]);
  // Jira GRW-534 — today the empty entry shows the current time (changes once a minute), another day "Any time".
  /**
   * The time as this screen writes it: "11:30 AM".
   *
   * `formatTime`'s en-IN gives "11:30 am", and on the confirmation screen that sat two lines above the message's
   * own "11:30 AM" — the same minute, spelt two ways, in one glance. One formatter for all of them.
   */
  const clockTime = (at: Date | string) =>
    new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(
      typeof at === 'string' ? new Date(at) : at,
    );
  const nowLabel = useMemo(
    () => clockTime(new Date()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `nowHm` is the minute the label is for
    [locale, timezone, nowHm],
  );
  /*
   * The till's clock, made true.
   *
   * `nowLabel` is only ever as fresh as the last render, and the comment above it has long claimed it "changes
   * once a minute" — nothing made it. On a form nobody is typing in there is no render, so the header kept the
   * minute the screen was opened: a desk that opens Record payment, serves the client and takes the money ten
   * minutes later was told the wrong time on the one screen whose job is recording when money changed hands.
   * Half a minute keeps it within a minute of right; it runs only where the clock is shown.
   */
  const [, setMinute] = useState(0);
  useEffect(() => {
    if (!forPayment) return;
    const id = window.setInterval(() => setMinute((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [forPayment]);

  const [slots, setSlots] = useState<AvailabilityResponse | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotUtc, setSlotUtc] = useState<string | null>(null);
  /** The current choice, readable from inside the fetch effect without re-running it on every tap. */
  const slotUtcRef = useRef<string | null>(null);
  slotUtcRef.current = slotUtc;
  const [slotError, setSlotError] = useState<string | null>(null);

  /**
   * The next seven days, in the salon's zone.
   *
   * Built from a midday anchor so a DST shift cannot roll a date backwards —
   * adding 24h to midnight lands on 23:00 the same day in a zone that springs
   * forward, and the chip row would then show the same date twice.
   */
  const days = useMemo(() => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
    const label = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric' });
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() + i);
      return { iso: fmt.format(d), label: i === 0 ? nv.today : label.format(d) };
    });
    // Jira GRW-518 — a Booking date chosen past the week is still a day on this row, and selected: it was
    // picked on the first screen, and the row must not show nothing chosen.
    if (!week.some((d) => d.iso === day)) week.push({ iso: day, label: label.format(new Date(`${day}T12:00:00`)) });
    return week;
  }, [timezone, day]);

  /*
   * Slots for the WHOLE chain, not just its first service.
   *
   * `serviceIds` repeats in the query and the API sums the chain into one span,
   * so a cut-plus-colour is only offered times where both fit on one chair.
   * Asking for the first service alone would offer 3:00 on a stylist who is
   * booked at half past, and the failure would surface as a 409 at the moment
   * of confirming — the worst possible time to find out.
   */
  useEffect(() => {
    if (!later || !(pageForm ? onForm : stage.step === 'when') || picked.length === 0) return;
    /*
     * Salon spec 18, 2026-11-28 — not while this screen's own booking is saving. Going client → saving re-ran this
     * read; when it landed after the booking was written, the time just booked came back as taken, and the winner
     * read "2:00 PM is taken. Nearest free is 2:30 PM" (and lost the picked slot) until "Booked" replaced it. A
     * refusal (saving → client) reads the list again, which is what the loser needs.
     */
    if (stage.step === 'saving') return;
    let cancelled = false;
    /*
     * The slot the desk had already picked, remembered across the refetch (review, 2026-10-11).
     *
     * This effect clears the choice while the new list loads and then re-seeded it from the Booking time
     * select, so ANY refetch — a stylist swapped, a service added, the day changed — threw the hand-picked
     * slot away and silently put the asked-for one back. A desk that asked for 2:00, was moved to 2:30, tapped
     * 4:00 and then switched stylist had 2:30 again, with nothing on screen to say so. If the picked slot is
     * still free in the new list it is kept; only when it is gone does the ask get to choose again.
     */
    const hadPicked = slotUtcRef.current;
    setLoadingSlots(true);
    setSlotUtc(null);
    setSlotError(null);
    // Jira GRW-297 — an extra beside a combo is a real leg on the same visit
    // now, so the slot search has to fit its duration too, same reasoning as
    // the chain comment above.
    void api
      .availability([...picked, ...extras].map((p) => p.serviceId), day, schedulableId ?? 'any', listBranch)
      .then((r) => {
        if (cancelled) return;
        setSlots(r);
        // Jira GRW-341 — a time picked on the Book again card. This effect clears the choice when it starts, so it
        // is put back here, once, and only if that time is still on the list.
        const wanted = pendingSlot.current ?? hadPicked;
        pendingSlot.current = null;
        if (wanted && r.sections.some((sec) => sec.slots.some((sl) => sl.utc === wanted))) setSlotUtc(wanted);
        // Jira GRW-527 — the time asked for on the first screen: that slot if it is free, else the first free one
        // after it. Nothing is selected if nothing later is free (the desk picks).
        else if (timeWantedRef.current) {
          const hm = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
          const next = r.sections.flatMap((sec) => sec.slots).find((sl) => hm.format(new Date(sl.utc)) >= timeWantedRef.current);
          if (next) setSlotUtc(next.utc);
        }
        // Owner, 2026-10-19 — at a desk the earliest free time is already chosen, so Book is ready as soon as a service is
        // on the visit; the free times beside it are there to pick another. The phone still makes the person choose.
        else if (deskForm) {
          const first = r.sections.flatMap((sec) => sec.slots)[0];
          if (first) setSlotUtc(first.utc);
        }
      })
      .catch(() => {
        if (!cancelled) setSlots(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [later, stage.step, onForm, pageForm, deskForm, day, picked, extras, schedulableId, listBranch, timezone]);

  /**
   * The Booking time, against what is actually free.
   *
   * `askedMatch` is the slot the grid should land on for the time asked for: that time if it is free, else
   * the first free one after it, else nothing. The fetch effect above seeds a slot ONCE per load from
   * `timeWantedRef`; this is what makes CHANGING the select move the grid, which it did not do when the
   * control was last on this screen — the reason it was taken off.
   *
   * Up here with the other hooks, NOT beside the markup that reads it: `if (checkoutRows…) return` above
   * renders the till instead of the form, so a hook below it runs on some renders and not others. React
   * counts hooks, and "Take payment now" took the whole screen down with "Rendered fewer hooks than
   * expected" the first time the till opened.
   */
  const slotList = useMemo(() => (slots ? slots.sections.flatMap((sec) => sec.slots) : []), [slots]);
  const askedMatch = useMemo(() => {
    if (!timeWanted || slotList.length === 0) return null;
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const at = (utc: string) => hm.format(new Date(utc));
    const exact = slotList.find((sl) => at(sl.utc) === timeWanted);
    return { exact: Boolean(exact), slot: exact ?? slotList.find((sl) => at(sl.utc) > timeWanted) ?? null };
  }, [timeWanted, slotList, timezone]);

  /*
   * Asking for a time moves the grid to it — ONCE per ask, which the ask itself has to remember (review,
   * 2026-10-11).
   *
   * `askedMatch` is recomputed every time the free-slot list is refetched, and the list is refetched whenever
   * the stylist, the services or the day change. Keyed on `askedMatch` alone, the effect therefore ran again
   * on each of those: a desk that asked for 2:00, was moved to 2:30, tapped 4:00 by hand and then switched
   * stylist had its 4:00 silently put back to 2:30. So the ask (the day and the time together) is recorded
   * once applied, and only a NEW ask moves the grid again.
   */
  const askApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!timeWanted) {
      askApplied.current = null;
      return;
    }
    const ask = `${day}|${timeWanted}`;
    if (!askedMatch || askApplied.current === ask) return;
    askApplied.current = ask;
    setSlotUtc(askedMatch.slot?.utc ?? null);
  }, [timeWanted, askedMatch, day]);

  /*
   * GRW-198 — who is in each chair, refreshed while the sheet is open.
   *
   * A salon moves: by the time the receptionist has found the client and
   * picked a service, a chair may have freed. Re-read on entering the stylist
   * step rather than once on open, so the answer is current at the moment it
   * is acted on. Walk-ins only — "later" is a question about a different day.
   */
  const [chairs, setChairs] = useState<ChairNow[]>([]);

  // Jira GRW-235 — only this branch's people, when there is a branch to choose.
  const branchProviders = useMemo(
    () => (providers ?? []).filter((p) => !listBranch || !p.locationId || p.locationId === listBranch),
    [providers, listBranch],
  );
  /**
   * Jira GRW-456 — a branch with nobody on its team yet.
   *
   * "Whoever is free" was still offered there, and still chosen by default, with nobody to be free: every save
   * through it came back 400 "No staff member can perform that service", and the refusal did not say what to do
   * instead. On a new branch — exactly where a desk is most likely to be taking its first payment — that was the
   * whole screen's answer.
   *
   * `providers` is `null` until the roster has arrived, which is not the same as an empty one, so the sentence
   * and the chip only change once there is a real answer.
   */
  const noStaffHere = providers !== null && branchProviders.length === 0;

  /**
   * Jira GRW-461 — and of those, the ones who can do what was picked.
   *
   * The walk-in write chooses the chair with `listProvidersForService` on the FIRST picked service and
   * refuses when nobody comes back. This sheet never asked, so at a branch where Nisha does hair and the desk
   * picked Hair Botox it offered Nisha, said "1 free", and the save answered 400.
   *
   * The first service only, matching the write exactly: a multi-service walk-in runs on one chair and is
   * sorted out at checkout, so asking for somebody who can do the whole basket would refuse visits the server
   * would have accepted — a disagreement in the other direction.
   *
   * `null` is "not asked yet or not answered", never "nobody": a failed call must not empty the chair list.
   */
  const [skilled, setSkilled] = useState<Set<string> | null>(null);
  const firstServiceId = picked[0]?.serviceId ?? null;

  useEffect(() => {
    if (later || !firstServiceId) {
      setSkilled(null);
      return;
    }
    let cancelled = false;
    setSkilled(null);
    void api
      .providers({ service: firstServiceId, location: listBranch })
      .then((rows) => {
        if (!cancelled) setSkilled(new Set(rows.map((p) => p.id)));
      })
      .catch(() => {
        if (!cancelled) setSkilled(null);
      });
    return () => {
      cancelled = true;
    };
  }, [later, firstServiceId, listBranch]);

  /** The chairs actually on offer: this branch's people, narrowed to the ones who can do it once that is known. */
  const ableProviders = skilled === null ? branchProviders : branchProviders.filter((p) => skilled.has(p.id));

  /** Jira GRW-461 — staff here, but none of them can do this. Distinct from `noStaffHere`, which is nobody at all. */
  const noOneCanDoIt = skilled !== null && branchProviders.length > 0 && ableProviders.length === 0;

  // The chairs, and the free count, counted over the people actually on offer (GRW-461 narrowed that set):
  // "2 free" must never include somebody who cannot do the thing that was picked.
  const branchChairs = chairs.filter((c) => ableProviders.some((p) => p.id === c.schedulableId));
  const freeCount = branchChairs.length > 0 ? branchChairs.filter((c) => c.free).length : null;

  /*
   * Jira GRW-461 — a stylist chosen before the service changed under them.
   *
   * Swapping the first service re-asks who can do it, and the person already picked may not be on the new
   * answer. Leaving them selected would be a pick the save refuses, which is the whole defect.
   */
  useEffect(() => {
    if (!schedulableId || skilled === null) return;
    if (!skilled.has(schedulableId)) setSchedulableId(null);
  }, [schedulableId, skilled]);
  /*
   * Record payment can still be settled: it is a sale at the counter, which is what "No stylist" (GRW-293) is
   * for. So that becomes the choice rather than a chip that can only be refused.
   */
  useEffect(() => {
    if (forPayment && noStaffHere) setNoStylist(true);
  }, [forPayment, noStaffHere]);

  /**
   * Jira GRW-458 — nobody can take them now: every chair busy, or no chairs at this branch at all.
   *
   * This decides which of the two outcomes leads, so it must not fire on a half-loaded screen. `freeCount`
   * is `null` while the chair list is on its way, which is not the same answer as zero; `noStaffHere` above
   * carries the same care about `providers`, which is why it is read rather than re-derived.
   */
  const noChairFree = freeCount === 0 || noStaffHere || noOneCanDoIt;
  /** Hoisted out of the tray: the chips above the button and the button itself have to agree about this. */
  const queueOffered = !later && !reclaim && !forPayment;
  /** The same question with the time taken out of it: may this visit wait at all, whatever it is set to now? */
  const canQueue = onPage && !reclaim && !forPayment;
  /** A page decides the outcome with chips; the sheet still decides it by which of two buttons is pressed. */
  const pageOutcome = onPage && queueOffered;
  const outcome = outcomeWanted ?? (noChairFree ? 'queue' : 'start');
  const queueing = pageOutcome && outcome === 'queue';

  useEffect(() => {
    if (later || !(pageForm ? onForm : stage.step === 'details')) return;
    let cancelled = false;
    void api
      .chairs()
      .then((r) => {
        if (!cancelled) setChairs(r.chairs);
      })
      .catch(() => {
        // The chips fall back to bare names, which is what they were before.
        if (!cancelled) setChairs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [later, stage.step, onForm, pageForm]);

  /**
   * Jira GRW-222 — into the waiting queue instead of a chair.
   *
   * For a busy salon where nobody is free yet: the person is standing at the
   * desk, so this IS their arrival, and "Give to staff" on Home starts the visit
   * later. The same attempt key as a walk-in, so a retried tap is one place in
   * line.
   */
  /** Why the visit's payment failed: "may already be saved" stays until the server has answered. */
  const payFailed = (reason: string | null) => [payLost.current && tPay(payLost.current.words), reason].filter(Boolean).join(' ') || nv.paymentNotSaved;
  /**
   * Jira GRW-290 — settle the visit with the amounts and mode on this screen.
   *
   * One checkout: the first leg is the appointment and the rest ride along as
   * group members, exactly as the till did. Lines and legs are in the same
   * order — `recordWalkIn` writes one leg per `serviceIds` entry, in order.
   *
   * QA 2026-12-29 — it goes with this form's key, so after a lost response the
   * same payment is answered as taken. A 409 is then somebody else's payment,
   * or this one changed since: said as it is, never shown as paid.
   */
  const payFor = async (client: PickedClient, visit: WalkInDone) => {
    // QA 2026-11-17 (finding 1) — not while this bill's points are still being asked.
    if (pointsChecking) return;
    let settledRewards: VisitRewards | null = null;
    const amounts = picked.map((item) => rupeesToMinor(item.paidRupees) ?? 0);
    const [first, ...rest] = visit.legIds;
    if (!first || visit.legIds.length !== amounts.length) {
      setStage({ step: 'error', client, message: nv.paymentNotSaved });
      return;
    }
    /*
     * Jira GRW-292 — whatever was added beside a combo goes in as
     * `extraServices`: new rows on this same visit, checkout's own
     * mechanism for something sold in the chair beyond what was booked.
     * `checkoutAppointment` refuses the whole request unless `first` is
     * still `confirmed`, so a retry either creates these exactly once or
     * not at all.
     */
    const extraServices = extras.map((item) => ({
      serviceId: item.serviceId,
      paidAmountMinor: rupeesToMinor(item.paidRupees) ?? 0,
      ...(item.pkg ? { offerId: item.pkg.id } : {}),
    }));
    const knownOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    try {
      /*
       * Jira GRW-648 — the lines go in at their own prices and the points come off them server-side, the
       * same way the counter sends a bill. `settledRewards` is what it did to the balance, for the receipt.
       */
      settledRewards =
        (
          await guardLargeAmount((confirmed) =>
            api.checkout(first, {
              paidAmountMinor: amounts[0],
              paymentMode,
              groupMembers: rest.map((appointmentId, i) => ({ appointmentId, paidAmountMinor: amounts[i + 1]! })),
              ...(extraServices.length > 0 ? { extraServices } : {}),
              ...(redeemPoints > 0 ? { redeemPoints } : {}),
              idempotencyKey: attemptKey,
              ...(confirmed ? { confirmLargeAmount: true } : {}),
            }),
          )
        ).rewards ?? null;
    } catch (error) {
      if (error instanceof LargeAmountDeclined) {
        setStage({ step: 'error', client, message: payLost.current ? payFailed(null) : nv.amountNotSaved });
        return;
      }
      payLost.current = lostAfter(payLost.current, { key: attemptKey, words: 'noAnswerVisit' }, error, knownOffline);
      setStage({
        step: 'error',
        client,
        message: payFailed(error instanceof ApiError && !noAnswer(error) ? error.message : null),
      });
      return;
    }
    router.refresh();
    const billNo = billGoesByNumber(areas) ? await billNumberWithin(visit.appointmentId, { issue: true }) : null;
    setStage(withBill({
      step: 'paid',
      billNo,
      client,
      result: visit,
      // What the customer actually handed over. With points on the bill that is less than the lines come to.
      totalMinor:
        amounts.reduce((a, b) => a + b, 0) + extraServices.reduce((sum, e) => sum + e.paidAmountMinor, 0) - redeemMinor,
      mode: paymentMode,
      rewards: settledRewards,
    }));
  };

  /** After Restore: the form as it was typed, for the person to save again — anything on it may have changed since. */
  const keepForm = (client: PickedClient) => setStage(pageForm && !paysToken ? { step: 'client' } : { step: 'details', client });

  const queueIt = async (client: PickedClient) => {
    // Jira GRW-284 — no services is fine: a token by name alone, services at payment.
    dropCarry();
    setStage({ step: 'saving', client });
    try {
      const entry = await api.addToQueue({
        ...(client.kind === 'existing'
          ? { customerId: client.id }
          : { customerName: client.name, ...(client.phone ? { customerPhone: client.phone } : {}) }),
        serviceIds: [...picked, ...extras].map((p) => p.serviceId),
        ...(offerId ? { offerId } : {}),
        idempotencyKey: attemptKey,
        // Jira GRW-244 — they wait at the branch picked above, not at the main one.
        ...atBranch,
      });
      router.refresh();
      setStage({ step: 'queued', client, tokenNo: entry.tokenNo, confirm: confirmFor({ startAt: null, tokenNo: entry.tokenNo, schedulableId: null }) });
    } catch (error) {
      setRefused(deletedCustomer(error, () => keepForm(client)));
      setStage({ step: 'error', client, message: error instanceof ApiError ? error.message : nv.saveUnknown });
    }
  };

  /**
   * Round 6 (F1) — this bill, handed to the till that "Add products to this bill" opens. Nothing is checked or flagged here.
   * Round 7 — a package only while its combo is on (C2: an offer with no amount is its services at theirs); for this tenant and this
   * person only (S1). This form's key does not go: the till sends another kind of request, under its own key, and the link is there
   * only while nothing this form sent can be saved (C1).
   */
  const carryNow = () => {
    const who = selected ?? (realName(newName) ? ({ kind: 'new', name: newName.trim(), phone: toStoredPhone(newPhone) ?? '' } as const) : null);
    carryToTill(
      {
        branch: listBranch ?? null,
        lines: carriedLines(picked, extras, comboActive && offerId ? { id: offerId, title: comboTitle ?? nv.combo, priceMinor: comboPriceMinor, typed: comboAmountText } : null),
        stylist: noStylist ? null : schedulableId,
        client: !who ? null : who.kind === 'existing' ? { kind: 'existing', id: who.id, name: who.name, phone: who.phone } : { kind: 'named', name: who.name, phone: who.phone || null },
      },
      { tenantId: session?.tenantId, userId: session?.userId },
    );
  };

  /** The single page's person: the one picked from the search, or the typed name and phone — null (fields flagged) while neither is usable. */
  const pageClient = (): PickedClient | null => {
    if (selected) return selected;
    if (!realName(newName)) {
      setNameError(true);
      return null;
    }
    const phoneProblem = checkPhone(newPhone, { required: later });
    if (phoneProblem) {
      setPhoneError(phoneProblem);
      return null;
    }
    return { kind: 'new', name: newName.trim(), phone: toStoredPhone(newPhone) ?? '' };
  };

  /**
   * Record payment: Mark done stays pressable, so that pressing it with something missing can say what.
   * Flags every missing field, takes the eye to the first one from the top of the page, and returns the
   * client only when there is nothing left to fill in.
   */
  /** Takes the eye to a field that needs fixing, on the next render (it may only mount on that render). */
  const bringIntoView = (find: () => HTMLElement | null) => {
    const run = () => {
      const target = find();
      if (!target) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
      // Not the service search: focusing it would raise the keyboard over the menu the person has to look at.
      if (target.id !== 'wi-services') target.focus({ preventScroll: true });
    };
    window.setTimeout(run, 0);
  };

  /*
   * A returning client with no number gives one at the counter. It is saved to their record BEFORE the visit, so a
   * number the salon cannot take — half-typed, or already another client's — stops the visit with the field saying
   * why, rather than the visit going through and the number being lost after it. The server names the other client
   * (409 `phone_in_use`), and its sentence is shown as it is, as the client profile does.
   */
  const withPickedPhone = async (client: PickedClient): Promise<PickedClient | null> => {
    if (client.kind !== 'existing' || client.phone || !pickedPhone.trim()) return client;
    const problem = checkPhone(pickedPhone, { required: false });
    if (problem) {
      setPickedPhoneError(problem);
      bringIntoView(() => document.getElementById('wi-picked-phone'));
      return null;
    }
    setPhoneSaving(true);
    try {
      const updated = await api.updateCustomer(client.id, { phone: toStoredPhone(pickedPhone) ?? null });
      const next: PickedClient = { ...client, phone: updated.waPhone };
      setSelected(next);
      return next;
    } catch (err) {
      setPickedPhoneError(err instanceof ApiError ? err.message : nv.saveUnknown);
      bringIntoView(() => document.getElementById('wi-picked-phone'));
      return null;
    } finally {
      setPhoneSaving(false);
    }
  };

  /** The page's one way forward: who it is (and their new number, if any), then the visit. */
  const thenVisit = async (client: PickedClient | null, visit: (c: PickedClient) => Promise<void>) => {
    if (!client) return;
    const ready = await withPickedPhone(client);
    if (ready) await visit(ready);
  };

  // `known`: paying a token, whose client is the token's and has no fields to check.
  const checkBeforeMarkDone = (known?: PickedClient): PickedClient | null => {
    const client = known ?? pageClient();
    const noServices = picked.length === 0;
    if (noServices) setServicesError(true);
    const firstBadAmount = !noServices && !amountsValid;
    if (client && !noServices && !firstBadAmount) return client;
    // The fields behind "Add name and number" mount on the next render, so look for the target after it.
    bringIntoView(() =>
      !client
        ? document.getElementById(realName(newName) ? 'wi-phone' : 'wi-name')
        : noServices
          ? document.getElementById('wi-services')
          : document.querySelector<HTMLElement>('.wi-amount input[aria-invalid="true"]'),
    );
    return null;
  };

  /** What a counter sale is sent. One package goes as the bill's `offerId`; with more, each line names its own, as the desk's till sends them. */
  const billedLegs = () => {
    const more = extras.some((x) => x.pkg);
    const leg = (item: PickedItem, pkgId?: string | null) => ({ serviceId: item.serviceId, paidAmountMinor: rupeesToMinor(item.paidRupees) ?? 0, ...(pkgId ? { offerId: pkgId } : {}) });
    return {
      services: [...picked.map((x) => leg(x, more ? offerId : null)), ...extras.map((x) => leg(x, x.pkg?.id))],
      ...(offerId && !more ? { offerId } : {}),
    };
  };

  /*
   * QA Q1b (Jira GRW-806, AC-6, BR-1) — the one-page form rings up walk-ins too (861–1100px, and `?full=1`): a walk-in's bill for a guest with
   * a booking still open today is asked "Is this the same visit?" here as on the till. Today's list is read when the guest is picked (never
   * waited for by the save), else the kept copy. Yes opens the booking's payment; No saves the walk-in and is not asked again for this bill.
   */
  const keptHere = useOfflineOrders();
  const [sameVisit, setSameVisit] = useState<{ visit: DayVisit; day: string; client: PickedClient } | null>(null);
  const [sameStuck, setSameStuck] = useState(false);
  /*
   * Review R7-3 — per bill and per guest, as the till's `attemptKey` is: "No" is for this guest on this bill (another guest picked is asked
   * again), and the list is read again for each guest and while the form stays open (a booking paid or made since is seen), never waited for.
   */
  const notSameVisit = useRef<string | null>(null);
  const dayList = useRef<{ key: string; read: DayListRead } | null>(null);
  const askBranch = forPayment && !paysToken ? (listBranch ?? null) : null;
  const guestNamed = stage.step !== 'client' || Boolean(selected) || newName.trim().length >= 2;
  const guestKey = (c: { kind?: string; id?: string | null; name?: string | null } | null) => (c?.kind === 'existing' && c.id ? `id:${c.id}` : `name:${(c?.name ?? '').trim().toLowerCase()}`);
  const guestNow = selected ? guestKey(selected) : guestKey({ name: newName });
  const listKey = askBranch ? `${askBranch}|${attemptKey}|${guestNow}` : null;
  const [listTick, setListTick] = useState(0);
  useEffect(() => {
    if (!askBranch || !guestNamed) return;
    const every = window.setInterval(() => setListTick((n) => n + 1), DAY_LIST_FRESH_MS);
    return () => window.clearInterval(every);
  }, [askBranch, guestNamed]);
  useEffect(() => {
    if (!askBranch || !listKey || !guestNamed || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    const key = `${listKey}|${listTick}`;
    if (dayList.current?.key === key) return;
    // Until the new read is back, the last one of this guest and bill answers.
    const before = dayList.current?.key.startsWith(`${listKey}|`) ? dayList.current.read : null;
    const read = readDayList(() => api.tillBookings(askBranch));
    dayList.current = { key, read: { now: () => read.now() ?? before?.now() ?? null } };
  }, [askBranch, listKey, guestNamed, listTick]);
  const sameVisitOf = async (client: PickedClient): Promise<{ visit: DayVisit; day: string } | null> => {
    if (!askBranch || later || savedVisit || notSameVisit.current === `${attemptKey}|${guestKey(client)}`) return null;
    const listed = dayList.current?.key.startsWith(`${askBranch}|${attemptKey}|`) ? dayList.current.read.now() : null;
    const day = listed ?? (await readBookings(askBranch).catch(() => null));
    const same = day ? sameVisitAs(day.bookings, { id: client.kind === 'existing' ? client.id : null, name: client.name }, paidHere(keptHere)) : null;
    return same && day ? { visit: same, day: day.day } : null;
  };
  const tb = useTranslations('tillBookings');
  const visitTime = (iso: string) => clockWords(iso, locale, timezone);
  // On the way out by default: the booking — one visit is never billed twice.
  // QA-B1 — the booking is the main answer, with the focus; "No" is pressed twice. QA-A — Yes takes the form's services with it, as extras.
  const sameVisitDialog = sameVisit ? (
    <SameVisitDialog
      title={tb('sameTitle')}
      body={tb('sameBody', { name: sameVisit.visit.guest ?? '', time: visitTime(sameVisit.visit.startAt), services: sameVisit.visit.services.map((x) => x.name).join(', ') })}
      onNo={() => {
        const { client } = sameVisit;
        notSameVisit.current = `${attemptKey}|${guestKey(client)}`;
        setSameVisit(null);
        void submit(client);
      }}
      onYes={() => {
        const { visit: booked, day } = sameVisit;
        setSameVisit(null);
        const formLines = [...picked, ...extras].map((x) => {
          const paid = rupeesToMinor(x.paidRupees);
          const list = Number(x.priceMinor ?? 0);
          return { serviceId: x.serviceId, name: x.name, priceMinor: list, ...(paid !== null && paid !== undefined && paid !== list ? { paidMinor: paid } : {}) };
        });
        // QR-1 — never a bare booking bill: with nowhere to keep the lines, this bill stays open and says why.
        if (!keepForBooking(booked.id, formLines, { tenantId: session?.tenantId, userId: session?.userId })) {
          setSameStuck(true);
          return;
        }
        router.push(`/appointments/new?purpose=payment&visit=${encodeURIComponent(booked.id)}&on=${day}${formLines.length > 0 ? `&${SAME_VISIT_PARAM}=1` : ''}`);
      }}
      onClose={() => setSameVisit(null)}
    />
  ) : null;

  const submit = async (client: PickedClient) => {
    // QA 2026-12-29 — the points never answered: said, and asked again. An earlier send that may be saved keeps its own words.
    if (pointsLate) {
      askPointsAgain();
      const kept = savedVisit ? { message: payFailed(null) } : (sentBefore.current ?? { message: tPay('noQuote') });
      setStage({ step: 'error', client, ...kept });
      return;
    }
    if (pointsChecking) return;
    if (picked.length === 0) return;
    if (later && !slotUtc) return;
    const same = await sameVisitOf(client);
    if (same) {
      setSameVisit({ ...same, client });
      return;
    }
    // Round 7 (C1) — this form's own bill is on its way: one handed to the till before (then Back) is not a second one.
    dropCarry();
    setStage({ step: 'saving', client });
    try {
      if (later) {
        const booked = await api.createBooking({
          ...(client.kind === 'existing'
            ? { customerId: client.id }
            : { customerName: client.name, customerPhone: client.phone }),
          // Jira GRW-297 — an extra beside a combo books as its own leg,
          // priced at its own service's list price; the server only prices
          // the combo's own legs off `offerId`.
          serviceIds: [...picked, ...extras].map((p) => p.serviceId),
          ...(offerId ? { offerId } : {}),
          startAt: slotUtc!,
          ...(schedulableId ? { schedulableId } : {}),
          ...atBranch,
        });
        router.refresh();
        setStage({
          step: 'done',
          client,
          result: {
            appointmentId: booked.appointmentId,
            customerId: booked.customerId,
            legIds: booked.appointmentIds,
            schedulableId: booked.schedulableId,
            startAt: booked.startAt,
            overlapping: false,
            ...(booked.clientAlsoBooked ? { clientAlsoBooked: booked.clientAlsoBooked } : {}),
          },
          confirm: confirmFor({ startAt: booked.startAt, tokenNo: null, schedulableId: booked.schedulableId }),
        });
        return;
      }

      /*
       * Jira GRW-293 (epic GRW-283) — "No stylist": one call, born paid,
       * born settled. Not the `createWalkIn` + `payFor` pair below — there is
       * no chair to walk in to, and `recordCounterSale`'s whole point is that
       * it never writes a hold or an allocation. `noStylist` can only be true
       * under `forPayment` (the chip only renders there), so this is checked
       * before the `savedVisit` retry path, which is that pair's own concern.
       */
      /*
       * Jira GRW-403 — paying a waiting token. One call whoever did it: the counter sale records the visit (with
       * that stylist, or with nobody) and closes the token, retry-safe on the same key. No `location`: the visit is
       * at the branch the token was issued at, and the server says so.
       */
      if (paysToken) {
        const result = await guardLargeAmount((confirmed) =>
          api.recordCounterSale({
            queueEntryId: paysToken.id,
            ...billedLegs(),
            ...(noStylist || !schedulableId ? { noStylist: true as const } : { schedulableId }),
            paymentMode,
            idempotencyKey: attemptKey,
              ...(redeemPoints > 0 ? { redeemPoints } : {}),
              ...(confirmed ? { confirmLargeAmount: true } : {}),
          }),
        );
        router.refresh();
        const billNo = billGoesByNumber(areas) ? await billNumberWithin(result.appointmentId, { issue: true }) : null;
        setStage(withBill({
          step: 'paid',
          billNo,
          client,
          result: {
            appointmentId: result.appointmentId,
            customerId: result.customerId!, // a client is always named here: this sheet never sends a delivery app
            legIds: result.legs.map((l) => l.appointmentId),
            schedulableId: result.schedulableId,
            startAt: result.startAt,
            overlapping: result.overlapping,
            tokenNo: result.tokenNo ?? paysToken.tokenNo,
          },
          // The legs come back NET of a reward discount, so this is what was collected.
          totalMinor: result.legs.reduce((sum, l) => sum + l.paidAmountMinor, 0),
          mode: paymentMode,
          rewards: result.rewards ?? null,
        }));
        return;
      }

      if (forPayment && noStylist) {
        const result = await guardLargeAmount((confirmed) =>
          api.recordCounterSale({
            ...(client.kind === 'existing'
              ? { customerId: client.id }
              : { customerName: client.name, ...(client.phone ? { customerPhone: client.phone } : {}) }),
            ...billedLegs(),
            noStylist: true,
            paymentMode,
            idempotencyKey: attemptKey,
            ...atBranch,
              ...(redeemPoints > 0 ? { redeemPoints } : {}),
              ...(confirmed ? { confirmLargeAmount: true } : {}),
          }),
        );
        router.refresh();
        const billNo = billGoesByNumber(areas) ? await billNumberWithin(result.appointmentId, { issue: true }) : null;
        setStage(withBill({
          step: 'paid',
          billNo,
          client,
          result: {
            appointmentId: result.appointmentId,
            customerId: result.customerId!,
            legIds: result.legs.map((l) => l.appointmentId),
            schedulableId: null,
            startAt: result.startAt,
            overlapping: false,
            tokenNo: result.tokenNo,
          },
          // The legs come back NET of a reward discount, so this is what was collected.
          totalMinor: result.legs.reduce((sum, l) => sum + l.paidAmountMinor, 0),
          mode: paymentMode,
          rewards: result.rewards ?? null,
        }));
        return;
      }

      if (forPayment && savedVisit) {
        await payFor(client, savedVisit);
        return;
      }

      const result = await api.createWalkIn({
        ...(client.kind === 'existing'
          ? { customerId: client.id }
          : { customerName: client.name, ...(client.phone ? { customerPhone: client.phone } : {}) }),
        /*
         * Jira GRW-297 — plain Walk-in now books an extra as its own leg,
         * same reasoning as `later` above. Record payment (forPayment) does
         * NOT merge it here: `payFor` below settles it through checkout's
         * own `extraServices`, unrelated to `offerId`/combo pricing, so
         * folding it into this call would book — and pay for — it twice.
         */
        serviceIds: (forPayment ? picked : [...picked, ...extras]).map((p) => p.serviceId),
        ...(offerId ? { offerId } : {}),
        ...(schedulableId ? { schedulableId } : {}),
        ...(reclaim && schedulableId ? { reclaimAppointmentId: reclaim } : {}),
        ...atBranch,
        idempotencyKey: attemptKey,
      });
      router.refresh();
      const recorded: WalkInDone = {
        appointmentId: result.appointmentId,
        customerId: result.customerId,
        legIds: result.legs.map((l) => l.appointmentId),
        schedulableId: result.schedulableId,
        startAt: result.startAt,
        overlapping: result.overlapping,
        tokenNo: result.tokenNo,
      };
      /*
       * Jira GRW-290 — Record payment settles on this screen: no till, no
       * "Recorded" stop. The visit is remembered first, so a failed payment
       * is retried against it and never records a second visit.
       */
      if (forPayment) {
        setSavedVisit(recorded);
        await payFor(client, recorded);
        return;
      }
      // A walk-in that has just started gets no message: `confirmFor` answers null for it.
      setStage({
        step: 'done',
        client,
        result: recorded,
        confirm: confirmFor({ startAt: later ? recorded.startAt : null, tokenNo: recorded.tokenNo ?? null, schedulableId: recorded.schedulableId }),
      });
    } catch (error) {
      // Jira GRW-480 — "Check again" on a large amount: nothing was saved, and the sheet says so.
      if (error instanceof LargeAmountDeclined) {
        setStage({ step: 'error', client, message: nv.amountNotSaved });
        return;
      }
      /*
       * Only the API's own message reaches the receptionist.
       *
       * This read `error instanceof Error ? error.message : …`, and a dropped
       * connection IS an Error — so a network failure showed the raw browser
       * string "Failed to fetch" and the written copy was never seen. Worse,
       * `saveFailed` says "That did not save… try again", which after a lost
       * RESPONSE is false and instructs the retry that duplicates the visit.
       *
       * `ApiError` means the server answered and explained itself; anything
       * else means we do not know whether it saved, and must say so.
       */
      /*
       * A taken slot is not an error to read, it is a slot to re-pick.
       *
       * `BookingConflictError` is any 409, which for an advance booking means
       * the time went while the receptionist was typing. Dropping them back on
       * the time step with the list refreshed is the scripted recovery; leaving
       * them on an error screen would make them start the client over.
       */
      // Jira GRW-478 — only a lost slot; any other 409 (a client mid-erasure, a repeated request) is a sentence to read.
      if (later && error instanceof BookingConflictError && error.code === 'slot_taken') {
        setSlotUtc(null);
        setSlots(null);
        setStage(pageForm ? { step: 'client' } : { step: 'when', client });
        setSlotError(nv.slotTaken);
        return;
      }
      setRefused(deletedCustomer(error, () => keepForm(client)));
      const changed = changedWords(error, tPay, salesMenu);
      if (changed) sentBefore.current = { message: changed, changed: true };
      else if (noAnswer(error) && !sentBefore.current?.changed) sentBefore.current = { message: nv.saveUnknown };
      setStage({
        step: 'error',
        client,
        message: changed ?? (error instanceof ApiError ? error.message : nv.saveUnknown),
        ...(changed ? { changed: true } : {}),
      });
    }
  };

  /*
   * Owner, 2026-10-07 — the WhatsApp bill, from what Mark done recorded: singles at what was charged, a package at
   * its amount with what its services cost separately, the branch named only where there is more than one.
   *
   * Built ONCE, as the payment lands, from the state Mark done was pressed with, and kept on the stage. Every payment
   * path calls `router.refresh()`, and on a token's page that re-runs the route: the token is no longer waiting, so it
   * comes back undefined and with it the token's branch — a bill rebuilt on each render could change branch, or lose
   * its stylist when the branch's people reload, after the client has already seen it.
   */
  const withBill = (paid: Omit<Extract<Stage, { step: 'paid' }>, 'bill'>): Stage => ({ ...paid, bill: billFor(paid) });
  const billFor = (paid: Omit<Extract<Stage, { step: 'paid' }>, 'bill'>): ReceiptRow[] => {
    const all = session?.branches ?? [];
    const activeBranchId = paysToken?.locationId ?? listBranch ?? all[0]?.id ?? null;
    const branchName = all.length > 1 ? (all.find((b) => b.id === activeBranchId)?.name ?? null) : null;
    const googleReviewUrl = all.find((b) => b.id === activeBranchId)?.googleReviewUrl ?? null;
    // Owner, 2026-12-01 — the business's return and exchange line. No bill number here: this bill is built in the same
    // moment as the payment, and the visit's number is given when its bill is printed or sent from the till.
    const returnLine = nv.returnLine(all.find((b) => b.id === activeBranchId)?.returnLine);
    // The day, then the time as this screen's own clock writes it ("1:37 PM"; `formatTime`'s en-IN gives "1:37 pm").
    const day = new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(paid.result.startAt));
    const time = clockTime(paid.result.startAt);
    const when = `${day}, ${time}`;
    const lineOf = (item: PickedItem) => ({ name: item.name, amountMinor: rupeesToMinor(item.paidRupees) ?? 0 });
    const stylist = paid.result.schedulableId ? (providers?.find((p) => p.id === paid.result.schedulableId)?.displayName ?? null) : null;
    return receiptRows(
      {
        businessName: session?.businessName ?? null,
        branchName,
        when,
        // Owner, 2026-12-02 — a shop's bill goes by its bill number (billGoesByNumber); a salon's queue by its token.
        billNo: paid.billNo ?? null,
        tokenNo: tokenOnBill(billGoesByNumber(areas), paid.billNo, paid.result.tokenNo ?? null),
        stylist,
        singles: (comboActive ? extras.filter((x) => !x.pkg) : picked).map(lineOf),
        pkgs: packagesBeside(extras).map((p) => ({
          title: p.title,
          services: p.legs.map((x) => x.name),
          paidMinor: rupeesToMinor(p.typed) ?? 0,
          separateMinor: Number(totalMinor(p.legs, null)),
        })),
        pkg: comboActive
          ? {
              title: comboTitle ?? nv.combo,
              services: picked.map((x) => x.name),
              paidMinor: rupeesToMinor(comboAmountText) ?? 0,
              separateMinor: comboListMinor,
            }
          : null,
        totalMinor: paid.totalMinor,
        paidBy: PAYMENT_MODES.some((m) => m.value === paid.mode) ? tcr(`pay.${paid.mode}`) : paid.mode,
        /* Jira GRW-648 — the points this bill spent, what it earned, and what the client now has. */
        ...(paid.rewards
          ? {
              rewards: {
                earnedPoints: paid.rewards.earnedPoints,
                redeemedPoints: paid.rewards.redeemedPoints,
                redeemedMinor: paid.rewards.discountMinor,
                ...(paid.rewards.balanceAfter !== null ? { balancePoints: paid.rewards.balanceAfter } : {}),
                // The rate, so the balance line can say what it is worth (owner, 2026-10-28).
                ...(paid.rewards.pointValueMinor ? { pointValueMinor: paid.rewards.pointValueMinor } : {}),
                // And what the till would actually honour next time, so the line cannot promise more (QA 2026-10-28).
                ...(paid.rewards.spendableAfter !== undefined ? { spendableAfter: paid.rewards.spendableAfter } : {}),
                ...(paid.rewards.minRedeemPoints !== undefined ? { minRedeemPoints: paid.rewards.minRedeemPoints } : {}),
                // The date on that promise, in the salon's zone and the reader's language (QA 2026-10-27, L4).
                ...(paid.rewards.expiring
                  ? { expiringPoints: paid.rewards.expiring.points, expiringOn: formatDate(paid.rewards.expiring.atISO, timezone, locale) }
                  : {}),
              },
            }
          : {}),
        googleReviewUrl,
        // Owner, 2026-12-26 — the business's Instagram and Facebook pages, and its own thank-you note in place of the standard one.
        ...thankYouFrom(all.find((b) => b.id === activeBranchId)),
        returnLine,
      },
      {
        title: nv.receiptTitle,
        thanks: nv.receiptThanks,
        services: nv.receiptServices,
        token: nv.token,
        billNo: nv.receiptBillNo,
        stylist: (name) => nv.receiptStylist(providerNoun, name),
        packageName: nv.receiptPackage,
        separately: nv.receiptSeparately,
        total: nv.receiptTotal,
        saved: nv.receiptSaved,
        paidBy: nv.receiptPaidBy,
        seeYou: nv.receiptSeeYou,
        reviewPrompt: nv.receiptReviewPrompt,
        followUs: nv.receiptFollowUs,
        // The till's own words, deliberately: one wording for points wherever a bill is settled.
        rewardsTitle: tRewards('receiptTitle'),
        rewardRedeemed: (points, amount) => tRewards('receiptUsed', { points, amount }),
        rewardEarned: (points) => tRewards('receiptEarned', { points }),
        rewardBalance: (points, worth) => (worth ? tRewards('receiptBalance', { points, worth }) : tRewards('receiptBalanceOnly', { points })),
        rewardExpiry: (points, date) => tRewards('receiptExpiry', { points, date }),
      },
      (minor) => formatMoney(String(minor)),
    );
  };

  /**
   * The confirmation to hand the client: what was booked, or what they are waiting for.
   *
   * Only where there is something worth sending — a day and time they will have to remember, or a token
   * number they are holding. A walk-in starting now gets nothing: they are standing at the counter.
   *
   * No services and no total on it (owner, 2026-10-07): a visit grows, and a message quoting ₹300 against a
   * bill of ₹800 is an argument at the counter that the message started. Money goes on the receipt, which is
   * written once the work is done.
   */
  const confirmFor = (opts: { startAt: string | null; tokenNo: number | null; schedulableId: string | null }): ReceiptRow[] | null => {
    if (!opts.startAt && opts.tokenNo === null) return null;
    const all = session?.branches ?? [];
    const branchName = all.length > 1 ? (all.find((b) => b.id === listBranch)?.name ?? null) : null;
    const when = opts.startAt
      ? `${formatDateWithWeekday(opts.startAt, timezone, { withYear: false, locale })} · ${clockTime(opts.startAt)}`
      : null;
    const stylist = opts.schedulableId ? (providers?.find((p) => p.id === opts.schedulableId)?.displayName ?? null) : null;
    return confirmRows(
      { businessName: session?.businessName ?? null, branchName, when, tokenNo: opts.tokenNo, stylist },
      {
        title: opts.startAt ? nv.confirmBooked : nv.confirmQueued,
        token: nv.token,
        stylist: (name: string) => nv.receiptStylist(providerNoun, name),
        seeYou: opts.startAt ? nv.confirmSeeThen : nv.confirmSeeSoon,
      },
    );
  };

  const busy = stage.step === 'saving' || phoneSaving;
  /* Jira GRW-648 — the counter's own row, from the one component both tills draw it with. */
  const redeemRow = <RedeemRow rewards={rewards} usePoints={usePoints} onToggle={toggleRedeem} disabled={busy} checking={pointsChecking} />;
  /** Jira GRW-290 — once a Record payment visit exists, its lines are what was written. */
  const linesLocked = forPayment && savedVisit !== null;
  /**
   * Round 7 (C1) — what this form sent may be saved: its visit is, or a send got no answer (the visit's, or its payment's), or an
   * earlier version of it is. The till would bill the same services again under its own key, so the link to it is not offered.
   */
  const mayBeSaved = savedVisit !== null || payLost.current !== null || sentBefore.current !== null;
  // Round 8 — who may take the bill the link hands over (`carryToTill` writes nothing without both).
  const canCarry = Boolean(session?.tenantId && session?.userId);
  const headSub =
    stage.step === 'client' || (pageForm && (stage.step === 'saving' || stage.step === 'error'))
      ? nv.whoIsThis(clientNoun.toLowerCase())
      : paysToken?.tokenNo
        ? `${nv.token(paysToken.tokenNo)} · ${clientName(stage.client)}`
        : clientName(stage.client);

  const serviceSearch = (
    <>
            {/* Same on the till: "Search 52 services or combos…" in the box says it, and the grid below shows it. */}
            {onPage ? null : (
              <h2 className="wi-section-label">
                {picked.length > 0 ? nv.addMore : nv.whichService}
              </h2>
            )}
            <div id="wi-services" className="picker-search">
              <input
                type="search"
                className={`wi-search-input wi-search-input-plain ${showServicesError ? 'field-invalid' : ''}`}
                placeholder={services === null ? nv.loadingServices : nv.searchServices(services.length) + (onPage && picked.length === 0 && extras.length === 0 ? ' *' : '')}
                aria-required={onPage ? true : undefined}
                aria-invalid={showServicesError || undefined}
                aria-label={picked.length > 0 ? nv.addMore : nv.whichService}
                value={serviceTerm}
                onChange={(e) => setServiceTerm(e.target.value)}
                disabled={busy || linesLocked}
              />
              <SearchClear value={serviceTerm} onClear={() => { setServiceTerm(''); }} />
            </div>
            {showServicesError ? (
              <div role="alert" className="field-error">
                {nv.servicesMissing}
              </div>
            ) : null}
            {billFull ? (
              <div role="alert" className="field-error">
                {nv.billFull(BILL_MAX_LINES)}
              </div>
            ) : null}
            {/* Kinds of service, one tap each: Hair, Skin, Nails. Only when there is something to choose between. */}
            {onPage && categories.length + (combos.length > 0 ? 1 : 0) > 1 ? (
              <div className="wi-chips wi-category-chips" role="group" aria-label={nv.serviceKinds}>
                {['', ...categories, ...(combos.length > 0 ? [PACKAGES_CHIP] : [])].map((c) => (
                  <button
                    key={c || 'all'}
                    type="button"
                    className={`wi-chip ${serviceCategory === c ? 'wi-chip-on' : ''}`}
                    aria-pressed={serviceCategory === c}
                    onClick={() => setServiceCategory(c)}
                  >
                    {c === PACKAGES_CHIP ? nv.packagesChip : c || nv.allServices}
                  </button>
                ))}
              </div>
            ) : null}
            {/*
              `wi-service-idle` folds the untyped list away on a phone (72-walk-in-sheet.css) — but ONLY when
              there are rows to fold. This box also holds what the screen says when there is nothing to list:
              "loading", and GRW-384 AC-03's "this branch has no services yet" with the owner's add-or-copy
              link. Hiding those leaves an empty search box and a dead button explaining nothing.
            */}
            <div
              className={`picker-results wi-service-results ${onPage ? 'wi-service-list' : ''} ${
                // A page browses: its menu is a few rows at a time, not 52, so it stays on screen. A sheet still
                // folds the untyped list away — it opens over something else and has no room to show one.
                !onPage && services !== null && services.length > 0 && serviceTerm.trim() === '' ? 'wi-service-idle' : ''
              }`}
            >
              {/*
                * The Packages chip: each package from the Packages tab as one row that toggles, like a service. Tapping
                * one puts its services on the bill at the package's one price; tapping it again takes the package off.
                */}
              {pagedPackages.map((o) => {
                const on = packageCount(o.id) > 0;
                const first = serviceById.get(o.serviceIds[0] ?? '');
                const price = o.comboPriceMinor ? formatMoney(o.comboPriceMinor) : nv.comboServices(o.serviceIds.length);
                /*
                 * Laid out exactly as a service row — photo, name over price, the ring at the end — with "View details"
                 * on the price line. The whole row is one toggle (`wi-card-hit`, stretched over it) and the link sits
                 * above that, so it can be a button of its own: a button cannot hold another button. What the row
                 * shows is hidden from a screen reader, which hears the toggle's own name instead, once.
                 */
                return (
                  <div key={`pkg-${o.id}`} className={`picker-row wi-row wi-card wi-card-pkg ${on ? 'wi-card-on' : ''}`}>
                    <button
                      type="button"
                      className="wi-card-hit"
                      aria-pressed={on}
                      aria-label={`${o.title}, ${price}`}
                      onClick={() => (on && !forPayment ? removeCombo() : applyCombo(o))}
                      disabled={busy || linesLocked}
                    />
                    <span className="wi-card-photo" aria-hidden="true">
                      {first ? <ServicePhoto service={first} size={44} /> : null}
                    </span>
                    <span className="wi-card-text">
                      <span className="picker-row-name" aria-hidden="true">
                        {o.title}
                      </span>
                      <span className="wi-pkg-line">
                        <span className="picker-row-meta" aria-hidden="true">
                          {price}
                        </span>
                        <span className="wi-pkg-dot" aria-hidden="true">
                          ·
                        </span>
                        <button
                          type="button"
                          className="wi-pkg-details"
                          aria-label={nv.viewDetailsOf(o.title)}
                          aria-haspopup="dialog"
                          onClick={() => setPkgDetailsId(o.id)}
                        >
                          {nv.viewDetails}
                        </button>
                      </span>
                    </span>
                    <span className="wi-card-tick" aria-hidden="true">
                      {packageCount(o.id) > 1 ? packageCount(o.id) : on ? <IconCheck /> : null}
                    </span>
                  </div>
                );
              })}
              {(packageMode ? [] : matchingCombos).map((o) => (
                <button
                  key={`combo-${o.id}`}
                  type="button"
                  className="picker-row wi-row"
                  onClick={() => applyCombo(o)}
                  disabled={busy || linesLocked}
                >
                  <span className="picker-row-name">
                    {o.title} <span className="wi-combo-tag">{nv.combo}</span>
                  </span>
                  <span className="picker-row-meta">
                    {o.comboPriceMinor ? formatMoney(o.comboPriceMinor) : nv.comboServices(o.serviceIds.length)}
                  </span>
                </button>
              ))}
              {pagedServices.map((s) => {
                /*
                 * A page's menu rows TOGGLE (owner, 2026-10-07): at a counter the same handful of services is rung
                 * up all day, so they are tapped rather than searched, and tapping one already on the list takes it
                 * off again. Once it is on, a counter takes the place of the tick, for the same service more than
                 * once — a parent and two children having a haircut (owner, 2026-10-07).
                 * New booking draws the same row: the search no longer clears when one is tapped, which is what lets
                 * a second and a third be added without typing the name again.
                 * A sheet keeps the plain row — one tap, straight onto the list, because it has no room for a menu.
                 */
                if (onPage) {
                  const count = countOnBill(s.id);
                  const full = picked.length + extras.length >= BILL_MAX_LINES;
                  return (
                    <div key={s.id} className={`picker-row wi-row wi-card ${count > 0 ? 'wi-card-on' : ''}`}>
                      <button
                        type="button"
                        className="wi-card-main"
                        aria-pressed={count > 0}
                        onClick={() => (count > 0 ? removeAllOf(s.id) : addOneMore(s))}
                        disabled={busy || linesLocked || (count === 0 && full)}
                      >
                        <span className="wi-card-photo">
                          <ServicePhoto service={s} size={44} />
                        </span>
                        <span className="wi-card-text">
                          <span className="picker-row-name">{s.name}</span>
                          <span className="picker-row-meta">{formatMoney(s.priceMinor)}</span>
                        </span>
                        {/* An empty ring until it is on the bill; then the counter beside it says how many. */}
                        {count === 0 ? <span className="wi-card-tick" aria-hidden="true" /> : null}
                      </button>
                      {count > 0 ? (
                        <span className="wi-qty" role="group" aria-label={nv.qtyOnBill(s.name, count)}>
                          <button
                            type="button"
                            className="wi-qty-btn"
                            aria-label={nv.oneLess(s.name)}
                            onClick={() => removeOneOf(s.id)}
                            disabled={busy || linesLocked}
                          >
                            <IconMinus />
                          </button>
                          <span className="wi-qty-n" aria-live="polite">
                            {count}
                          </span>
                          <button
                            type="button"
                            className="wi-qty-btn"
                            aria-label={nv.oneMore(s.name)}
                            onClick={() => addOneMore(s)}
                            disabled={busy || linesLocked || full}
                          >
                            <IconPlus />
                          </button>
                        </span>
                      ) : null}
                    </div>
                  );
                }
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="picker-row wi-row"
                    onClick={() => addService(s)}
                    disabled={busy || linesLocked}
                  >
                    <span className="picker-row-name">{s.name}</span>
                    <span className="picker-row-meta">{`${tmin('minutes', { count: s.durationMin })} · ${formatMoney(s.priceMinor)}`}</span>
                  </button>
                );
              })}
              {services === null ? (
                <div className="empty">{nv.loadingServices}</div>
              ) : services.length === 0 ? (
                // Jira GRW-384 (AC-03) — a branch opened with an empty menu says so, and the owner is shown where
                // to add or copy one; anyone else is told plainly why nothing is listed.
                branchNameOf(listBranch ?? undefined) ? (
                  <div className="empty">
                    {nv.noServicesAtBranch(branchNameOf(listBranch ?? undefined)!, servicesNoun.toLowerCase())}{' '}
                    {/* Jira GRW-409 — a link to the Services screen for whoever the nav offers it to (the shared rule), not `isOwner`. */}
                    {canSee('/services', session?.role as MemberRole | null | undefined, undefined, true, areas) ? <Link href={`/services?branch=${listBranch}`}>{nv.addOrCopyServices(servicesNoun.toLowerCase())}</Link> : null}
                  </div>
                ) : (
                  <div className="empty">{nv.noServicesYet}</div>
                )
              ) : (
                shownServices.length === 0 &&
                pagedPackages.length === 0 &&
                matchingCombos.length === 0 &&
                alsoTry.length === 0 && <div className="empty">{nv.noServiceMatch}</div>
              )}
            </div>
            {(() => {
              const o = pkgDetailsId ? combos.find((x) => x.id === pkgDetailsId) : undefined;
              if (!o) return null;
              const inIt = o.serviceIds
                .map((id) => serviceById.get(id))
                .filter((x): x is Service => Boolean(x))
                .map((x) => ({ id: x.id, name: x.name, priceMinor: x.priceMinor, durationMin: x.durationMin }));
              return (
                <PackageDetails
                  title={o.title}
                  services={inIt}
                  priceMinor={o.comboPriceMinor ?? null}
                  onBill={packageCount(o.id) > 0}
                  disabled={busy || linesLocked}
                  onToggle={() => (packageCount(o.id) > 0 ? onePackageLess(o.id) : applyCombo(o))}
                  onClose={() => setPkgDetailsId(null)}
                />
              );
            })()}
            {onPage ? (
              // Round 4 (Q9) — its ‹ › are 44px here, drawn that size: the page's one way through the menu.
              <div className="wi-service-pager">
                <Pagination
                  page={serviceAt}
                  total={shownCount}
                  pageSize={servicesPerPage}
                  noun={servicesNoun.toLowerCase()}
                  onChange={setServicePage}
                />
              </div>
            ) : null}
            {/*
              Round 4 (Q1), round 6 (F1, F3) — products go on the bill in the till, and what is on this bill goes with it (`till-carry.ts`):
              its services at their amounts, its packages, who did it and who is paying. Under the menu, so it moves nothing above it when it
              comes in; not there while a save is on its way, or once anything this form sent may be saved (round 7, C1), so the till's bill
              is the only one. Round 8 — at this form's branch (`location=`), which the till opens at: a branch picked here is not the header's.
            */}
            {forPayment && onPage && sellsProducts && !linesLocked && !busy && !mayBeSaved ? (
              <p className="wi-products-route">
                {/*
                  Round 8 — the bill goes only for a known tenant and person (S1). Where that is not known (the dev session has no member),
                  it does not go, and the words say so: products on a new bill, not on this one.
                */}
                {canCarry ? (
                  <Link href={`/appointments/new?purpose=payment&tab=products&carry=1${token ? `&token=${encodeURIComponent(token.id)}` : ''}${listBranch ? `&location=${encodeURIComponent(listBranch)}` : ''}`} onClick={carryNow}>
                    {tPay('productsRoute', { noun: nounInSentence(pickNoun(locale, productsLabel, tNounsAll('products'))) })}
                  </Link>
                ) : (
                  <Link href={`/appointments/new?purpose=payment&tab=products${token ? `&token=${encodeURIComponent(token.id)}${token.locationId ? `&location=${encodeURIComponent(token.locationId)}` : ''}` : ''}`}>
                    {tPay('productsRouteNew', { noun: nounInSentence(pickNoun(locale, productsLabel, tNounsAll('products'))) })}
                  </Link>
                )}
              </p>
            ) : null}

    </>
  );

  /*
   * A page's branch, and — on Record payment — its moment, in the header.
   *
   * Both used to be fields in the body: a "Which branch?" row, and a Booking date + Booking time pair that were
   * `disabled` on this screen because a payment is always recorded as today, now. Three rows, 170px of a phone,
   * one of them two controls nobody could touch — and the screen came to 858px against a 667px viewport, so
   * Mark done sat below the fold. The branch is still a real `<select>`, now under the title; the moment reads
   * as the words it always was.
   *
   * New booking carries its branch here too (owner, 2026-10-07): it is the context everything below is read in —
   * which clients the search lists, which menu, which people — not an answer typed into the form. Its moment is
   * NOT here, because that screen has a real Booking date and time to set; a clock above them would be a second
   * answer to a question already asked.
   */
  /*
   * A page's footer asks what happens now, where Record payment asks how they paid (owner, 2026-10-07).
   *
   * One row of chips and ONE filled button under them, on both pages. The two competing buttons this replaces
   * needed GRW-458's swap — "Start now" dropped below the queue when no chair was free, because leading with it
   * offered what the branch could not do, and GRW-456 disabled it outright at a branch with nobody on. Chips
   * have no such problem: with no chair free, "Waiting" is simply the chip that arrives chosen.
   */
  // New booking asks this as the first option in the When sheet, so the chips are Record payment's alone.
  const outcomeChips = pageOutcome && !bookForm ? (
    <div className="wi-pay-modes" role="radiogroup" aria-label={nv.whatNow}>
      <span className="wi-pay-modes-label">{nv.whatNow}</span>
      <div className="wi-chips">
        {[
          { value: 'queue' as const, label: nv.outcomeWaiting },
          { value: 'start' as const, label: nv.outcomeStart },
        ].map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={outcome === o.value}
            className={`wi-chip ${outcome === o.value ? 'wi-chip-on' : ''}`}
            onClick={() => setOutcomeWanted(o.value)}
            // Jira GRW-456 — nobody on the branch, or nobody who does this: starting is the one it cannot honour.
            disabled={busy || (o.value === 'start' && (noStaffHere || noOneCanDoIt))}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const pageHead =
    pageForm && (forPayment || branches.length > 1) ? (
      <span className="wi-head-when">
        {branches.length > 1 ? (
          <span className="wi-head-branch">
            {/* What people see. The select on top of it is what they touch: it keeps the phone's own picker, and says nothing here. */}
            <span className="wi-head-pin" aria-hidden="true">
              <IconMapPin />
            </span>
            <span className="wi-head-branch-name" aria-hidden="true">
              {(() => {
                const current = branches.find((b) => b.id === branchId) ?? branches[0];
                if (!current) return null;
                return current.id === branches[0]?.id ? tw('mainSuffix', { name: current.name }) : current.name;
              })()}
            </span>
            <span className="wi-head-chevron" aria-hidden="true">
              <IconChevronDown />
            </span>
            <select
              id="wi-branch"
              aria-label={nv.whichBranch}
              value={branchId ?? ''}
              onChange={(e) => {
                branchTouched.current = true;
                setBranchId(e.target.value);
                // A client belongs to one branch: the one picked from the old branch's list cannot ride along.
                setSelected(null);
              }}
              disabled={busy || linesLocked}
            >
              {branches.map((b, i) => (
                <option key={b.id} value={b.id}>
                  {i === 0 ? tw('mainSuffix', { name: b.name }) : b.name}
                </option>
              ))}
            </select>
          </span>
        ) : null}
        {/* The clock alone: "Now 7:59 AM" said the same thing twice, and the half of it that could be wrong was the clock. */}
        {forPayment ? <span className="wi-head-now">{nowLabel}</span> : null}
      </span>
    ) : null;

  /*
   * Either page asks who BEFORE what (owner, 2026-10-07): the mock puts the stylist directly under the client,
   * above the menu, because at a counter the person is known before the bill is — and the receptionist taking
   * the booking knows who is free before they know what is being had.
   * A sheet keeps it last, after the services it has to be able to do.
   */
  /** One choice of who did it, from either control below: a person, whoever is free, or nobody. */
  const pickStylist = (v: string) => {
    setReclaim(null);
    if (v === WI_NO_STYLIST) {
      setSchedulableId(null);
      setNoStylist(true);
    } else if (v === WI_WHOEVER) {
      setSchedulableId(null);
      setNoStylist(false);
    } else {
      setSchedulableId(v);
      setNoStylist(false);
    }
  };
  const stylistValue = noStylist ? WI_NO_STYLIST : (schedulableId ?? WI_WHOEVER);
  const offersWhoever = !forPayment && !paysToken && !noStaffHere && !noOneCanDoIt;
  /*
   * Record payment: the people as a row of names, one tap each (owner, 2026-10-07), where GRW-524 had made it a
   * dropdown — two taps, and every name hidden until it opened. That dropdown carried what each chair was doing
   * (GRW-198), which matters for who takes a walk-in and not for who DID a visit being paid for, so the till's
   * row is names alone. It wraps rather than scrolls: the kinds of service under it already scroll sideways, and
   * two sideways rows on top of each other read as one. Past six people a wrapped row is taller than the menu it
   * sits over, so a bigger team keeps the dropdown.
   */
  const stylistChips = onPage && ableProviders.length <= STYLIST_CHIPS_MAX;
  /**
   * What the chair is doing, short enough to sit under a name (owner, 2026-10-07 — the two pages align).
   *
   * GRW-198 put this in the control because "who can take this person" is the receptionist's actual question and
   * a bare list of names made them guess. Moving New booking to the till's chips would have thrown it away, so
   * it comes along: "free now", or the time they are free at. Never on Record payment — the work is already
   * done there, and what a chair is doing now says nothing about who did it.
   */
  const chairLine = (id: string): string | null => {
    if (forPayment || later) return null;
    const chair = chairs.find((c) => c.schedulableId === id);
    if (!chair) return null;
    return chair.free ? nv.chairFree : nv.chipBusy(clockTime(chair.occupant!.freesAt));
  };

  const stylistField = (
    <>
            {/* On the till the row speaks for itself ("Stylist · whoever is free"), so the heading above it is just height. */}
            {onPage ? null : (
              <h2 className="wi-section-label" id="wi-stylist-label">{nv.withWhom(providerNoun.toLowerCase())}</h2>
            )}
            {/*
              GRW-198 — chairs, not a list of names.
              The receptionist's question is "who can take this person", and a
              bare list of stylists asked them to guess: three of the five might
              be mid-haircut. Each chair now says what it is doing, and the one
              whose customer never turned up says so where the decision is made
              rather than in a banner afterwards. Only for a walk-in — "later"
              is about a day that has not happened.
            */}
            {/*
              Jira GRW-524 — a dropdown, not a card per stylist. What each chair is doing (GRW-198) moves into the
              option's own words, so the desk still sees who is free where the choice is made.
              Jira GRW-293 (epic GRW-283) — "No stylist", Record payment only. `noStylist` and `schedulableId === null`
              used to mean the same thing ("whoever is free"); they are now two different choices, so each option
              also clears `noStylist` when it is not the one picked.
              Jira GRW-403 — "Whoever is free" is not for a token: the work is done, so it is somebody named, or
              nobody. Jira GRW-456 — and not at a branch with nobody on it: "free" needs somebody to be free.
              Jira GRW-461 — only the people who can do what was picked; the save asks the same question.
            */}
            {stylistChips ? (
              /*
                The noun sits OUTSIDE the scrolling row (owner, 2026-10-07). It was the row's first item, held in
                place with `position: sticky` — and a sticky item inside its own scroller is drawn OVER what
                scrolls past it, so the row arrived with "Stylist" printed across "Whoever is free". Out here it
                cannot collide with anything: the names scroll in the space left beside it.
              */
              <div className="wi-stylist-bar">
                <span className="wi-stylist-chips-label" aria-hidden="true">
                  {providerNoun}
                </span>
                <div id="wi-stylist" className="wi-chips wi-stylist-chips" role="radiogroup" aria-label={nv.withWhom(providerNoun.toLowerCase())}>
                {[
                  ...(offersWhoever
                    ? [
                        {
                          value: WI_WHOEVER,
                          label: nv.whoeverIsFree,
                          photoUrl: null,
                          // How many are free is for choosing who TAKES this person. A payment is for work already done.
                          under: forPayment || later || freeCount === null ? null : nv.freeCount(freeCount),
                        },
                      ]
                    : []),
                  ...ableProviders.map((p) => ({ value: p.id, label: p.displayName, under: chairLine(p.id), photoUrl: p.photoUrl })),
                ].map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={stylistValue === o.value}
                    className={`wi-chip ${o.under ? 'wi-chip-two' : ''} ${o.photoUrl ? 'wi-chip-faced' : ''} ${stylistValue === o.value ? 'wi-chip-on' : ''}`}
                    // On Record payment a second tap on the chosen name puts it back to nobody; there is no chip for that any more.
                    onClick={() => pickStylist(forPayment && stylistValue === o.value ? WI_NO_STYLIST : o.value)}
                    disabled={busy || linesLocked}
                  >
                    {/*
                      Jira GRW-559 — the face in front of the name, and ONLY when there is one. The
                      row stays what the owner settled on 2026-10-07: people as names, one tap each.
                      A chip with no photo renders exactly the markup it did before, so a salon that
                      has photographed nobody sees no change at all.

                      The two-line variant is `flex-direction: column`, so the name and its "free
                      now" line have to be stacked INSIDE their own box — an <img> dropped in as a
                      sibling would sit above the name and make every chip two rows taller.
                    */}
                    {o.photoUrl ? (
                      <>
                        {/*
                          A photo that does not load leaves the browser's broken-image glyph in front of the
                          name — a torn page where a face should be, on every chip, for as long as the file is
                          missing. The chip then reads as the photoless one it already knows how to be.
                        */}
                        <img
                          className="wi-chip-face"
                          src={o.photoUrl}
                          alt=""
                          onError={(e) => {
                            e.currentTarget.hidden = true;
                          }}
                        />
                        <span className="wi-chip-lines">
                          {o.label}
                          {o.under ? <span className="wi-chip-under">{o.under}</span> : null}
                        </span>
                      </>
                    ) : (
                      <>
                        {o.label}
                        {/* Read as one name by a screen reader: "Rahul free now" is the sentence, not two labels. */}
                        {o.under ? <span className="wi-chip-under">{o.under}</span> : null}
                      </>
                    )}
                  </button>
                ))}
                </div>
              </div>
            ) : (
            <select
              id="wi-stylist"
              className={`wi-stylist-select ${onPage ? 'wi-stylist-row' : ''}`}
              aria-label={onPage ? nv.withWhom(providerNoun.toLowerCase()) : undefined}
              aria-labelledby={onPage ? undefined : 'wi-stylist-label'}
              value={stylistValue}
              onChange={(e) => pickStylist(e.target.value)}
              disabled={busy || linesLocked}
            >
              {forPayment && <option value={WI_NO_STYLIST}>{onPage ? `${providerNoun} · ${noProviderWord}` : noProviderWord}</option>}
              {offersWhoever && (
                <option value={WI_WHOEVER}>
                  {/*
                    With no heading above it (the till), "Whoever is free" alone does not say what it is choosing.
                    The noun goes on this option and on "No stylist" — the two that are not a person's name — so the
                    closed row reads "Stylist · whoever is free" without repeating the word down an open list.
                  */}
                  {onPage ? `${providerNoun} · ` : ''}
                  {!later && freeCount !== null ? `${nv.whoeverIsFree} · ${nv.freeCount(freeCount)}` : nv.whoeverIsFree}
                </option>
              )}
              {ableProviders.map((p) => {
                const chair = later ? null : chairs.find((c) => c.schedulableId === p.id);
                const state = !chair
                  ? ''
                  : chair.free
                    ? nv.chairFree
                    : nv.chairBusy(chair.occupant?.customerName ?? nv.someone, clockTime(chair.occupant!.freesAt));
                return (
                  <option key={p.id} value={p.id}>
                    {state ? `${p.displayName} · ${state}` : p.displayName}
                  </option>
                );
              })}
            </select>
            )}

            {/*
              The action the overlap banner never offered.
              Only on a chair whose booking has started, is still open, and is past the grace period — at 2:00 a
              4:00 booking is the future, not an absence, and offering to take it invites destroying a booking by
              misreading a row. Shown under the dropdown for the stylist chosen in it.
            */}
            {(() => {
              const chair = later || !schedulableId ? null : chairs.find((c) => c.schedulableId === schedulableId);
              const occ = chair?.occupant;
              if (!occ?.couldBeANoShow) return null;
              return (
                <button
                  type="button"
                  className={`wi-reclaim ${reclaim === occ.appointmentId ? 'is-on' : ''}`}
                  onClick={() => setReclaim(reclaim === occ.appointmentId ? null : occ.appointmentId)}
                  disabled={busy || linesLocked}
                >
                  {reclaim === occ.appointmentId
                    ? nv.reclaimOn(occ.customerName ?? nv.someone)
                    : nv.reclaimOffer(occ.customerName ?? nv.someone, occ.startedMinAgo)}
                </button>
              );
            })()}

            {/*
              Jira GRW-456 — a branch with nobody on it says so here, where the choice is, rather than leaving
              the desk to read "No staff member can perform that service" after pressing the one button there
              was. Record payment still has an answer — the sale is taken with no one against it — so it is told
              that too; a walk-in has none, and its button is off below.
            */}
            {noStaffHere ? (
              <div className="empty">
                {branchNameOf(listBranch ?? undefined)
                  ? nv.noStaffAtBranch(branchNameOf(listBranch ?? undefined)!, providerNoun.toLowerCase())
                  : nv.noStaffYet(providerNoun.toLowerCase())}{' '}
                {forPayment ? nv.stillTakePayment(noProviderWord.toLowerCase()) : null}{' '}
                {/* Jira GRW-409 — the Staff screen for whoever the nav offers it to, by the shared rule. */}
                {canSee('/providers', session?.role as MemberRole | null | undefined, undefined, true, areas) ? (
                  <Link href={`/providers?branch=${listBranch}`}>{nv.addStaff(providerNoun.toLowerCase())}</Link>
                ) : null}
              </div>
            ) : null}

            {/*
              Jira GRW-461 — the branch has people, and none of them do this one.

              Said here rather than left to the save, which answers "No staff member can perform that
              service" after the press. The service is named because that is what the desk can act on —
              change the service, or give this person the skill.
            */}
            {noOneCanDoIt ? (
              <div className="empty">
                {nv.noOneDoes(picked[0]?.name ?? '', providerNoun.toLowerCase())}{' '}
                {forPayment ? nv.stillTakePayment(noProviderWord.toLowerCase()) : null}{' '}
                {canSee('/providers', session?.role as MemberRole | null | undefined, undefined, true, areas) ? (
                  <Link href={`/providers?branch=${listBranch}`}>{nv.whoDoesWhat(providerNoun.toLowerCase())}</Link>
                ) : null}
              </div>
            ) : null}

    </>
  );

  const servicesAndStylist = (
    <>
            {onPage ? stylistField : null}

            {/* Either page: the search sits above what has been chosen, so adding a service never means scrolling past the list. */}
            {onPage && serviceSearch}

            {/* Chosen list first — it is the answer being assembled. */}
            {(picked.length > 0 || extras.length > 0) && (
              <>
                {/* Record payment calls it the bill, and says beside it that the money taken need not match these prices. */}
                {payPage ? (
                  <div className="wi-bill-head" id="wi-bill">
                    <h2 className="wi-section-label">{nv.inThisBill((comboActive ? 1 : picked.length) + itemsOnBill(extras))}</h2>
                    <span className="wi-bill-hint">
                      {nv.totalCanDiffer(tmin('minutes', { count: totalMinutes([...picked, ...extras]) }))}
                    </span>
                  </div>
                ) : (
                  <h2 className="wi-section-label">{nv.picked}</h2>
                )}
                <div className="wi-picked">
                  {comboActive ? (
                    /*
                     * Jira GRW-291 — a combo is one line: what it would have
                     * cost, what it saves, and what it costs — not its
                     * services listed apart with the discount invisible
                     * between them. `applyCombo` always replaces the whole
                     * list, so `picked` here IS the combo and nothing else.
                     */
                    <div className="wi-picked-row wi-picked-combo">
                      <span className="wi-picked-name">
                        {comboTitle}
                        <span className="wi-combo-tag">{nv.combo}</span>
                      </span>
                      <span className="wi-combo-figures">
                        <span className="wi-combo-list">{formatMoney(String(comboListMinor))}</span>
                        <span className="wi-combo-save">{nv.comboSaves(formatMoney(String(comboSavingMinor)))}</span>
                        {forPayment ? (
                          <label className="wi-amount">
                            <span aria-hidden>₹</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={nv.amountFor(comboTitle ?? nv.combo)}
                              aria-invalid={rupeesToMinor(comboAmountText) === null}
                              value={comboAmountText}
                              onChange={(e) => setComboAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                              disabled={busy || linesLocked}
                            />
                          </label>
                        ) : (
                          <strong className="wi-combo-price">{formatMoney(comboPriceMinor!)}</strong>
                        )}
                      </span>
                      <button
                        type="button"
                        className="wi-remove"
                        aria-label={`${nv.removeService} ${comboTitle ?? nv.combo}`}
                        onClick={removeCombo}
                        disabled={busy || linesLocked}
                      >
                        <IconClose />
                      </button>
                    </div>
                  ) : null}
                  {/*
                   * Jira GRW-292 — whatever was added beside the combo: its
                   * own row, its own price, same markup the plain (no-combo)
                   * list below uses. Record payment settles these through
                   * `extraServices` at Mark done; Walk-in now / For later have
                   * no second step to settle them through, so the footer
                   * disables the primary button and says why while any of
                   * these sit next to a combo.
                   */}
                  {/* QA 2026-12-29 (F6) — each further package: one row, as the first. */}
                  {packagesBeside(extras).map((p) => {
                    const listMinor = Number(totalMinor(p.legs, null));
                    return (
                      <div className="wi-picked-row wi-picked-combo" key={p.key}>
                        <span className="wi-picked-name">
                          {p.title}
                          <span className="wi-combo-tag">{nv.combo}</span>
                        </span>
                        <span className="wi-combo-figures">
                          <span className="wi-combo-list">{formatMoney(String(listMinor))}</span>
                          <span className="wi-combo-save">{nv.comboSaves(formatMoney(String(Math.max(0, listMinor - Number(p.priceMinor ?? listMinor)))))}</span>
                          <label className="wi-amount">
                            <span aria-hidden>₹</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={nv.amountFor(p.title)}
                              aria-invalid={rupeesToMinor(p.typed) === null}
                              value={p.typed}
                              onChange={(e) => setExtras((prev) => withPackageAmount(prev, p.key, e.target.value.replace(/[^0-9.]/g, '')))}
                              disabled={busy || linesLocked}
                            />
                          </label>
                        </span>
                        <button type="button" className="wi-remove" aria-label={`${nv.removeService} ${p.title}`} onClick={() => removePackageBeside(p.key)} disabled={busy || linesLocked}>
                          <IconClose />
                        </button>
                      </div>
                    );
                  })}
                  {extras.map((item, i) => (item.pkg ? null : (
                    <div className="wi-picked-row" key={`extra-${item.serviceId}-${i}`}>
                      <span className="wi-picked-name">{numberedName(extras, i)}</span>
                      {forPayment ? (
                        <label className="wi-amount">
                          <span aria-hidden>₹</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={nv.amountFor(item.name)}
                            aria-invalid={rupeesToMinor(item.paidRupees) === null}
                            value={item.paidRupees ?? ''}
                            onChange={(e) => setExtraAmountAt(i, e.target.value.replace(/[^0-9.]/g, ''))}
                            disabled={busy}
                          />
                        </label>
                      ) : (
                        <span className="picker-row-meta">{tmin('minutes', { count: item.durationMin })}</span>
                      )}
                      <button
                        type="button"
                        className="wi-remove"
                        aria-label={`${nv.removeService} ${item.name}`}
                        onClick={() => removeExtraAt(i)}
                        disabled={busy || linesLocked}
                      >
                        <IconClose />
                      </button>
                    </div>
                  )))}
                  {/*
                   * Jira GRW-292 — the combo row already says its own price;
                   * this total only appears once there is something ELSE to
                   * add it to, same as the plain list's total below.
                   */}
                  {comboActive && extras.length > 0 && (
                    <div className="wi-picked-total">
                      <span>{nv.total}</span>
                      <strong>{formatMoney(String(comboWithExtrasTotalMinor))}</strong>
                    </div>
                  )}
                  {!comboActive && (
                    <>
                      {picked.map((item, i) => (
                        <div className="wi-picked-row" key={`${item.serviceId}-${i}`}>
                          <span className="wi-picked-name">{numberedName(picked, i)}</span>
                          {forPayment ? (
                            <label className="wi-amount">
                              <span aria-hidden>₹</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={nv.amountFor(item.name)}
                                aria-invalid={rupeesToMinor(item.paidRupees) === null}
                                value={item.paidRupees ?? ''}
                                onChange={(e) => setAmountAt(i, e.target.value.replace(/[^0-9.]/g, ''))}
                                disabled={busy}
                              />
                            </label>
                          ) : (
                            <span className="picker-row-meta">{tmin('minutes', { count: item.durationMin })}</span>
                          )}
                          <button
                            type="button"
                            className="wi-remove"
                            aria-label={`${nv.removeService} ${item.name}`}
                            onClick={() => removeAt(i)}
                            disabled={busy || linesLocked}
                          >
                            <IconClose />
                          </button>
                        </div>
                      ))}
                      <div className="wi-picked-total">
                        <span>{nv.total}</span>
                        <strong>{formatMoney(forPayment ? String(paidTotalMinor) : totalMinor(picked, comboPriceMinor))}</strong>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}

            {!onPage && serviceSearch}

            {alsoTry.length > 0 && (
              <div className="wi-also-try">
                <span className="wi-also-try-label">{nv.alsoTry}</span>
                <div className="wi-chips">
                  {alsoTry.map((s) => (
                    <button key={s.id} type="button" className="wi-chip" onClick={() => addService(s)} disabled={busy || linesLocked}>
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Combos replace the whole list rather than appending to it — a
                combo is priced as a unit, so half of one is not a thing. */}
            {/* On either page the Packages chip above lists them, in the menu; this row is the sheet's. */}
            {!onPage && combos.length > 0 && serviceTerm.trim() === '' && (
              <>
                <h2 className="wi-section-label">{nv.combos}</h2>
                <div className="wi-chips">
                  {combos.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className={`wi-chip wi-chip-combo ${offerId === o.id ? 'wi-chip-on' : ''}`}
                      onClick={() => applyCombo(o)}
                      disabled={busy || linesLocked}
                    >
                      {o.title}
                      <span className="wi-chip-meta">
                        {o.comboPriceMinor
                          ? formatMoney(o.comboPriceMinor)
                          : nv.comboServices(o.serviceIds.length)}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {onPage ? null : stylistField}

            {picked.length > 0 && !later && !forPayment && (
              <div className="wi-summary">{nv.startsNow(totalMinutes([...picked, ...extras]))}</div>
            )}

    </>
  );

  /*
   * ── New booking, one question per line (owner, 2026-10-10) ────────────────────────────────────────────────
   *
   * The screen carried eleven controls: a client box, a date, a time, a sideways row of stylists, a service box,
   * a sideways row of kinds, three photo rows, a pager, and a Waiting/Starting pair. Two sideways scrollers
   * stacked on each other, two pagers' worth of browsing, and a menu of fifty-two offered to someone who already
   * knows what they want. It did not fit a 344px phone, and two pairs of controls could contradict each other:
   *
   *   · the Booking time and the free-slot grid both set when the visit starts, and the grid silently moved the
   *     time to "the first free one after it" — the desk promised 2:00 and the salon booked 2:30;
   *   · a stylist and a time could both be chosen and then thrown away by Add to waiting queue, which sends
   *     neither (`queueIt`): Priya was picked, and nothing said she had been dropped.
   *
   * So each question is asked once, on one line, and the line opens the control that answers it. Waiting stops
   * being a chip beside Starting and becomes the FIRST thing the When sheet offers, because a token is simply the
   * answer with no time in it. Record payment keeps its menu untouched — see `bookForm`.
   */
  /**
   * The three answers to "when", and the real times under the third.
   *
   * Waiting first: it is the only answer with no time in it, and a desk with every chair busy wants it before it
   * wants a clock. "Now" is the walk-in. "Pick a time" is what both `dateChosen` and the old Booking time select
   * meant, and it leads to the free-slot grid — the ONE list that knows what is actually free. The quarter-hour
   * select that used to sit above that grid is gone: it did not know, and the grid quietly overruled it.
   */
  const pickWhen = (what: 'queue' | 'now' | 'pick') => {
    setOutcomeWanted(what === 'queue' ? 'queue' : 'start');
    if (what === 'pick') {
      setDateChosen(true);
      return;
    }
    setDateChosen(false);
    setTimeWanted('');
    setSlotUtc(null);
  };
  const whenChoice = (value: 'queue' | 'now' | 'pick', on: boolean, label: string, off = false) => (
    <button
      key={value}
      type="button"
      role="radio"
      aria-checked={on}
      className={`wi-when-opt ${on ? 'wi-when-opt-on' : ''}`}
      onClick={() => pickWhen(value)}
      disabled={busy || off}
    >
      {label}
    </button>
  );
  /**
   * What became of the time the desk was given, in one line.
   *
   * Nothing when none was asked for, or when it was free and taken. Otherwise the nearest free time it moved
   * to, or that the day holds nothing after it — the two silences this control used to keep, which are how a
   * desk promised 2:00 and the salon booked 2:30.
   */
  const timeMoved = (() => {
    if (!timeWanted || loadingSlots || !askedMatch || askedMatch.exact) return null;
    const asked = timeOptions.find((o) => o.value === timeWanted)?.label ?? timeWanted;
    return askedMatch.slot ? nv.timeMoved(asked, clockTime(askedMatch.slot.utc)) : nv.timeNoneAfter(asked);
  })();

  /** The free times for the day, or why there are none — drawn in the When column's grid and in the desk's bottom bar. */
  const slotsBlock = (
    <>
    {picked.length === 0 ? (
      <div className="empty">{nv.servicesMissing}</div>
    ) : (
      <>
        {slotError && <div role="alert" className="wi-error">{slotError}</div>}
        <h3 className="wi-section-label">{nv.whichTime}</h3>
        {loadingSlots ? (
          <div className="empty">{nv.loadingTimes}</div>
        ) : !slots || slots.slotCount === 0 ? (
          <div className="empty" id="wi-no-times">
            {nv.noTimes}
          </div>
        ) : timeMoved ? (
          <div className="wi-time-moved" role="status" id="wi-time-moved">
            {timeMoved}
          </div>
        ) : null}
        {!loadingSlots && slots && slots.slotCount > 0 ? (
          <div className="wi-slot-grid" role="group" aria-label={nv.whichTime}>
            {slots.sections.flatMap((sec) =>
              sec.slots.map((slot) => (
                <button
                  key={slot.utc}
                  type="button"
                  aria-pressed={slotUtc === slot.utc}
                  className={`wi-slot ${slotUtc === slot.utc ? 'wi-slot-on' : ''}`}
                  onClick={() => setSlotUtc(slot.utc)}
                  disabled={busy}
                >
                  {slot.local}
                </button>
              )),
            )}
          </div>
        ) : null}
      </>
    )}
    </>
  );

  const whenChoices = (
    <>
      <h2 className="wi-section-label" id="wi-whatnow">{nv.whatNow}</h2>
      <div className="wi-when-list" role="radiogroup" aria-labelledby="wi-whatnow">
        {/*
          Offered whatever `later` currently is, which `queueOffered` is not: it goes false the moment a time is
          being picked, so choosing "Pick a time", finding the day full and wanting to queue them instead left
          the desk with no way back to Waiting. Tapping it is what UNDOES the time, so it has to outlive it.
        */}
        {canQueue ? whenChoice('queue', queueing, nv.whenWaiting) : null}
        {/* Jira GRW-456 — nobody on the branch, or nobody who does this: starting is the one it cannot honour. */}
        {whenChoice('now', !queueing && !later, nv.whenNow, noStaffHere || noOneCanDoIt)}
        {whenChoice('pick', !queueing && later, nv.whenPick)}
      </div>

      {!queueing && later ? (
        <>
          {/* Jira GRW-529 — the day and the time share one row, as they always did on this screen. */}
          <div className="wi-when wi-when-date">
            <div className="field wi-date-field">
              <label htmlFor="wi-date">{nv.bookingDate}</label>
              <input
                id="wi-date"
                type="date"
                min={todayIso}
                value={day}
                onChange={(e) => {
                  const v = e.target.value;
                  const next = !v || v < todayIso ? todayIso : v;
                  setDay(next);
                  // Never back to a walk-in from in here: "Pick a time" is the answer being given, and today's
                  // date is "later today". Clearing it is what the Starts now box above is for.
                  setDateChosen(true);
                  // Jira GRW-535 — a morning time chosen for tomorrow is dropped when the date comes back to
                  // today and it has passed. Only here: a clock tick never clears a time just picked.
                  if (next === todayIso && timeWanted && timeWanted < nowHm) setTimeWanted('');
                }}
              />
            </div>

            {/*
              Jira GRW-527 · GRW-533, back by the owner's ask (2026-10-10) — the time the desk was GIVEN.
              A quarter-hour list, never a typed box, so a time that has passed is not in it.

              It is a wish, not the answer: the answer is `slotUtc`, picked from what is actually free. This
              control used to be removed precisely because the grid moved the wish on to "the first free one
              after it" and said nothing, so the desk promised 2:00 and the salon booked 2:30. It keeps its job
              — jump the grid to the time asked for — and the line under the grid now says when it could not.
            */}
            <div className="field wi-date-field">
              <label htmlFor="wi-time">{nv.bookingTime}</label>
              <select id="wi-time" value={timeWanted} onChange={(e) => setTimeWanted(e.target.value)} disabled={busy}>
                <option value="">{nv.anyTime}</option>
                {timeOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {slotsBlock}
        </>
      ) : null}
    </>
  );

  /*
   * What the visit comes to at the MENU's prices.
   *
   * Not `billTotalMinor`: that is Record payment's total, the sum of the amounts typed into each line at the
   * till, and nothing is typed on this screen — the Services row read "1 service · ₹0" beside a line saying
   * ₹300. A booking is quoted at list price, and a combo at the combo's price and what is beside it, which is what `totalMinor` does.
   */
  const bookTotalMinor = totalMinor(picked, comboActive ? comboPriceMinor : null, extras);

  /** What the stylist row says: a person and what they are doing, or whoever is free and how many that is. */
  const stylistAnswer = (() => {
    if (noStylist) return noProviderWord;
    const chosen = schedulableId ? ableProviders.find((p) => p.id === schedulableId) : null;
    if (chosen) {
      const line = chairLine(chosen.id);
      return line ? `${chosen.displayName} · ${line}` : chosen.displayName;
    }
    return !later && freeCount !== null ? `${nv.whoeverIsFree} · ${nv.freeCount(freeCount)}` : nv.whoeverIsFree;
  })();

  /*
   * A picture in front of every row (owner, 2026-10-10).
   *
   * The screen this replaces had three service photographs on it, and a receptionist who is not a confident
   * reader worked it by recognising them. Folding the menu into a sheet took that away and left two words to
   * read where a picture had been, which is a worse screen for the person who needs the most help — the words
   * got shorter and there were fewer of them, but the one thing that needed no reading at all was gone.
   *
   * So each row opens with a 36px tile in the same place: the service's own photograph once one is chosen, the
   * stylist's face once there is one, and otherwise the icon for what the row is about. The tile is
   * `aria-hidden` — it repeats the answer beside it, and a screen reader does not want it twice.
   */
  const rowPhoto = (src: string | null, icon: ReactNode) => (
    <span className="wi-row-photo" aria-hidden="true">
      {src ? (
        <img
          src={src}
          alt=""
          width={36}
          height={36}
          /* A photo that does not load leaves the browser's torn-page glyph where a face should be. */
          onError={(e) => {
            e.currentTarget.hidden = true;
          }}
        />
      ) : (
        <span className="wi-row-icon">{icon}</span>
      )}
    </span>
  );

  /** The first service on the visit, as a picture: what the row shows once there is something on it. */
  const firstPickedPhoto = (() => {
    const first = everything[0];
    const service = first ? serviceById.get(first.serviceId) : undefined;
    return service ? servicePhotoUrl(service) : null;
  })();
  /** The chosen stylist's own face, when the salon has photographed them. */
  const chosenStylistPhoto = (schedulableId && ableProviders.find((p) => p.id === schedulableId)?.photoUrl) || null;

  /** One line: a picture, what it asks, what it has been answered with, and a chevron saying it opens. */
  const bookRow = (
    key: 'services',
    label: string,
    answer: string,
    photo: ReactNode,
    empty = false,
  ) => (
    <button
      type="button"
      className={`wi-row-btn ${empty ? '' : 'wi-row-done'}`}
      onClick={() => setAsking(key)}
      disabled={busy}
    >
      {photo}
      <span className="wi-row-text">
        <span className="wi-row-label">{label}</span>
        <span className={`wi-row-answer ${empty ? 'wi-row-empty' : ''}`}>{answer}</span>
      </span>
      <span className="wi-row-chevron" aria-hidden="true">
        <IconChevronRight />
      </span>
    </button>
  );

  /*
   * The stylist is a dropdown, not a door to a sheet (owner, 2026-10-10).
   *
   * Services and When are lists worth a screen — fifty-two of one, a date and a free-slot grid of the other. A
   * salon's people are three or four names, and GRW-524 already settled that shape for the till: a sheet to
   * choose between four things is a screen's worth of ceremony for one tap.
   *
   * Drawn as the row beside it so the three line up, with a real `<select>` laid over the whole thing at
   * `opacity: 0` — the same trick the branch picker in the header uses. What it costs: nothing. What it buys:
   * the phone's own wheel, which a receptionist has used ten thousand times, instead of ours.
   */
  /* Always answered — "Anyone free" is a real answer, not an empty row — so `wi-row-done` is unconditional. */
  const stylistRow = (
    <div className={`wi-row-btn wi-row-select wi-row-done ${busy ? 'wi-row-off' : ''}`}>
      {rowPhoto(chosenStylistPhoto, <IconUser />)}
      <span className="wi-row-text" aria-hidden="true">
        <span className="wi-row-label">{providerNoun}</span>
        <span className="wi-row-answer">{stylistAnswer}</span>
      </span>
      <span className="wi-row-chevron" aria-hidden="true">
        <IconChevronDown />
      </span>
      <select
        id="wi-stylist"
        aria-label={nv.withWhom(providerNoun.toLowerCase())}
        value={stylistValue}
        onChange={(e) => pickStylist(e.target.value)}
        disabled={busy}
      >
        {offersWhoever && (
          <option value={WI_WHOEVER}>
            {!later && freeCount !== null ? `${nv.whoeverIsFree} · ${nv.freeCount(freeCount)}` : nv.whoeverIsFree}
          </option>
        )}
        {/* What each chair is doing, in the option's own words (GRW-198): the desk's real question is who can take this person. */}
        {ableProviders.map((p) => {
          const line = chairLine(p.id);
          return (
            <option key={p.id} value={p.id}>
              {line ? `${p.displayName} · ${line}` : p.displayName}
            </option>
          );
        })}
      </select>
    </div>
  );

  const bookRows = (
    <div className="wi-rows">
      {bookRow(
        'services',
        servicesNoun,
        billCount > 0 ? nv.rowPicked(billCount, formatMoney(bookTotalMinor)) : nv.rowAddService,
        rowPhoto(firstPickedPhoto, <IconScissors />),
        billCount === 0,
      )}
      {/* What is on the visit, under the row that chose it: the bill assembling itself where it was asked for. */}
      {billCount > 0 ? (
        <div className="wi-row-lines">
          {everything.map((p, i) => (
            <div key={`${p.serviceId}-${i}`} className="wi-row-line">
              <span className="wi-row-line-name">{numberedName(everything, i)}</span>
              <span className="wi-row-line-price">{formatMoney(p.priceMinor ?? '0')}</span>
            </div>
          ))}
        </div>
      ) : null}
      {/*
        A token has no stylist: `queueIt` posts the client, the services and the branch, and nothing else. The row
        was answerable and the answer was silently dropped, so while Waiting is the answer the row is not there.
      */}
      {queueing ? null : stylistRow}
      {/*
        When is not a row (owner, 2026-10-10). It was, and putting the queue behind it was the mistake: adding
        somebody to the waiting list is the commonest thing a busy desk does, and it had become two taps down
        inside a line reading "Now · 9:14 PM" — which also said the time twice, once as a word and once as a
        clock nobody needed. Three answers deserve three boxes, the same argument the stylist dropdown won on,
        and they sit directly above the button they name so the two can never read differently.
      */}
      {whenChoices}
    </div>
  );

  /** The question that is open, over the form it was opened from. */
  const askSheet = (() => {
    if (!bookForm || !asking) return null;
    /*
     * Services is the till's own search (owner, 2026-10-10) — `ServiceSheet`, the sheet Record payment's simple
     * flow opens from its search box, not the full form's paged photo menu. One box, the kinds beside it, one
     * list of rows with a count on each. The desk already knows it; it is the same catalogue; and a visit is
     * often two or three services, so `onPick` here does NOT close — the count goes up and the next one is a
     * tap away, where the till closes because its tiles are the main path back.
     */
    if (asking === 'services' && services) {
      return (
        <ServiceSheet
          services={services}
          counts={new Map(services.map((x) => [x.id, countOnBill(x.id)]))}
          onPick={addOneMore}
          packages={combos}
          packageCountOf={(id) => (id === offerId ? 1 : 0)}
          onPickPackage={(o) => (offerId === o.id ? removeCombo() : applyCombo(o))}
          onClose={() => setAsking(null)}
        />
      );
    }
    return null;
  })();

  const asPage = presentation === 'page';
  /** A token being paid stays the token being paid when the form is switched, so its id rides in the address. */
  const payTokenQuery = token ? `&token=${encodeURIComponent(token.id)}${token.locationId ? `&location=${encodeURIComponent(token.locationId)}` : ''}` : '';
  // Jira GRW-520 — every row the dropdown can show, in order: this branch's matches, then the other branches'.
  const comboOptions = [
    ...results.map((c) => ({ c, bring: false })),
    ...elsewhere.map((c) => ({ c, bring: true })),
  ];
  const showDrop = comboOpen && term.trim().length >= SEARCH_MIN_CHARS;
  /*
   * Either page keeps the Name and Phone number fields closed — but never while they have something to say.
   *
   * "Nobody on file matches that" is the moment they are wanted: the dropdown saying it sits directly over the
   * button that would open them, so a closed block there is a dead end. A number already typed, or an error on
   * either field, would likewise be hidden behind the button.
   *
   * New booking closed them too (owner, 2026-10-07). It is the same question in the same place, and the screen
   * opened on two empty fields for a client who, most of the time, is already on file — and who, when they are
   * not, opens the fields by the search failing to find them.
   */
  const nobodyMatched =
    term.trim().length >= SEARCH_MIN_CHARS && !searching && results.length === 0 && elsewhere.length === 0;
  const newPersonClosed =
    pageForm && !addingNew && !nobodyMatched && !newPhone.trim() && !nameError && phoneError === null;
  /*
   * The one button that writes the visit, drawn by the phone's tray and the desk's right panel alike.
   * Record payment has an answer with nobody on the branch (no stylist); a walk-in or booking does not.
   * One button, named by the chip above it. Queueing asks for less than starting does — a person can wait
   * before anybody has decided what they are having, so it does not want a service, a free chair, or somebody
   * who can do it.
   */
  const cannot = (later && !slotUtc) || (forPayment ? !amountsValid : noStaffHere || noOneCanDoIt);
  const goButton = (
    <button
      key="go"
      type="button"
      className="btn"
      onClick={() => void thenVisit(forPayment ? checkBeforeMarkDone() : pageClient(), queueing ? queueIt : submit)}
      disabled={queueing ? busy : busy || (forPayment ? false : picked.length === 0 || cannot)}
    >
      {busy
        ? nv.saving
        : forPayment
          ? nv.markDone
          : later
            ? bookForm && slotUtc
              ? nv.bookAt(clockTime(slotUtc))
              : nv.bookIt
            : queueing
              ? nv.addToQueue
              : nv.start}
    </button>
  );
  /*
   * Jira GRW-572 — who the visit is for, as two pieces the desk layout and the phone's column both draw: the
   * search box with its dropdown, and what sits under it (the person picked, or the Name and Phone fields, and
   * a returning client's Book again card). One markup, two places; neither page has a second copy.
   */
  const clientCombo = (
            <div
              className="wi-combo"
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setComboOpen(false);
              }}
            >
              <div className="picker-search">
                <span className="wi-search-icon">
                  <IconSearch />
                </span>
                <input
                  type="search"
                  className="wi-search-input"
                  role="combobox"
                  aria-expanded={showDrop}
                  aria-controls="wi-dropdown"
                  aria-autocomplete="list"
                  aria-activedescendant={showDrop && activeIdx >= 0 ? `wi-opt-${activeIdx}` : undefined}
                  placeholder={!selected && newPersonClosed ? `${nv.searchPlaceholder} *` : nv.searchPlaceholder}
                  aria-required={pageForm || forPayment ? true : undefined}
                  aria-label={nv.searchPlaceholder}
                  value={term}
                  ref={searchRef}
                  onFocus={() => setComboOpen(true)}
                  onKeyDown={(e) => {
                    if (!showDrop) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setActiveIdx((i) => (comboOptions.length === 0 ? -1 : (i + 1) % comboOptions.length));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveIdx((i) => (comboOptions.length === 0 ? -1 : i <= 0 ? comboOptions.length - 1 : i - 1));
                    } else if (e.key === 'Enter' && activeIdx >= 0 && comboOptions[activeIdx]) {
                      e.preventDefault();
                      const o = comboOptions[activeIdx];
                      if (o.bring) bringHere(o.c);
                      else pickClient(o.c);
                    } else if (e.key === 'Escape') {
                      // Closes the dropdown, not the sheet: stopped here, before the dialog's own listener.
                      e.preventDefault();
                      e.stopPropagation();
                      setComboOpen(false);
                    }
                  }}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTerm(v);
                    setComboOpen(true);
                    setActiveIdx(-1);
                    // Jira GRW-514 — seed the add block below, unless the desk has typed in it.
                    const typed = v.trim();
                    // A number is never a name: its first digits used to land in Name and stay there once the rest
                    // arrived (9599420200 left "959942" in Name), so a numeric search clears a name it seeded.
                    if (isNumberLike(typed)) {
                      if (!nameEdited.current) setNewName('');
                      if (!phoneEdited.current) setNewPhone(digitsOf(typed).length >= 7 ? typed : '');
                    } else if (!nameEdited.current) {
                      setNewName(typed);
                      if (!phoneEdited.current) setNewPhone('');
                    }
                  }}
                />
                {term !== '' && (
                  <button type="button" className="search-clear-btn" onClick={() => setTerm('')} aria-label={nv.clear}>
                    ✕
                  </button>
                )}
              </div>

              {showDrop ? (
                <div
                  className="wi-dropdown"
                  id="wi-dropdown"
                  role="listbox"
                  aria-label={nv.searchPlaceholder}
                  onPointerDown={(e) => e.preventDefault()}
                >
                  {results.map((c, i) => (
                    <button
                      key={c.id}
                      id={`wi-opt-${i}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={activeIdx === i}
                      className={`picker-row wi-row ${activeIdx === i ? 'wi-row-active' : ''}`}
                      onClick={() => pickClient(c)}
                    >
                      <span className="picker-row-text">
                        <span className="picker-row-name">{nameOrNumber(c.name, c.waPhone, nv.noName)}</span>
                        <span className="picker-row-meta">{clientMetaLine(c)}</span>
                      </span>
                    </button>
                  ))}
                  {!searching && results.length === 0 && elsewhere.length === 0 && (
                    <>
                      <div className="empty">{nv.noMatch}</div>
                      {/*
                        Owner, 2026-10-19 — nobody matched, so the way forward is in the list where the search ended: the
                        Name and Phone number fields were opening underneath it, hidden by it. It puts the typed name in
                        Name (it already does) and goes to the field still missing.
                      */}
                      <button
                        type="button"
                        className="picker-row wi-row wi-add-row"
                        onClick={() => {
                          setComboOpen(false);
                          setAddingNew(true);
                          // A typed number is already in Phone number, so the one still missing is the name.
                          window.setTimeout(() => document.getElementById(isNumberLike(term.trim()) ? 'wi-name' : 'wi-phone')?.focus(), 0);
                        }}
                      >
                        <span className="picker-row-text">
                          <span className="picker-row-name">{nv.addAsNew(term.trim(), clientNoun)}</span>
                        </span>
                      </button>
                    </>
                  )}

                  {/*
                    Jira GRW-454 — the same search at the other branches, kept apart from this branch's own rows
                    and below them: these are not people who can be booked here yet, they are an offer to take
                    them on.
                  */}
                  {elsewhere.length > 0 ? (
                    <>
                      <h2 className="wi-section-label" role="presentation">
                        {nv.atOtherBranches}
                      </h2>
                      {elsewhere.map((c, j) => {
                        const i = results.length + j;
                        return (
                          <button
                            key={c.id}
                            id={`wi-opt-${i}`}
                            type="button"
                            role="option"
                            tabIndex={-1}
                            aria-selected={activeIdx === i}
                            className={`picker-row wi-row ${activeIdx === i ? 'wi-row-active' : ''}`}
                            onClick={() => bringHere(c)}
                          >
                            {/* This one keeps its right-hand column: "Bring to MG Road" is the action, not a fact. */}
                            <span className="picker-row-text">
                              <span className="picker-row-name">{nameOrNumber(c.name, c.waPhone, nv.noName)}</span>
                              <span className="picker-row-meta">{clientMetaLine(c)}</span>
                            </span>
                            <span className="picker-row-meta">{nv.bringToBranch(branchNameOf(listBranch ?? undefined) ?? '')}</span>
                          </button>
                        );
                      })}
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
  );
  const clientFields = (
    <>
              {pageForm && selected ? (
                <>
                <div className="wi-picked-row">
                  <span className="wi-picked-name">
                    {nameOrNumber(selected.name, selected.phone, nv.noName)}
                    {numberBeside(selected.name, selected.phone) ? <span className="picker-row-meta"> · {selected.phone}</span> : null}
                  </span>
                  <button type="button" className="wi-remove" aria-label={nv.clear} onClick={() => setSelected(null)} disabled={busy}>
                    <IconClose />
                  </button>
                </div>
                {/* On file with a name and no number, and they give one now: it goes onto their record with the visit. */}
                {selected.kind === 'existing' && !selected.phone && !selected.guestOnFile ? (
                  addingPhone || pickedPhone.trim() || pickedPhoneError ? (
                    <PhoneField
                      id="wi-picked-phone"
                      label={nv.phoneRequired}
                      optionalLabel={tcm('optional')}
                      value={pickedPhone}
                      onChange={(v) => {
                        setPickedPhone(v);
                        if (pickedPhoneError) setPickedPhoneError(null);
                      }}
                      error={pickedPhoneError}
                      autoFocus={autoFocusField(addingPhone && !pickedPhone)}
                      /* Not `busy`: that includes saving this number, and a field disabled while its own save fails
                         cannot take the focus that is sent back to it with the reason. */
                      disabled={stage.step === 'saving'}
                    />
                  ) : (
                    <button type="button" className="wi-add-person" onClick={() => setAddingPhone(true)} disabled={busy}>
                      {nv.addPhoneNumber}
                    </button>
                  )
                ) : null}
                </>
              ) : newPersonClosed ? (
                /* Closed on Record payment until it is wanted. Never while it has something to say: a number already
                   typed, or an error on either field, each of which would otherwise be hidden behind this button. */
                <button type="button" className="wi-add-person" onClick={() => setAddingNew(true)} disabled={busy}>
                  {nv.addNameAndNumber}
                </button>
              ) : (
                <>
              <div className="field">
                <label htmlFor="wi-name">
                  <span>
                    {nv.nameRequired}
                    <span className="field-required" aria-hidden="true"> *</span>
                  </span>
                </label>
                <input
                  id="wi-name"
                  type="text"
                  aria-required="true"
                  className={nameError ? 'field-invalid' : undefined}
                  value={newName}
                  placeholder={nv.namePlaceholder}
                  onChange={(e) => {
                    nameEdited.current = true;
                    setNewName(e.target.value);
                    if (nameError) setNameError(false);
                  }}
                />
                {nameError && <div role="alert" className="field-error">{nv.nameMissing}</div>}
              </div>

              {/*
                Required for an advance booking, optional for a walk-in.
                A different rule for a genuinely different situation: the person
                in front of you does not need reminding, and Saturday's customer
                cannot be reminded without a number. The label's required mark says
                which is which. No helper text under it (Jira GRW-530).
              */}
              <PhoneField
                id="wi-phone"
                label={nv.phoneRequired}
                required={later}
                optionalLabel={tcm('optional')}
                value={newPhone}
                onChange={(v) => {
                  phoneEdited.current = true;
                  setNewPhone(v);
                  if (phoneError) setPhoneError(null);
                }}
                error={phoneError}
              />
                </>
              )}

              {/* Jira GRW-341 — a returning client: last time's visit, and the next free times. */}
              {pageForm && !forPayment && selected?.kind === 'existing' && picked.length === 0 && extras.length === 0 && services && providers && offers ? (
                <BookAgainCard
                  clientId={selected.id}
                  services={services}
                  providers={branchProviders}
                  offers={combos}
                  branchId={listBranch}
                  days={days.map((d) => d.iso)}
                  timezone={timezone}
                  later={later}
                  onUse={(plan) => applyPlan(plan)}
                  onPickTime={(plan, time) => bookAgainAt(selected, plan, time)}
                />
              ) : null}
    </>
  );
  /** Why it was not saved; QA 2026-12-29 — and, beside a refusal that stands for this bill, a new one. */
  const errorBox =
    stage.step === 'error' ? (
      <div role="alert" className="wi-error">
        {stage.message}
        <RestoreCustomer refused={refused} shown={stage.message} />
        {stage.changed && onAnother ? (
          <button type="button" className="btn pf-error-go" onClick={onAnother}>
            {tPay('clearAndNew')}
          </button>
        ) : null}
      </div>
    ) : null;

  /*
   * The title names the MODE only once the mode can no longer be changed here (owner, 2026-10-04).
   *
   * The Booking date sets it, so on arrival the screen was called "Walk-in" while the control that decides
   * walk-in-or-not was still below it, unanswered — and the owner had tapped "New booking" to get here. While
   * the date can still change the title is the screen's own name; once a client is picked it can say which of
   * the two this is, because by then it is settled.
   */
  const modeStillOpen = !forPayment && stage.step === 'client';
  const sheetTitle = forPayment ? nv.paymentTitle : modeStillOpen ? nv.pageTitle : later ? nv.laterTitle : nv.title;

  /**
   * Jira GRW-458 — Back is navigation, so it belongs beside the title, not in the tray of actions that
   * create the visit.
   *
   * It used to sit in the footer of three different steps as a ghost button, which left every tray holding
   * one button that was not an outcome: on the walk-in step that was three buttons for two outcomes, and
   * nothing in the row could be aligned without one of them looking like the odd one out.
   *
   * `null` means there is nowhere to go: mid-save, with the lines already written (GRW-290), or paying a
   * token, whose client is the token's and has no client step behind it (GRW-403).
   */
  const goBack = (() => {
    if (busy || linesLocked) return null;
    // Jira GRW-537 — the first screen of the page has Back too: through history, or Home when there is none (the
    // app's own Back, GRW-497). Not in the pop-up, which has its ✕.
    if (asPage && stage.step === 'client') {
      return () => (window.history.length > 1 ? router.back() : router.push('/'));
    }
    // The single page keeps its form on screen after a failed save: Back leaves the page, as it does from the form.
    if (pageForm && stage.step === 'error') {
      return () => (window.history.length > 1 ? router.back() : router.push('/'));
    }
    if ((stage.step === 'details' || stage.step === 'error') && !paysToken) {
      return () => setStage({ step: 'client' });
    }
    if (stage.step === 'when') {
      const client = stage.client;
      return () => setStage({ step: 'details', client });
    }
    return null;
  })();

  /*
   * Owner, 2026-10-10 — after a payment the page IS the done screen, exactly as the three-tap flow ends: no form
   * header, no card, no close cross around it. Only a sheet (an overlay somewhere else) keeps its frame.
   */
  const paidScreen =
    stage.step === 'paid' ? (
      <PaymentDone
        appointmentId={stage.result.appointmentId}
        fixHref={fixVisitHref(stage.result.appointmentId, new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(stage.result.startAt)))}
        totalMinor={stage.totalMinor}
        mode={stage.mode}
        modeLabel={PAYMENT_MODES.some((m) => m.value === stage.mode) ? tcr(`pay.${stage.mode}`) : stage.mode}
        summary={[
          // Jira GRW-403 — the token this payment closed, or the one it was given. A shop's bill goes by its number
          // instead (owner, 2026-12-02): the desk reads the same number its customer got.
          stage.billNo ? nv.receiptBillNo(stage.billNo) : stage.result.tokenNo ? nv.token(stage.result.tokenNo) : null,
          PAYMENT_MODES.some((m) => m.value === stage.mode) ? tcr(`pay.${stage.mode}`) : stage.mode,
          everythingNamed,
          providers?.find((p) => p.id === stage.result.schedulableId)?.displayName ?? null,
        ]
          .filter(Boolean)
          .join(' · ')}
        bill={stage.bill}
        phone={stage.client.phone || null}
        guestOnFile={stage.client.kind === 'existing' && stage.client.guestOnFile === true}
        onNextCustomer={onAnother ?? onClose}
        onDone={onClose}
      />
    ) : null;
  if (paidScreen && presentation === 'page') return paidScreen;

  /* ---------- New booking on a wide desk (Jira GRW-572): who · what · when, side by side ---------- */
  /*
   * The same hooks, helpers and writes as the column above this comment: `clientCombo` and `clientFields` are
   * the phone's own client block, `stylistField` its chips, `whenChoices` its Waiting / Starts now / Pick a
   * time with the date and the free-slot grid, `goButton` its one button. What is new is only the shape — and
   * the menu in the middle, which is the till's tile grid (`DeskServiceGrid`) driven by the same `picked`,
   * `extras` and combo state the one-column form's service sheet drives.
   */
  const deskLines: BillLine[] = comboActive
    ? [
        ...picked.map((p) => ({
          serviceId: p.serviceId,
          name: p.name,
          priceMinor: Number(p.priceMinor ?? 0),
          pkg: { id: offerId!, title: comboTitle ?? nv.combo, priceMinor: Number(comboPriceMinor) },
        })),
        ...extras.map((p) => ({ serviceId: p.serviceId, name: p.name, priceMinor: Number(p.priceMinor ?? 0) })),
      ]
    : picked.map((p) => ({ serviceId: p.serviceId, name: p.name, priceMinor: Number(p.priceMinor ?? 0) }));
  const deskListMinor = everything.reduce((sum, p) => sum + Number(p.priceMinor ?? 0), 0);
  if (deskForm && onForm) {
    /*
     * Owner, 2026-10-19 — one screen, read in the order it is done: WHO (the client box, first and in view), WHEN
     * (Starts now is already chosen; one tap for anything else), then WHAT (the menu, the full width). What was
     * chosen, the free times (they need the services) and Book are a bar along the bottom, and the lines of the bill
     * open from it instead of holding a column of their own.
     *
     * The DAY is chosen before the services but the exact time cannot be: the free times depend on how long the
     * services take. So the earliest free time is picked for you once a service is on the visit.
     */
    /** A date is the whole answer: "later" on that day, and the earliest free time is picked once there is a service. */
    const chooseDay = (iso: string) => {
      setOutcomeWanted('start');
      setDay(iso);
      setDateChosen(true);
      // Jira GRW-535 — a morning time asked for tomorrow is dropped when the day comes back to today and it has passed.
      if (iso === todayIso && timeWanted && timeWanted < nowHm) setTimeWanted('');
    };
    const whenChip = (key: string, on: boolean, label: string, onPress: () => void, off = false) => (
      <button key={key} type="button" role="radio" aria-checked={on} className={`wi-when-opt ${on ? 'wi-when-opt-on' : ''}`} onClick={onPress} disabled={busy || off}>
        {label}
      </button>
    );
    return (
      <>
        {largeAmountDialog}
        {sameVisitDialog}
        {sameStuck ? <p role="alert" className="pf-error">{tb('sameStuck')}</p> : null}
        <div className="walk-in-page wi-desk wi-desk2">
          <div className="sheet-head">
            {goBack ? (
              <button type="button" className="wi-back" aria-label={nv.back} onClick={goBack}>
                <IconArrowLeft />
              </button>
            ) : (
              <span className="wi-back-gap" aria-hidden="true" />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <h1 className="sheet-title">{sheetTitle}</h1>
            </div>
            <span className="wi-close-gap" aria-hidden="true" />
            {pageHead}
          </div>

          <div className="wi-desk2-top">
            <section className="wi-desk2-step">
              <h2 className="pf-wide-h">{clientNoun}</h2>
              {clientCombo}
              <div className="wi-new-person" ref={addNewRef}>
                {clientFields}
              </div>
            </section>
            <section className="wi-desk2-step">
              <h2 className="pf-wide-h" id="wi-desk-when">{nv.deskWhenLabel}</h2>
              <div className="wi-desk2-whenrow">
              <div className="wi-desk2-whenlist" role="radiogroup" aria-labelledby="wi-desk-when">
                {/* Jira GRW-456 — nobody on the branch, or nobody who does this: starting is the one it cannot honour. */}
                {whenChip('now', !queueing && !later, nv.whenNow, () => pickWhen('now'), noStaffHere || noOneCanDoIt)}
                {canQueue ? whenChip('queue', queueing, nv.whenWaiting, () => pickWhen('queue')) : null}
              </div>
              {/*
                A date and a time, nothing between. Either one makes it a booking for later (today, if only a time is
                given); the exact free time is then chosen in the bar once a service is on the visit, starting from the
                one asked for, or the earliest.
              */}
                <div className="field wi-desk2-field">
                  <label htmlFor="wi-desk-date" className="sr-only">{nv.bookingDate}</label>
                  <input
                    id="wi-desk-date"
                    type="date"
                    min={todayIso}
                    value={later && !queueing ? day : ''}
                    onChange={(e) => e.target.value && chooseDay(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="field wi-desk2-field">
                  <label htmlFor="wi-desk-time" className="sr-only">{nv.bookingTime}</label>
                  <select
                    id="wi-desk-time"
                    value={timeWanted}
                    onChange={(e) => {
                      setOutcomeWanted('start');
                      setTimeWanted(e.target.value);
                    }}
                    disabled={busy}
                  >
                    <option value="">{nv.anyTime}</option>
                    {timeOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {/* A token has no stylist: the question only exists once the answer is Starts now or a later day. */}
              {queueing ? null : <div className="wi-desk-stylist">{stylistField}</div>}
            </section>
          </div>

          {services === null ? (
            <section className="pf-wide-mid" aria-busy="true">
              <div className="pf-tiles pf-wide-tiles">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="pf-tile pf-tile-wait" />
                ))}
              </div>
            </section>
          ) : services.length === 0 ? (
            <section className="pf-wide-mid">
              <div className="empty">{nv.noServicesYet}</div>
            </section>
          ) : (
            <DeskServiceGrid
              services={services}
              countOf={countOnBill}
              onMore={addOneMore}
              onLess={removeOneOf}
              full={billCount >= BILL_MAX_LINES}
              money={(minor) => formatMoney(String(minor))}
              packages={combos}
              packageCountOf={(id) => (id === offerId ? 1 : 0)}
              onPickPackage={(o) => (offerId === o.id ? removeCombo() : applyCombo(o))}
            />
          )}

          <div className="wi-desk2-bar">
            {detailsOpen && billCount > 0 ? (
              <div className="wi-desk2-lines">
                <BillRows
                  lines={deskLines}
                  listMinor={deskListMinor}
                  totalMinor={Number(bookTotalMinor)}
                  onLess={(key) => (comboActive && key === offerId ? removeCombo() : removeOneOf(key))}
                />
              </div>
            ) : null}
            {/* The free times need the services (how long they take), so they appear once there is one. */}
            {later && !queueing && picked.length > 0 ? <div className="wi-desk2-slots">{slotsBlock}</div> : null}
            {later && !queueing && picked.length === 0 ? <p className="wi-desk2-hint">{nv.deskTimesAfter}</p> : null}
            {showServicesError ? (
              <div role="alert" className="field-error">
                {nv.servicesMissing}
              </div>
            ) : null}
            {billFull ? (
              <div role="alert" className="field-error">
                {nv.billFull(BILL_MAX_LINES)}
              </div>
            ) : null}
            {errorBox}
            <div className="wi-desk2-row">
              <button type="button" className="wi-desk2-sum" onClick={() => setDetailsOpen((o) => !o)} disabled={billCount === 0} aria-expanded={detailsOpen && billCount > 0}>
                <span>{billCount > 0 ? nv.rowPicked(billCount, formatMoney(bookTotalMinor)) : nv.deskEmpty}</span>
                {billCount > 0 ? <IconChevronDown /> : null}
              </button>
              <div className="wi-desk-go">{goButton}</div>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {/* Jira GRW-478 (U-4) — once a client or a service is picked, a stray tap above the sheet keeps the visit; Close shuts it. */}
      {largeAmountDialog}
      {sameVisitDialog}
      {sameStuck ? <p role="alert" className="pf-error">{tb('sameStuck')}</p> : null}
      {/* New booking's open question, over the form: the menu, the people, or when. */}
      {askSheet}
      {!asPage && <div className="sheet-backdrop" onClick={busy || picked.length > 0 || newName.trim() || newPhone.trim() || stage.step !== 'client' ? undefined : onClose} />}
      <div
        className={asPage ? 'walk-in-page' : 'sheet walk-in-sheet'}
        role={asPage ? undefined : 'dialog'}
        aria-modal={asPage ? undefined : true}
        ref={sheetRef}
        aria-label={asPage ? undefined : forPayment ? nv.paymentTitle : later ? nv.laterTitle : nv.title}
      >
        {!asPage && <div className="sheet-grab" />}

        <div className="sheet-head">
          {/*
            Jira GRW-458 — the left cell is always drawn, empty when there is nowhere to go back to.

            `.sheet-head` is `grid-template-columns: 1fr auto 1fr` (98-service-sheet.css), a header built for
            a control on each side of a centred title. This sheet only ever gave it two children, so the
            title took the first cell, the close button took the MIDDLE, and the third 1fr sat empty: the ✕
            floated in the centre of the header with a column of nothing beside it. Keeping the cell holds
            the title in the middle and the ✕ on the edge, with or without a back arrow.
          */}
          {goBack ? (
            <button type="button" className="wi-back" aria-label={nv.back} onClick={goBack}>
              <IconArrowLeft />
            </button>
          ) : (
            <span className="wi-back-gap" aria-hidden="true" />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Jira GRW-342 — the routed page has no other heading; the pop-up keeps a plain div (it is named by aria-label). */}
            {asPage ? <h1 className="sheet-title">{sheetTitle}</h1> : <div className="sheet-title">{sheetTitle}</div>}
            {pageHead ? null : <div className="sheet-sub">{headSub}</div>}

          </div>
          {/*
            One way out, not two (owner, 2026-10-09). A pop-up is closed by its ✕; a page is left by its back
            arrow. On the routed page both were drawn, 250px apart, and they went to DIFFERENT places — ← to
            whatever opened the page, ✕ always Home — with nothing on either to say which. The ✕ stays on the
            steps where there is nowhere to go back to, so a page is never left with no exit at all.
          */}
          {/*
            The way back to the three-tap screen (owner, 2026-10-10).
            This page is reached by `?full=1` from it, and until now the only way out was the browser's own
            Back — a one-way door. The same switch stands on both sides, and in the same corner on both.
            It takes the slot the ✕ would use, which on this page is an empty 44px span anyway because the
            back arrow is the way out. Phones only (CSS): at a desk this IS the form for Record payment, so
            there is nothing to switch to.
          */}
          {forPayment && asPage && goBack ? (
            <FormModeSwitch now="advanced" simpleHref={`/appointments/new?purpose=payment${payTokenQuery}`} advancedHref={`/appointments/new?purpose=payment&full=1${payTokenQuery}`} />
          ) : asPage && goBack ? (
            <span className="wi-close-gap" aria-hidden="true" />
          ) : (
            <button type="button" className="wi-close" aria-label={nv.close} onClick={onClose} disabled={busy}>
              <IconClose />
            </button>
          )}
          {/*
            A row of its own, not the middle cell's sub-line: `.sheet-head` is `1fr auto 1fr`, so between a back
            arrow and a ✕ the middle cell is about 230px at 375 and the branch name came out as "MG Road…".
            Spanning all three columns gives the name the header's full width.
          */}
          {pageHead}
        </div>

        {/* ---------- Stage 1: find them ---------- */}
        {(stage.step === 'client' || (pageForm && onForm)) && (
          <div className="wi-body" id="wi-client-panel">
            {pageForm && errorBox}
            {pageForm && tokenGone && <div role="alert" className="wi-error">{nv.tokenGone}</div>}
            {/*
              Jira GRW-520 — a combobox: the matches float in a dropdown under the box instead of pushing the
              form down. Pointer-down on the dropdown is kept from taking focus off the input, so a tap on a row
              is not preceded by the box losing focus and the dropdown closing under the finger (iOS gives a
              button no focus, so that blur arrives with no related target).
            */}
            {/* Either page's branch is in the header (`pageHead`), not here. */}

            {clientCombo}

            {/* Jira GRW-517 — no list of previous clients: a client is found by typing, or added below. */}

            {/*
              Jira GRW-514 — adding someone new is on this screen, under the search, not a button to another one.
              Jira GRW-518 — with no heading or icon of its own, and no margin above it: just the two fields.
              The old second step (name, phone, "Use this person") is these same fields and the same checks.
            */}
            <div className="wi-new-person" ref={addNewRef}>
              {clientFields}

              {/*
              Jira GRW-518 · GRW-519 · GRW-521 — the Booking date, last: search, name, phone, then when. It shows
              today. Today is a walk-in now; a later day is a booking for that day (and needs a phone). Never
              before today; set back to today, or cleared, it is a walk-in again.
            */}
            {/* Jira GRW-529 — date and time share one row. */}
            {/* Record payment never asks: both controls were `disabled` here, and the header says "Now 10:51 PM" instead. */}
            {/* New booking asks it once, inside the When row, where the free-slot grid is there to answer it properly. */}
            {forPayment || bookForm ? null : (
            <div className="wi-when">
            <div className="field wi-date-field">
              <label htmlFor="wi-date">
                {nv.bookingDate}
              </label>
              <input
                id="wi-date"
                type="date"
                min={todayIso}
                value={day}
                onChange={(e) => {
                  const v = e.target.value;
                  const next = !v || v < todayIso ? todayIso : v;
                  setDay(next);
                  setDateChosen(next > todayIso);
                  // Jira GRW-535 — a morning time chosen for tomorrow is dropped when the date comes back to today and
                  // it has passed. Only here: a clock tick never clears a time the person has just picked.
                  if (next === todayIso && timeWanted && timeWanted < nowHm) setTimeWanted('');
                }}
              />
            </div>

            {/*
              Jira GRW-527 — the Booking time, after the date. Optional: empty is a walk-in now. A time makes it a
              booking — for the date shown, so "later today" is a time on today. It is a list of quarter-hours from now (today), so a past time cannot be chosen.
            */}
            <div className="field wi-date-field">
              <label htmlFor="wi-time">
                {nv.bookingTime}
              </label>
              <select id="wi-time" value={timeWanted} onChange={(e) => setTimeWanted(e.target.value)}>
                {/* Jira GRW-534 — today the empty entry shows the current time and is still a walk-in; another day, "Any time". */}
                <option value="">
                  {day === todayIso ? nv.timeNow(nowLabel) : nv.anyTime}
                </option>
                {timeOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            </div>
            )}

            {pageForm ? (
              <>
                {bookForm ? bookRows : servicesAndStylist}

                {/* Free times for what was chosen, once there is something to fit: the booking time asked for above is picked if it is free. */}
                {later && picked.length > 0 && !bookForm ? (
                  <>
                    {slotError && <div role="alert" className="wi-error">{slotError}</div>}
                    <h2 className="wi-section-label">{nv.whichTime}</h2>
                    {loadingSlots ? (
                      <div className="empty">{nv.loadingTimes}</div>
                    ) : !slots || slots.slotCount === 0 ? (
                      <div className="empty" id="wi-no-times">
                        {nv.noTimes}
                      </div>
                    ) : (
                      <div className="wi-slot-grid" role="group" aria-label={nv.whichTime}>
                        {slots.sections.flatMap((sec) =>
                          sec.slots.map((slot) => (
                            <button
                              key={slot.utc}
                              type="button"
                              aria-pressed={slotUtc === slot.utc}
                              className={`wi-slot ${slotUtc === slot.utc ? 'wi-slot-on' : ''}`}
                              onClick={() => setSlotUtc(slot.utc)}
                              disabled={busy}
                            >
                              {slot.local}
                            </button>
                          )),
                        )}
                      </div>
                    )}
                  </>
                ) : null}

                <div className={`modal-actions wi-actions wi-acts ${forPayment ? 'wi-pay-actions' : ''}`}>
                  {/*
                    Jira GRW-648 — points sit above how it is being paid, because that is what they are: part
                    of how this bill is settled. The same row the counter draws, from the same component.
                  */}
                  {forPayment && redeemRow}
                  {/* Record payment: how they paid sits in the tray beside Mark done (GRW-290). */}
                  {forPayment && (
                    <div className="wi-pay-modes" role="radiogroup" aria-label={nv.howPaid}>
                      <span className="wi-pay-modes-label">{nv.howPaid}</span>
                      <div className="wi-chips">
                        {PAYMENT_MODES.map((m) => (
                          <button
                            key={m.value}
                            type="button"
                            role="radio"
                            aria-checked={paymentMode === m.value}
                            className={`wi-chip wi-pay-tile ${paymentMode === m.value ? 'wi-chip-on' : ''}`}
                            onClick={() => setPaymentMode(m.value)}
                            disabled={busy}
                          >
                            <span className={`wi-pay-icon wi-pay-icon-${m.value}`} aria-hidden="true">{PAY_ICONS[m.value]}</span>
                            {tcr(`pay.${m.value}`)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {outcomeChips}
                  {trayTotal ? <div className="wi-tray-row">{trayTotal}{goButton}</div> : goButton}
                </div>
              </>
            ) : null}

            {!pageForm && (
              <>
            {/* Jira GRW-458 — Back is in the header now; this tray holds the one action that moves forward. */}
              <div className="modal-actions wi-actions wi-acts">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (!realName(newName)) {
                      setNameError(true);
                      return;
                    }
                    /*
                     * A walk-in may give no number; anyone who gives one must
                     * give a real one. A half-typed number saved as-is is the
                     * shape that produced `+91786545789` in the live data.
                     */
                    const phoneProblem = checkPhone(newPhone, { required: later });
                    if (phoneProblem) {
                      setPhoneError(phoneProblem);
                      return;
                    }
                    setStage({
                      step: 'details',
                      client: { kind: 'new', name: newName.trim(), phone: toStoredPhone(newPhone) ?? '' },
                    });
                  }}
                >
                  {nv.useThisPerson}
                </button>
                {/* Jira GRW-523 — on the page, a way out to Home under the one action that moves forward. */}
                {asPage ? (
                  <button type="button" className="btn btn-ghost wi-act-alt" onClick={() => router.push('/')}>
                    {nv.backToHome}
                  </button>
                ) : null}
              </div>
              </>
            )}
            </div>
          </div>
        )}

        {/* ---------- Stage 2: what are they having ---------- */}
        {!pageForm && (stage.step === 'details' || stage.step === 'saving' || stage.step === 'error') && (
          <div className="wi-body">
            {errorBox}

            {/* Jira GRW-453 — once the branch is settled it is said, not asked: the client was picked from this
                branch's own list, and a token's visit is already at its branch. Changing it here would leave the
                client belonging to one branch and the booking to another, which the database refuses. */}
            {branchSettled && branches.length > 1 && branchNameOf(listBranch ?? undefined) ? (
              /*
               * Said in one line, not asked (owner, 2026-10-04). It was a "Which branch?" heading over a
               * single chip — a question with one possible answer, 44px of control that cannot change
               * anything, at the top of the screen. `entering-data.md` asks the opposite: pre-gather what
               * you can and ask for the rest. A one-branch salon is told nothing at all, because there is
               * nothing to tell; with branches it still matters WHICH one this booking lands at, so the
               * line stays.
               */
              <p className="wi-at-branch">{nv.atBranch(branchNameOf(listBranch ?? undefined)!)}</p>
            ) : null}

            {/* Jira GRW-379 — first, because the branch decides the menu below it. Jira GRW-453 — and only while
                it is still open to change: for a new client, who becomes a client of whichever branch is chosen. */}
            {branches.length > 1 && !branchSettled ? (
              <>
                {/* Jira GRW-522 — a dropdown, not a row of chips that wrapped to three lines with five branches. */}
                <div className="field wi-branch-field">
                  <label htmlFor="wi-branch">{nv.whichBranch}</label>
                  <select
                    id="wi-branch"
                    value={branchId ?? ''}
                    onChange={(e) => {
                      branchTouched.current = true;
                      // Its menu, stylist and chair are cleared with it (the reset beside `listBranch`).
                      setBranchId(e.target.value);
                    }}
                    disabled={busy || linesLocked}
                  >
                    {branches.map((b, i) => (
                      <option key={b.id} value={b.id}>
                        {i === 0 ? tw('mainSuffix', { name: b.name }) : b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}

            {/* Jira GRW-341 — a returning client: last time's visit, and the next free times. */}
            {stage.step === 'details' && stage.client.kind === 'existing' && picked.length === 0 && extras.length === 0 && services && providers && offers ? (
              <BookAgainCard
                clientId={stage.client.id}
                services={services}
                providers={branchProviders}
                offers={combos}
                branchId={listBranch}
                days={days.map((d) => d.iso)}
                timezone={timezone}
                later={later}
                onUse={(plan, moveOn) => {
                  applyPlan(plan);
                  if (moveOn) setStage({ step: 'when', client: stage.client });
                }}
                onPickTime={(plan, time) => bookAgainAt(stage.client, plan, time)}
              />
            ) : null}

            {servicesAndStylist}

            <div className={`modal-actions wi-actions wi-acts ${forPayment ? 'wi-pay-actions' : ''}`}>
              {/*
                Jira GRW-290 — the payment mode lives in the pinned footer, not
                the scrolling body. On a phone the body scrolls, and chips above
                the footer ended up half-hidden behind it: the one choice that
                goes with Mark done has to be on screen with Mark done.
              */}
              {/* Jira GRW-648 — and in the pinned footer too, for the same reason the modes are there. */}
              {forPayment && redeemRow}
              {forPayment && (
                <div className="wi-pay-modes" role="radiogroup" aria-label={nv.howPaid}>
                  <span className="wi-pay-modes-label">{nv.howPaid}</span>
                  <div className="wi-chips">
                    {PAYMENT_MODES.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        role="radio"
                        aria-checked={paymentMode === m.value}
                        className={`wi-chip wi-pay-tile ${paymentMode === m.value ? 'wi-chip-on' : ''}`}
                        onClick={() => setPaymentMode(m.value)}
                        disabled={busy}
                      >
                        <span className={`wi-pay-icon wi-pay-icon-${m.value}`} aria-hidden="true">{PAY_ICONS[m.value]}</span>
                        {tcr(`pay.${m.value}`)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(() => {
                /*
                 * Jira GRW-458 — the tray holds outcomes, and the one this branch can actually honour
                 * comes LAST: the bottom of the stack on a phone, the right of the row on a desktop,
                 * filled in either. (Back left for the header; GRW-403's "a token has no client step
                 * behind it" is decided there now, with the rest of the going-back.)
                 *
                 * When every chair is busy, the queue IS the answer. Leaving "Start now" as the big
                 * green button there offers something the branch cannot do — GRW-456 had to disable it
                 * outright at a branch with no staff, which is the screen admitting it put the wrong
                 * thing first. So the two swap places and "Start now anyway" steps back.
                 *
                 * The swap is a reorder of these two elements, never `order` in CSS: GRW-451 is why the
                 * eye and Tab have to be given one sequence, not two.
                 */
                const queueLeads = queueOffered && noChairFree;
                const go = (
                  <button
                    key="go"
                    type="button"
                    className={queueLeads ? 'btn btn-ghost wi-act-alt' : 'btn'}
                    onClick={() => {
                      if (later) return setStage({ step: 'when', client: stage.client });
                      // Paying a token on the Record payment page: the same Mark done as the plain page, which says
                      // what is missing (and takes the eye there) rather than sitting greyed out.
                      if (payPage) {
                        const ready = checkBeforeMarkDone(stage.client);
                        if (ready) void submit(ready);
                        return;
                      }
                      void submit(stage.client);
                    }}
                    // Jira GRW-456 — a walk-in needs a chair and there is none; the queue beside it still takes them.
                    disabled={
                      busy ||
                      (!payPage && picked.length === 0) ||
                      (forPayment && !payPage && !amountsValid) ||
                      (!later && !forPayment && (noStaffHere || noOneCanDoIt))
                    }
                  >
                    {busy
                      ? nv.saving
                      : later
                        ? nv.next
                        : forPayment
                          ? nv.markDone
                          : queueLeads
                            ? nv.startAnyway
                            : nv.start}
                  </button>
                );
                // The bill's total beside Mark done, as on the plain Record payment page.
                if (!queueOffered && trayTotal) return <div className="wi-tray-row">{trayTotal}{go}</div>;
                if (!queueOffered) return go;
                const queue = (
                  <button
                    key="queue"
                    type="button"
                    className={queueLeads ? 'btn wi-queue-btn' : 'btn btn-ghost wi-act-alt wi-queue-btn'}
                    onClick={() => void queueIt(stage.client)}
                    disabled={busy || linesLocked}
                  >
                    {nv.addToQueue}
                  </button>
                );
                return queueLeads ? [go, queue] : [queue, go];
              })()}
            </div>
          </div>
        )}

        {/* ---------- Stage 2b (`later` only): when ---------- */}
        {!pageForm && stage.step === 'when' && (
          <div className="wi-body">
            {slotError && <div role="alert" className="wi-error">{slotError}</div>}
            <h2 className="wi-section-label">{nv.whichDay}</h2>
            <div className="wi-chips" role="group" aria-label={nv.whichDay}>
              {days.map((d) => (
                <button
                  key={d.iso}
                  type="button"
                  aria-pressed={day === d.iso}
                  className={`wi-chip ${day === d.iso ? 'wi-chip-on' : ''}`}
                  onClick={() => setDay(d.iso)}
                >
                  {d.label}
                </button>
              ))}
            </div>

            <h2 className="wi-section-label">{nv.whichTime}</h2>
            {loadingSlots ? (
              <div className="empty">{nv.loadingTimes}</div>
            ) : !slots || slots.slotCount === 0 ? (
              <div className="empty" id="wi-no-times">
                {nv.noTimes}
              </div>
            ) : (
              /*
               * Times as a grid, not the ragged wrap the free-times screen
               * uses. That page lays slots out with `flex-wrap`, so each card
               * sizes to its own text and "9:00 AM" and "10:30 AM" produce
               * columns that do not line up. Equal columns are easier to scan
               * and the whole point of this screen is scanning.
               */
              <div className="wi-slot-grid" role="group" aria-label={nv.whichTime}>
                {slots.sections.flatMap((sec) =>
                  sec.slots.map((slot) => (
                    <button
                      key={slot.utc}
                      type="button"
                      aria-pressed={slotUtc === slot.utc}
                      className={`wi-slot ${slotUtc === slot.utc ? 'wi-slot-on' : ''}`}
                      onClick={() => setSlotUtc(slot.utc)}
                    >
                      {slot.local}
                    </button>
                  )),
                )}
              </div>
            )}

            {slotUtc && (
              <div className="wi-summary">
                {everythingNamed} · {tmin('minutes', { count: totalMinutes(everything) })}
              </div>
            )}

            {/* Jira GRW-458 — Back is in the header now; this tray holds the one action that books the visit. */}
            <div className="modal-actions wi-actions wi-acts">
              <button
                type="button"
                className="btn"
                onClick={() => void submit(stage.client)}
                disabled={!slotUtc}
                aria-describedby={!slots || slots.slotCount === 0 ? 'wi-no-times' : undefined}
              >
                {nv.bookIt}
              </button>
            </div>
          </div>
        )}

        {/* ---------- Stage 3a: waiting in the queue (Jira GRW-222) ---------- */}
        {stage.step === 'queued' && (
          <div className="wi-body">
            <div className="wi-done">
              <IconCheck />
              <div>
                <div className="wi-done-title">{stage.tokenNo ? nv.token(stage.tokenNo) : nv.queued}</div>
                <div className="wi-done-sub">
                  {[clientName(stage.client), everythingNamed].filter(Boolean).join(' · ')}
                </div>
              </div>
            </div>
            {/* Owner, 2026-10-07 — the same hand-over as the bill: the token to send, if they gave a number. */}
            {stage.confirm ? <ReceiptShare bill={stage.confirm} phone={stage.client.phone || null} kind="confirm" /> : null}
            <button type="button" className={`sheet-item wi-finish ${stage.confirm ? 'wi-finish-quiet' : ''}`} onClick={onClose}>
              {nv.done}
            </button>
          </div>
        )}

        {/* ---------- Stage 3p: paid (Jira GRW-290) ---------- */}
        {/*
          Owner, 2026-10-10 — the SAME done screen as the three-tap flow, not a look-alike: the amount said out loud,
          the chime, Next customer, keeping a number typed here. `PaymentDone` is that screen; both forms render it.
        */}
        {stage.step === 'paid' && presentation !== 'page' ? paidScreen : null}

        {/* ---------- Stage 3: recorded ---------- */}
        {stage.step === 'done' && (
          <div className="wi-body">
            <div className="wi-done">
              <IconCheck />
              <div>
                <div className="wi-done-title">{later ? nv.booked : nv.recorded}</div>
                <div className="wi-done-sub">
                  {/* Jira GRW-403 — a walk-in gets the branch's next token; an advance booking gets one on arrival. */}
                  {stage.result.tokenNo ? `${nv.token(stage.result.tokenNo)} · ` : ''}
                  {/*
                    Jira GRW-451 — WHEN, for a booking that is not now.
                    "Booked · Haircut · Nisha" is the one confirmation whose most important fact was missing:
                    the day and time are what the receptionist reads back to the client, and they had to be
                    taken on trust from the slot that was tapped two screens ago. A walk-in says nothing here,
                    because "now" is the whole of its answer.
                  */}
                  {later
                    ? `${formatDateWithWeekday(stage.result.startAt, timezone, { withYear: false, locale })} · ${clockTime(stage.result.startAt)} · `
                    : ''}
                  {everythingNamed} ·{' '}
                  {providers?.find((p) => p.id === stage.result.schedulableId)?.displayName ?? providerNoun}
                </div>
              </div>
            </div>

            {/*
              The overlap, said out loud.
              12-conventions.md records this as a Known gap: checkout has
              tolerated overlapping records since GRW-007 and has never told
              anybody. A calendar quietly showing two people in one chair is
              worse than a sentence explaining why.
            */}
            {stage.result.overlapping && (
              <div className="wi-overlap">
                {nv.overlap(
                  providers?.find((p) => p.id === stage.result.schedulableId)?.displayName ?? providerNoun,
                )}
              </div>
            )}

            {/*
              Jira GRW-676 (SAL-05) — the same client, already booked at this time with somebody else. Two stylists
              can each be free at 11:00, so nothing stopped it and nothing said it. The booking is made (a mother
              booking herself and her daughter under one number looks exactly like this); the desk is told, in the
              same amber as the overlap above, because it is the same kind of news.
            */}
            {stage.result.clientAlsoBooked && (
              <div className="wi-overlap" role="status" data-testid="client-also-booked">
                {nv.alsoBooked(
                  clientName(stage.client),
                  clockTime(stage.result.clientAlsoBooked.startAt),
                  stage.result.clientAlsoBooked.staffName,
                )}
              </div>
            )}

            {/*
              No till for a future booking. Nobody has had the service and
              nobody is paying today; the money is taken from Bookings on the
              day, through the same checkout. Offering it here would invite a
              payment recorded against a visit that has not happened.
            */}
            {!later && (
              <>
                {/*
                  Owner, 2026-10-10 — Record payment, not a till of its own.
                  Taking money is one job, and the desk should meet one screen doing it whether the person
                  walked in or was booked. The visit's own day rides in the address because there is no read
                  for one appointment by id; `?visit=` fills the flow in from it and settles it with
                  `checkout`, never a second sale.
                */}
                <button
                  type="button"
                  className="sheet-item wi-take-payment"
                  onClick={() => router.push(payVisitHref(stage.result, timezone))}
                >
                  {nv.takePayment}
                </button>
              </>
            )}
            {/*
              Owner, 2026-10-07 — and the booking itself, to send: the day and time are what the client has to
              remember, and until now they were read out at the counter and nowhere else.
            */}
            {stage.confirm ? <ReceiptShare bill={stage.confirm} phone={stage.client.phone || null} kind="confirm" /> : null}
            <button type="button" className={`sheet-item wi-finish ${stage.confirm ? 'wi-finish-quiet' : ''}`} onClick={onClose}>
              {nv.done}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
