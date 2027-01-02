import type { PageGrid } from '../lib/areas';
import type { Appointment } from '../lib/api-types';
import { percentOffMinor } from '../appointments/new/bill-discount';
import { namedOffers, orderLineAmounts } from '../lib/order-discount';
import type { MemberRole } from '../lib/nav-policy';

/**
 * The POS tab has three modes:
 * - `sell`: ring a sale up (with a live kitchen token strip above the grid)
 * - `queue`: track today's active tokens in queue vs completed today
 * - `return`: take a product back onto the shelf
 *
 * Sell and Queue are open to everyone who may open the till. Return is open to exactly the people the API lets call
 * `POST /api/v1/sales/:visitKey/returns` — the owner and manager, and a front desk only when the owner has opened the
 * Sales tab to them (`ROUTE_TAB` in `src/api/security/report-access.ts`). Drawing a Return mode for anyone else would
 * be a screen whose every tap answers 403.
 */
export type PosMode = 'sell' | 'queue' | 'return';

export type PosTokenState = 'preparing' | 'completed';
export type PosTokenOverride = PosTokenState | `preparing:${number}`;

/**
 * Whether an order is still in the queue — the till's rule, and the one Home's queue card uses too (QA 2026-11-14:
 * Home read "2 in queue" while the till read "All caught up", because Home never looked at the handover).
 *
 * The shop's answer first: handed over on any device is done, and for an order whose handover the server keeps that is the whole
 * rule (Jira GRW-809). For one rung up before it did, this device's own flag (a local "done" does not
 * clear an unpaid order). Then the default: unpaid, or rung up within the last thirty minutes, is still preparing.
 */
export function queueStateOf(o: {
  handedOverAt: string | null | undefined;
  paymentPending: boolean;
  override: PosTokenOverride | undefined;
  elapsedMin: number;
  /** Jira GRW-809 — the server keeps this order's handover: no device's mark and no clock counts. */
  handoverKept?: boolean;
}): PosTokenState {
  if (o.handedOverAt) return 'completed';
  if (o.handoverKept) return 'preparing';
  if (!o.paymentPending && o.override === 'completed') return 'completed';
  if (o.override === 'preparing' || (typeof o.override === 'string' && o.override.startsWith('preparing:'))) return 'preparing';
  return o.paymentPending || o.elapsedMin <= 30 ? 'preparing' : 'completed';
}

/**
 * Jira GRW-809 (M11) — a payment hands the order over only where nothing is still to be cooked: no kitchen, or the kitchen has said
 * Ready. Otherwise it stays in the queue, paid, with its own "Handed over".
 */
export const handsOverOnPayment = (kitchen: boolean, kitchenReady: boolean): boolean => !kitchen || kitchenReady;

/** Jira GRW-809 (FR-8) — the counter's orders still to be paid, and what they come to. */
export function unpaidSummary(tokens: ReadonlyArray<{ paymentPending: boolean; totalMinor: number }>): { count: number; totalMinor: number } {
  const unpaid = tokens.filter((tk) => tk.paymentPending);
  return { count: unpaid.length, totalMinor: unpaid.reduce((sum, tk) => sum + tk.totalMinor, 0) };
}

/**
 * One row on a Pickup card. A dish's row also carries what editing it on the card needs (Jira GRW-747, owner 2026-11-23: "should be able
 * to edit in same card"): its product, its price for one, and the bill lines it is made of — "Add items" writes its own lines, so one
 * row can be two lines, newest last.
 */
export interface PosTokenItem {
  name: string;
  qty: number;
  paidMinor: number;
  productId?: string | null;
  variantId?: string | null;
  priceMinor?: number;
  /** QA, 2026-12-29 — what each bill line of the row was rung up at, before the bill's discount: what the receipt says (`rungUpItems`). `said`: `saysDrawn`. */
  rungUp?: Array<{ qty: number; amountMinor: number; said?: boolean }>;
  /** QA, 2026-12-29 — the GST added on top, worked out again when the order is paid: a line below the dishes, never one of them. */
  tax?: true;
  lines?: Array<{ id: string; qty: number }>;
  /** Chosen with add-ons: Edit can take some off, but one more needs its choices (Add items asks them). */
  hasAddons?: boolean;
}

export interface PosDailyToken {
  /** Jira GRW-714 — the kitchen says it is ready to hand over. */
  kitchenReady?: boolean;
  /** Jira GRW-809 — the till an unpaid order stays on: only it takes the money with no internet. */
  heldByLetter?: string;
  id: string;
  /** 0 for an order taken offline: it has no plain number, and `tokenLabel` is its till's token ("A12"). */
  tokenNo: number;
  tokenLabel: string;
  /** Jira GRW-716 — an order taken while the till was offline: "A12". */
  offlineToken: string | null;
  startAt: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  /** The number to show where there is no name: only a login that may open Customers is sent it (QA, 2026-12-29). */
  customerNumber?: string;
  /** Review, 2026-12-29 — a bill with a client on file, who may have no name and a number this login is not sent. */
  guestOnFile?: boolean;
  /** Review, 2026-12-29 — such a guest whom this login added itself, and may change while the order is unpaid. */
  guestMayChange?: boolean;
  channel: string;
  paymentMode: string | null;
  paymentPending: boolean;
  totalMinor: number;
  items: PosTokenItem[];
  itemsSummary: string;
  state: PosTokenState;
  /** Owner, 4 Nov 2026 — when the shop handed it over, as the server knows it; null while it waits. */
  handedOverAt: string | null;
  elapsedMin: number;
  /** QA 2026-12-29 — how many times its bill was read again on the payment screen, because it had changed (`billReadAgain`). */
  readAgain?: number;
  /** QA 2026-12-29 (F4) — it opened on another bill than the table's sheet showed (`openedOver`): said until it is paid. */
  movedAtOpen?: true;
}

/** QA 2026-12-29 — the order on the payment screen with its bill as it is now: its guest and its name on the screen stay. */
export function billReadAgain(shown: PosDailyToken, now: PosDailyToken): PosDailyToken {
  return { ...shown, totalMinor: now.totalMinor, items: now.items, itemsSummary: now.itemsSummary, readAgain: (shown.readAgain ?? 0) + 1 };
}

/** What a screen shows of a bill: its total, and its dishes by bill line with what is left of each. */
export interface BillShown {
  totalMinor: number;
  lines: Array<{ id: string; qty: number }>;
}

/** The dishes on the payment screen, for the server to compare (QA 2026-12-29, F1). An older API names no lines: none. */
export function linesShown(shown: Pick<PosDailyToken, 'items'>): BillShown['lines'] | undefined {
  const lines = shown.items.flatMap((i) => i.lines ?? []);
  return lines.length > 0 ? lines : undefined;
}

/** QA 2026-12-29 (F4) — a table's bill as its payment opens; not the one its sheet showed, it lists its dishes and says so. */
export function openedOver(shown: BillShown | undefined, now: PosDailyToken): PosDailyToken {
  const lines = linesShown(now);
  const said = (of: BillShown['lines']) => of.map((l) => `${l.id} ${l.qty}`).sort().join();
  if (!shown || (shown.totalMinor === now.totalMinor && (!lines || said(shown.lines) === said(lines)))) return now;
  return { ...now, readAgain: 1, movedAtOpen: true };
}

/**
 * Jira GRW-809 (FR-2, FR-6) — this device keeps a payment (no internet, or no answer) only for a pickup order that stays on its till.
 * A table's bill (opened with no token number), an order taken online and another till's are said to have no answer, and sent again as they are.
 */
export const mayKeepPayment = (tk: Pick<PosDailyToken, 'tokenNo' | 'offlineToken' | 'heldByLetter'>, letter: string | null): boolean =>
  (tk.tokenNo !== 0 || Boolean(tk.offlineToken)) && letter !== null && tk.heldByLetter === letter;

/** What the dishes shown come to: the bill without the GST added on top, as the quote counts it. */
export const dishesMinor = (shown: Pick<PosDailyToken, 'items'>): number => shown.items.reduce((n, i) => (i.tax ? n : n + i.paidMinor), 0);

/** Review, 2026-12-29 — the quote is of another bill than the dishes shown: somebody changed it since. Null: not quoted yet. */
export const billMoved = (shown: Pick<PosDailyToken, 'items'>, quotedMinor: number | null): boolean => quotedMinor !== null && quotedMinor !== dishesMinor(shown);

/** A discount given as a % is that % of the bill as it is now; one given as an amount stays. */
export function percentAgain<T extends { offMinor: number; pct: number | null }>(given: T, billMinor: number): T {
  const offMinor = given.pct === null ? given.offMinor : percentOffMinor(billMinor, given.pct);
  return offMinor === given.offMinor ? given : { ...given, offMinor };
}

/** Does the line say what the till drew it at? The service charge and the GST need not: no till draws them (the order page's rule, `billOff`). */
export const saysDrawn = (l: { kind?: string; drawnMinor?: string | null }): boolean => (l.kind ?? 'item') !== 'item' || l.drawnMinor != null;

/**
 * QA, 2026-12-29 — an order paid later, as its receipt lists it: every piece at the price it was rung up at, and what had already
 * come off the bill then ("Keep payment pending" with 10% off), so the receipt says "@ ₹100" and one Discount line, as a bill
 * paid at once does. It said "@ ₹90" and named no discount. A piece's price is its own bill line's: the same dish added
 * later at another price is never averaged with it. An order that does not say is at what is charged, as before.
 */
export function rungUpItems(all: readonly PosTokenItem[]): { products: Array<{ name: string; amountMinor: number }>; offMinor: number; taxed: boolean; said: boolean } {
  const items = all.filter((i) => !i.tax);
  const products = items.flatMap((item) =>
    (item.rungUp ?? [{ qty: item.qty, amountMinor: item.paidMinor }]).flatMap((l) => {
      const count = Math.max(1, l.qty);
      const unit = Math.round(l.amountMinor / count);
      return Array.from({ length: count }, (_, i) => ({ name: item.name, amountMinor: i === count - 1 ? l.amountMinor - unit * (count - 1) : unit }));
    }),
  );
  return { products, offMinor: products.reduce((n, p) => n + p.amountMinor, 0) - items.reduce((n, i) => n + i.paidMinor, 0), taxed: items.length < all.length, said: items.every((i) => i.rungUp?.every((l) => l.said)) };
}

/**
 * QA, 2026-12-29 — what stands between those lines and the total on the receipt of an order paid later: each offer it took by
 * name (`took`, the server's answer), the counter's own discount (`restMinor`: what came off when it was sent, and `offNow` —
 * the discount, or the coupon — at payment), and the GST added on top, on what was left after them and the points. An order whose total
 * was typed UP was charged, with its offers put back, above its lines: `restMinor` is then below 0 by what was added, as on the order page.
 */
export function settledOff(rung: ReturnType<typeof rungUpItems>, offNow: number, took: ReadonlyArray<{ name: string; offMinor: number }>, paidMinor: number, pointsMinor: number) {
  const offMinor = rung.offMinor + offNow;
  const charged = rung.products.reduce((n, p) => n + p.amountMinor, 0) - offMinor - pointsMinor;
  const restMinor = offMinor - took.reduce((n, o) => n + o.offMinor, 0);
  const named = rung.said && restMinor < 0 ? { offers: [...took], restMinor } : namedOffers(offMinor, took);
  return { ...named, taxMinor: rung.taxed ? Math.max(0, paidMinor - charged) : 0 };
}

/**
 * What a paid order is called on the receipt screen: its token, or for a table (which has none, and said "Token 0") the
 * table: "Table T1" (QA, 2026-12-29). A table the owner named "Family table" is that, not "Table Family table".
 */
export function calledBy(tk: Pick<PosDailyToken, 'tokenNo' | 'tokenLabel'>, token: (n: number) => string, table: (name: string) => string): string {
  if (tk.tokenNo > 0) return token(tk.tokenNo);
  return /table|टेबल/i.test(tk.tokenLabel) ? tk.tokenLabel : table(tk.tokenLabel);
}

/** Whose bill the payment screen is on: the table by the same name (it said "T1"), an order by its number, one taken offline too. */
export function payingFor(tk: Pick<PosDailyToken, 'tokenNo' | 'tokenLabel' | 'offlineToken'>, table: (name: string) => string): string {
  return tk.offlineToken ? tk.tokenLabel : calledBy(tk, () => tk.tokenLabel, table);
}

/**
 * Review, 2026-12-29 — a name with no number, as it is sent for an order (a kitchen's only). A guest already on the order
 * stays on it, points and all, unless the name is asked for in their place: that is asked only where the desk can see who
 * they are replacing. A guest this login reads as "No name" is not replaced by a name typed for them. `guestOnFile`: a guest
 * this desk just added is on the order, and a login that is not sent them is not sent their id either.
 */
export function nameOnBill(tk: Pick<PosDailyToken, 'customerId' | 'customerName' | 'customerNumber' | 'guestOnFile' | 'guestMayChange'>, name: string): { name: string; replaceGuest?: true } {
  return (tk.customerId || tk.guestOnFile) && (tk.customerName?.trim() || tk.customerNumber || tk.guestMayChange) ? { name, replaceGuest: true } : { name };
}

/**
 * Review, 2026-12-29 — a name alone was sent for an order and the server kept the guest already on it, whom this desk had not
 * seen (another desk added them). There is a guest; who they are, this desk does not know: no name or number it had stands for
 * them, or a second try would ask for the name in their place (`nameOnBill`).
 */
export function guestKept(customerId: string): { customerId: string; customerName: string; customerPhone: null; customerNumber: undefined; guestOnFile: true; guestMayChange: undefined } {
  return { customerId, customerName: '', customerPhone: null, customerNumber: undefined, guestOnFile: true, guestMayChange: undefined };
}

/** Review, 2026-12-29 — whether "change the guest" can do anything: the server keeps a guest this login is not told of, unless it added them. */
export function mayChangeGuest(tk: Pick<PosDailyToken, 'customerName' | 'customerNumber' | 'guestOnFile' | 'guestMayChange'>): boolean {
  return !tk.guestOnFile || Boolean(tk.customerName?.trim() || tk.customerNumber || tk.guestMayChange);
}

/**
 * QA, 2026-12-29 — the guest who was on the order already and stays, whatever was typed over them; null when the change was made.
 * The server says so (`guestStays`). One from before that word: a name alone never makes a customer, so one in the answer is them.
 */
export function guestWhoStays(picked: { id: string | null; waPhone: string | null }, res: { customerId?: string | null; guestStays?: true }): string | null {
  return res.guestStays || (!picked.id && !picked.waPhone) ? (res.customerId ?? null) : null;
}

/** An order after a waiter's typed name was sent for it: the name is its guest, unless the server kept one (`customerId`). */
export function namedAtTable(tk: PosDailyToken, name: string, customerId?: string | null): PosDailyToken {
  return customerId ? { ...tk, ...guestKept(customerId) } : { ...tk, customerName: name };
}

/** Formats daily token number as `#01`..`#99`, `#100`+. */
export function formatTokenNo(n: number): string {
  return `#${String(Math.max(1, Math.trunc(n))).padStart(2, '0')}`;
}

/**
 * QA 2026-11-06 — the tokens that are still an order to hand over: the ones with something left on them.
 *
 * A fully returned order keeps its token NUMBER (the day's numbering counts it, so the next token and every later
 * one stay where the customers' slips say they are), but it has no dishes and no money left, so there is nothing to
 * deliver. It sat in the Queue as "Deliver first — Hand over" at ₹0 until somebody tapped it, and the tab badge
 * counted it. Home already left such an order out; this makes the POS agree.
 */
export function tokensStillOnTheBoard<T extends { items: readonly unknown[] }>(tokens: readonly T[]): T[] {
  return tokens.filter((tk) => tk.items.length > 0);
}

/**
 * QA 2026-11-06 — the token number of each of today's orders, the way the POS numbers them.
 *
 * A token is the order's place in the day: the first order rung up is #01, the next #02. It is what the customer's
 * receipt says and what the POS Queue shows, so it has to be the SAME number wherever the order is drawn. Home
 * drew its own: it counted only the orders it was about to show, so a fully returned order (which Home hides)
 * moved every later token down by one, and the number changed again each time an order left the list — Token 6 on
 * the receipt, #05 on Home.
 *
 * So the number is worked out over every order of the day that still counts as one — everything but a cancelled
 * order, a returned one included — in the order the POS sorts them; WHICH of them to show is decided afterwards.
 */
/**
 * Owner, 9 Nov 2026 — the token each order of the day carries.
 *
 * The number the API stored when the order was rung up (0174) is the order's number, full stop: a cancel or a return
 * of another order can never move it. Only an order the API gave no number — a visit that never had a token, or
 * every order from an API older than 0174 — is numbered here, in the order of the day, after the stored ones, so it
 * cannot take a number another order already has. With no stored numbers at all this is the old place-in-the-day.
 */
export function numberTheDay<T>(sortedOfTheDay: readonly T[], storedOf: (o: T) => number | null | undefined, keyOf: (o: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  let next = 0;
  for (const o of sortedOfTheDay) {
    const n = storedOf(o);
    if (typeof n === 'number' && n >= 1) {
      out.set(keyOf(o), n);
      next = Math.max(next, n);
    }
  }
  for (const o of sortedOfTheDay) {
    if (!out.has(keyOf(o))) out.set(keyOf(o), ++next);
  }
  return out;
}

export function tokenNumbersOf(
  orders: ReadonlyArray<{ id: string; soldAt: string; status?: string; tokenNo?: number | null; offlineToken?: string | null }>,
  isToday: (ms: number) => boolean,
): Map<string, number> {
  const counted = orders
    .filter((o) => {
      if (o.status === 'cancelled' || o.status === 'no_show') return false;
      const ms = Date.parse(o.soldAt);
      return Number.isFinite(ms) && isToday(ms);
    })
    .sort((a, b) => {
      const ta = Date.parse(a.soldAt) || 0;
      const tb = Date.parse(b.soldAt) || 0;
      return ta !== tb ? ta - tb : a.id.localeCompare(b.id);
    });
  // Jira GRW-716 — an order taken offline is called by its till's token and is never given a plain number: numbering
  // it would hand out a #05 the server's next token also is.
  return numberTheDay(
    counted.filter((o) => !o.offlineToken),
    (o) => o.tokenNo,
    (o) => o.id,
  );
}

/** Storage key for today's token queue state at a branch; includes `todayISO` so it resets each new day. */
export function posQueueStorageKey(locationId: string | null | undefined, todayISO: string): string {
  return `growza.pos.queue.${locationId ?? 'all'}.${todayISO}`;
}

/**
 * Builds today's sequential daily tokens (`#01`, `#02`, …) for the chosen branch from today's appointments/sales.
 * Recent orders (within 30 minutes) default to `'preparing'` unless explicitly marked `'completed'` in `overrides`.
 */
export function buildDailyTokens(
  rows: readonly Appointment[],
  locationId: string | null | undefined,
  overrides: Readonly<Record<string, PosTokenOverride>> = {},
  nowMs: number = Date.now(),
): PosDailyToken[] {
  const filtered = rows.filter((r) => {
    if (r.status === 'cancelled' || r.status === 'no_show') return false;
    // Jira GRW-721 — a table's bill is on the table map, called by its table: never a token on the Queue too.
    if (isTableOrder(r)) return false;
    if (locationId && r.locationId && r.locationId !== locationId) return false;
    return (r.products?.length ?? 0) > 0 || Boolean(r.serviceName);
  });

  // Group multi-leg appointments by bookingGroupId or id so each order gets one token
  const byVisit = new Map<string, Appointment[]>();
  for (const r of filtered) {
    const key = r.bookingGroupId ?? r.id;
    const list = byVisit.get(key);
    if (list) list.push(r);
    else byVisit.set(key, [r]);
  }

  const visits = [...byVisit.entries()].sort((a, b) => {
    const ta = Date.parse(a[1][0]!.startAt) || 0;
    const tb = Date.parse(b[1][0]!.startAt) || 0;
    return ta !== tb ? ta - tb : a[0].localeCompare(b[0]);
  });

  // The leg that carries a token (a walk-in's is on its first leg; an order has one row) — see `numberTheDay`.
  // Jira GRW-716 — an order taken offline ("A12") is never given a plain number, which the server's next token would also be.
  const offlineOf = (legs: (typeof visits)[number][1]) => legs.find((l) => l.offlineToken)?.offlineToken ?? null;
  const numbers = numberTheDay(
    visits.filter(([, legs]) => !offlineOf(legs)),
    ([, legs]) => legs.find((l) => typeof l.tokenNo === 'number')?.tokenNo,
    ([key]) => key,
  );

  return visits.map(([key, legs]) => {
    const first = legs[0]!;
    const offlineToken = offlineOf(legs);
    const tokenNo = offlineToken ? 0 : numbers.get(key)!;
    const items: PosTokenItem[] = [];
    for (const leg of legs) {
      if (leg.serviceName) {
        const paid = Number(leg.paidAmountMinor ?? leg.priceMinor ?? 0);
        items.push({ name: leg.serviceName, qty: 1, paidMinor: paid });
      }
    }
    // Owner, 9 Nov 2026 — "Add items" writes its own lines onto the order, so the same dish added twice is one row here.
    const sameProduct = new Map<string, PosTokenItem>();
    const sold = first.products ?? [];
    // Only an order that says how it was drawn, with nothing back on it: a receipt is made here for one still to be paid.
    const drawn = sold.some((p) => p.drawnMinor) && sold.every((p) => !p.returnedQty)
      ? orderLineAmounts(sold.map((p) => ({ qty: p.qty, priceMinor: p.priceMinor, paidMinor: p.paidMinor, drawnMinor: p.drawnMinor ?? undefined, swappedFromId: null, kind: p.kind })))
      : null;
    for (const [at, p] of sold.entries()) {
      const rungUp = drawn && drawn[at] !== null ? [{ qty: p.qty, amountMinor: drawn[at]!, said: saysDrawn(p) }] : undefined;
      const netQty = p.qty - (p.returnedQty ?? 0);
      const netPaidMinor = Math.max(0, Number(p.paidMinor ?? 0) - Number(p.returnedMinor ?? 0));
      if (netQty <= 0) continue;
      const key = `${p.productId ?? ''}|${p.variantId ?? ''}|${p.name}`;
      const seen = sameProduct.get(key);
      const line = p.id && (p.kind ?? 'item') === 'item' ? [{ id: p.id, qty: netQty }] : [];
      if (seen) {
        seen.qty += netQty;
        seen.paidMinor += netPaidMinor;
        seen.lines = [...(seen.lines ?? []), ...line];
        if (rungUp) seen.rungUp = [...(seen.rungUp ?? []), ...rungUp];
      } else {
        const row: PosTokenItem = {
          name: p.name,
          qty: netQty,
          paidMinor: netPaidMinor,
          productId: p.productId ?? null,
          variantId: p.variantId ?? null,
          priceMinor: Number(p.priceMinor ?? 0),
          ...(rungUp ? { rungUp } : {}),
          ...(p.kind === 'tax' ? { tax: true as const } : {}),
          lines: line,
          hasAddons: p.hasAddons === true,
        };
        sameProduct.set(key, row);
        items.push(row);
      }
    }
    const totalMinor = items.reduce((sum, item) => sum + item.paidMinor, 0);
    const itemsSummary = items.map((i) => (i.qty > 1 ? `${i.qty}× ${i.name}` : i.name)).join(', ');
    const startMs = Date.parse(first.startAt) || nowMs;
    const rawOverride = overrides[key];
    // "Back to queue" starts the order's wait again: from the server's time of it, or this device's old mark.
    const recalledMs = first.handoverKept
      ? first.handedOverAt || !first.handoverActionAt ? NaN : Date.parse(first.handoverActionAt)
      : typeof rawOverride === 'string' && rawOverride.startsWith('preparing:')
        ? Number(rawOverride.slice(10))
        : NaN;
    const effectiveStartMs = Number.isFinite(recalledMs) && recalledMs > 0 ? recalledMs : startMs;
    const elapsedMin = Math.max(0, Math.round((nowMs - effectiveStartMs) / 60_000));
    const isProductSale = !first.serviceName && !first.serviceId && first.channel !== undefined;
    const channel = first.channel ?? 'counter';
    const paymentMode = first.paymentMode ?? null;
    const paymentPending = isProductSale && channel === 'counter' && (first.paymentPending ?? paymentMode === null);
    /*
     * Owner, 4 Nov 2026 — the SHOP's answer first, then this device's.
     *
     * Handing an order over was a flag in this browser's `localStorage` and nowhere else, so two people on one
     * account saw two different queues all day: the one who tapped it cleared the token, the other kept it for
     * ever. `handedOverAt` comes from the server, so a handover is now the same answer on every phone.
     *
     * Only when it is SET. A null is not "still waiting" — it is "nobody recorded it", which is every order rung
     * up before the column existed. Reading null as waiting put a whole day's finished orders back in the queue
     * (23 of them, on the first run of this). So null falls through to what this screen did before: the local
     * flag, else the thirty-minute default. The direction that matters — somebody handed it over — is shared;
     * the other direction is this device's own until the server knows better.
     */
    const handedOverAt = first.handedOverAt ?? null;
    const state = queueStateOf({ handedOverAt, paymentPending, override: rawOverride, elapsedMin, handoverKept: first.handoverKept });

    return {
      id: key,
      tokenNo,
      tokenLabel: offlineToken ?? formatTokenNo(tokenNo),
      offlineToken,
      startAt: first.startAt,
      customerId: first.customerId ?? null,
      customerName: first.customerName?.trim() || '',
      customerPhone: first.customerPhone ?? null,
      ...(first.customerNumber ? { customerNumber: first.customerNumber } : {}),
      ...(first.guestOnFile ? { guestOnFile: true } : {}),
      ...(first.guestMayChange ? { guestMayChange: true } : {}),
      channel,
      paymentMode,
      paymentPending,
      totalMinor,
      items,
      itemsSummary,
      state,
      handedOverAt,
      elapsedMin,
      kitchenReady: Boolean(first.kitchenReadyAt),
      ...(first.heldByLetter ? { heldByLetter: first.heldByLetter } : {}),
    };
  });
}

/**
 * A session with no role reads as the owner, as everywhere else: a degraded `/me` is not a reason to hide the till.
 *
 * A member who HOLDS a role (Jira GRW-73) is judged by the role grid. Owner, 2026-11-13 (QA bug 6) — a manager takes returns: the route is the
 * grid's Reports `manage` (`route-pages.ts`, shared 1.0.37), so a role that can change Reports may, and any other may not. Pass the grid itself;
 * `true` without one (an older caller) still closes it.
 */
export function mayTakeReturns(role: MemberRole | null | undefined, reportTabs?: readonly string[], holdsRole: boolean | PageGrid | null = false): boolean {
  if (holdsRole && typeof holdsRole === 'object') return holdsRole.reports === 'manage';
  if (holdsRole) return false;
  if (role == null || role === 'owner' || role === 'manager') return true;
  if (role === 'receptionist') return Boolean(reportTabs?.includes('sales'));
  return false;
}

/** `?mode=return` opens Return, but only for someone who may use it; `?mode=queue` opens Queue; anything else is Sell. */
export function posModeOf(raw: string | undefined, canReturn: boolean): PosMode {
  if (raw === 'return' && canReturn) return 'return';
  if (raw === 'queue') return 'queue';
  return 'sell';
}

/**
 * The first day of sales Return looks back over: at least the 60 days the Sales register loads, and the whole return
 * window when the business has set it longer. Days are `YYYY-MM-DD` in the business's own zone.
 */
export function returnLookbackFrom(todayISO: string, returnWindowDays: number): string {
  const days = Math.max(59, Math.trunc(returnWindowDays) || 0);
  const ms = Date.parse(`${todayISO}T00:00:00Z`) - days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Jira GRW-721 · GRW-745 BR-02 — an order eaten at a table. It lives on the table map, named by its table, and is never a
 * pickup token: the POS Pickup tab and Home's queue both ask this one question.
 */
export function isTableOrder(r: { tableName?: string | null }): boolean {
  return Boolean(r.tableName);
}

/** Jira GRW-745 — how an order was eaten, for a list's filter: a delivery app's order is a delivery even with no type on it. */
export function orderKindOf(r: { tableName?: string | null; orderType?: string | null; channel?: string | null }): 'dine_in' | 'takeaway' | 'delivery' {
  if (isTableOrder(r) || r.orderType === 'dine_in') return 'dine_in';
  if (r.orderType === 'delivery' || (r.channel && r.channel !== 'counter' && r.channel !== 'pos')) return 'delivery';
  return 'takeaway';
}

/** Jira GRW-809 (Q13) — an age in words a person reads: minutes under an hour, hours under a day, then days. */
export function ageOf(min: number): { unit: 'min' | 'hour' | 'day'; n: number } {
  if (min < 60) return { unit: 'min', n: min };
  return min < 1440 ? { unit: 'hour', n: Math.floor(min / 60) } : { unit: 'day', n: Math.floor(min / 1440) };
}
