import type { SlipSent } from './print/offline-slips';
import type { DiningArea, DiningTable } from './api-types';
import { taxOnTopMinor } from './money/gst';

/**
 * Jira GRW-807 — one till runs the restaurant's tables with no internet (owner decision D6). The rules, with no browser in them.
 *
 * - FR-3: every device keeps the room's copy — the map (`areas`) and every open bill with its dishes (`bills`) — renewed every 5 s online.
 * - FR-4 / BR-5: after 20 s with no internet, the counter, a manager or the owner is asked "Run the tables from this till?". Never a waiter.
 *   The till that says yes is the ROOM KEEPER; every other device only looks (FR-5).
 * - FR-6: each change of a table is kept as an ACTION, with its own id, the bill's id (made here for a new bill, FR-2), the time it was
 *   taken, and the action before it on the same table (FR-7). What the till shows is the copy with its own actions on top.
 * - FR-7: at sync, each table's actions go in order; tables go side by side. One refused stops its table only: the rest of that table goes
 *   to Needs checking (AC-6). One with no answer waits for the next try, under the same ids.
 * - FR-10: when every table is sent, the room is given back.
 */

export const TAKE_OVER_AFTER_MS = 20_000;
export const COPY_EVERY_MS = 5_000;

export type PaymentModeWord = 'cash' | 'card' | 'upi' | 'other';
export interface RoundLine {
  lineId: string;
  productId: string;
  variantId?: string;
  qty: number;
  paidMinor: number;
  addons?: string[];
  /** The name the till showed: for the map and the print, and kept by the server only for a dish since removed from the menu (D1). */
  name?: string;
  /** Review #4 — the dish's own GST rate, as the menu gave it (the dine-in rate of Settings › GST comes first, `RoomCopy.gst`). */
  gstRateBp?: number | null;
}
export type RoomAction =
  | { kind: 'seat'; guests: number | null }
  /** Jira GRW-808 — `slips`: what became of the round's kitchen slips (printed, or the kitchen did not get it). Not signed: no money. */
  | { kind: 'round'; guests?: number; lines: RoundLine[]; slips?: SlipSent[] }
  | { kind: 'take_off'; lineId: string; qty?: number; reason: string; cooked: boolean }
  | { kind: 'service_charge'; on: boolean; bp?: number }
  | {
      kind: 'pay';
      expectedTotalMinor: number;
      lines: Array<{ id: string; qty: number }>;
      paymentMode?: PaymentModeWord;
      payments?: Array<{ mode: PaymentModeWord; amountMinor: number }>;
      guestName?: string;
      tokenNo?: number;
    }
  | { kind: 'free'; reason: string; cooked?: boolean };

/** What goes to `POST /api/v1/tables/offline-actions`. */
export interface ActionBody {
  actionId: string;
  tableId: string;
  tableBillId: string;
  takenAt: string;
  after: string | null;
  copyAt: string | null;
  deviceKey: string;
  takenBy: string | null;
  /** Review S6 — `takenBy`'s signature of this change with their key on this till (GRW-803): another login may send it later. */
  takenBySignature?: string;
  action: RoomAction;
}

export interface CopyLine {
  id: string;
  productId: string | null;
  variantId: string | null;
  name: string;
  kind: string;
  qty: number;
  priceMinor: number;
  paidMinor: number;
  cancelled: boolean;
  sent: boolean;
  takenFromId: string | null;
  /** Review #4 — the line's GST rate, as the server rang it up (or this till, for a dish it added). */
  gstRateBp?: number | null;
}
export interface CopyBill {
  id: string;
  tableId: string | null;
  tableName: string | null;
  guests: number | null;
  soldAt: string;
  serviceChargeBp: number | null;
  totalMinor: number;
  /** Review #4 — the bill adds GST on top. Absent (a copy from before): its GST line is taken as the server wrote it. */
  gstOnTop?: boolean;
  lines: CopyLine[];
  /** Made on this till and not sent yet. */
  local?: true;
  /** Paid on this till: it leaves the map, and stays for the print until sent. */
  paid?: true;
  /** Changed on this till after its bill was printed: the next print says UPDATED. */
  changedAfterPrint?: true;
}
/** The server's copy (`GET /api/v1/tables/open-bills`), and the map as `GET /api/v1/tables` drew it. */
export interface RoomCopy {
  at: string;
  branch: string;
  areas: DiningArea[];
  bills: CopyBill[];
  roomKeepers: string[];
  /** Review #4 — the business's GST for a bill this till opens, and the dine-in rate Settings › GST sets (null: the dish's own). */
  gst?: { onTop: boolean; dineInRateBp: number | null };
}

export type QueuedState = 'waiting' | 'sent' | 'stopped';
export interface Queued {
  body: ActionBody;
  state: QueuedState;
  /** R1 — the name of who took it, for "changes wait on this till: Meena 2". */
  takenByName?: string | null;
  /** Why the server refused it (or its table stopped before it). */
  why?: string;
  /** Review 2027-01-01 (#1) — how many times the server answered it with an error of its own (5xx). */
  failures?: number;
  /**
   * Jira GRW-808 (review #4) — a round whose kitchen slips are printing: not sent before this time (ms), unless every slip's outcome is noted
   * first. It and the table's later changes wait, in order.
   */
  slipsHeldUntil?: number;
}

/** Review 2027-01-01 (#1) — a server error this many times on one action is not "no internet": its table goes to Needs checking. */
export const SERVER_ERRORS_BEFORE_NEEDS_CHECKING = 3;

/** BR-5 — the room keeper is the owner, a manager or the counter. A waiter's phone only looks. */
export const mayRunRoom = (me: { waiter: boolean; maySell: boolean }): boolean => me.maySell && !me.waiter;

/** FR-4 — ask to take over the room once there has been no internet for 20 s, and nobody here runs it yet. */
export function offerTakeover(s: { offlineSince: number | null; now: number; mayRun: boolean; keeping: boolean; declined: boolean }): boolean {
  return s.mayRun && !s.keeping && !s.declined && s.offlineSince !== null && s.now - s.offlineSince >= TAKE_OVER_AFTER_MS;
}

const last = <T>(xs: readonly T[]): T | undefined => xs[xs.length - 1];

/** The open bill of a table as the till sees it now: the copy's, or one this till opened. */
export function billAt(copy: RoomCopy, tableId: string): CopyBill | undefined {
  return copy.bills.find((b) => b.tableId === tableId && !b.paid);
}

/**
 * A new action on a table (FR-6). Its bill: the table's open bill, or a new id made here (FR-2). Its `after`: the table's previous action
 * in the queue that is still to be sent or was sent — never one that was stopped (its table starts again from Needs checking).
 */
export function makeAction(
  queue: readonly Queued[],
  copy: RoomCopy,
  a: { tableId: string; action: RoomAction; takenAt: Date; deviceKey: string; takenBy: string | null; newId: () => string },
): ActionBody {
  const mine = queue.filter((q) => q.body.tableId === a.tableId && q.state !== 'stopped');
  const bill = billAt(copy, a.tableId);
  return {
    actionId: a.newId(),
    tableId: a.tableId,
    tableBillId: bill?.id ?? a.newId(),
    takenAt: a.takenAt.toISOString(),
    after: last(mine)?.body.actionId ?? null,
    copyAt: copy.at,
    deviceKey: a.deviceKey,
    takenBy: a.takenBy,
    action: a.action,
  };
}

/**
 * What the bill comes to: its dishes, then the service charge on the food at the bill's own rate (the till's, BR-1). Review #4 — then, on a
 * bill that adds GST on top, the GST as the server works it (`refreshTaxLineTx`): each line's GST at its rate, rounded per line, the
 * service charge at the highest rate of the dishes; so the till shows and takes the total the server will have.
 */
export function billTotal(bill: Pick<CopyBill, 'lines' | 'serviceChargeBp' | 'gstOnTop'>): number {
  const live = bill.lines.filter((l) => !(l.kind === 'item' && l.cancelled));
  const items = live.filter((l) => l.kind === 'item');
  const food = items.reduce((n, l) => n + l.paidMinor, 0);
  const keptTax = bill.gstOnTop === undefined;
  const other = live.filter((l) => l.kind !== 'item' && l.kind !== 'service_charge' && (keptTax || l.kind !== 'tax'));
  const charge = bill.serviceChargeBp ? Math.round((food * bill.serviceChargeBp) / 10_000) : 0;
  const before = food + other.reduce((n, l) => n + l.paidMinor, 0) + charge;
  if (keptTax || !bill.gstOnTop) return before;
  const rates = items.map((l) => l.gstRateBp ?? null).filter((r): r is number => typeof r === 'number');
  const chargeRate = rates.length > 0 ? Math.max(...rates) : null;
  const tax = taxOnTopMinor([
    ...items.map((l) => ({ netMinor: l.paidMinor, rateBp: l.gstRateBp ?? null })),
    ...other.map((l) => ({ netMinor: l.paidMinor, rateBp: l.gstRateBp ?? null })),
    ...(charge > 0 ? [{ netMinor: charge, rateBp: chargeRate }] : []),
  ]);
  return before + tax;
}

/** The copy with one action of this till on top: what the till shows, and what a reload shows (AC-7). */
export function applyToCopy(copy: RoomCopy, body: ActionBody): RoomCopy {
  const a = body.action;
  const bills = copy.bills.map((b) => ({ ...b, lines: [...b.lines] }));
  let bill = bills.find((b) => b.id === body.tableBillId);
  const tableName = copy.areas.flatMap((ar) => ar.tables).find((t) => t.id === body.tableId)?.name ?? null;
  const areas = copy.areas.map((ar) => ({ ...ar, tables: ar.tables.map((t) => ({ ...t })) }));
  const table = areas.flatMap((ar) => ar.tables).find((t) => t.id === body.tableId);
  const touched = (b: CopyBill) => {
    b.totalMinor = billTotal(b);
  };
  switch (a.kind) {
    case 'seat':
      if (table && !billAt(copy, body.tableId)) table.seated = { at: body.takenAt, guests: a.guests };
      break;
    case 'round': {
      if (!bill) {
        bill = {
          id: body.tableBillId, tableId: body.tableId, tableName, guests: a.guests ?? table?.seated?.guests ?? null, soldAt: body.takenAt, serviceChargeBp: null, totalMinor: 0, lines: [], local: true,
          // Review #4 — a bill opened here takes the business's GST mode, as the server opens it.
          ...(copy.gst ? { gstOnTop: copy.gst.onTop } : {}),
        };
        bills.push(bill);
        if (table) table.seated = null;
      }
      for (const l of a.lines) {
        // Review #4 — at the rate the server will give it: the dine-in rate of Settings › GST, else the dish's own.
        const gstRateBp = copy.gst?.dineInRateBp ?? l.gstRateBp ?? null;
        bill.lines.push({ id: l.lineId, productId: l.productId, variantId: l.variantId ?? null, name: l.name ?? '', kind: 'item', qty: l.qty, priceMinor: Math.round(l.paidMinor / l.qty), paidMinor: l.paidMinor, cancelled: false, sent: false, takenFromId: null, gstRateBp });
      }
      if (bill.paid) bill.changedAfterPrint = true;
      touched(bill);
      break;
    }
    case 'take_off': {
      if (!bill) break;
      const line = bill.lines.find((l) => l.id === a.lineId);
      if (!line) break;
      if (a.qty !== undefined && a.qty < line.qty) {
        const unit = Math.round(line.paidMinor / line.qty);
        line.qty -= a.qty;
        line.paidMinor = unit * line.qty;
      } else line.cancelled = true;
      bill.changedAfterPrint = true;
      touched(bill);
      break;
    }
    case 'service_charge':
      if (!bill) break;
      bill.serviceChargeBp = a.on ? (a.bp ?? null) : null;
      touched(bill);
      break;
    case 'pay':
      if (bill) bill.paid = true;
      break;
    case 'free':
      if (bill) bill.paid = true;
      else if (table) table.seated = null;
      break;
  }
  return { ...copy, areas, bills };
}

/** The copy with every action of this till that is not sent yet: the room as this till knows it. */
export function roomNow(copy: RoomCopy, queue: readonly Queued[]): RoomCopy {
  return queue.filter((q) => q.state === 'waiting').reduce((c, q) => applyToCopy(c, q.body), copy);
}

/** The map the till draws with no internet: the copy's tables, each with its open bill as this till knows it. */
export function mapOf(room: RoomCopy): DiningArea[] {
  return room.areas.map((ar) => ({
    ...ar,
    tables: ar.tables.map((t): DiningTable => {
      const bill = billAt(room, t.id);
      if (!bill) return { ...t, openBill: null };
      return {
        ...t,
        seated: null,
        openBill: {
          saleId: bill.id,
          tokenNo: t.openBill?.saleId === bill.id ? t.openBill.tokenNo : null,
          seatedAt: bill.soldAt,
          totalMinor: billTotal(bill),
          guests: bill.guests,
          billPrinted: t.openBill?.saleId === bill.id ? t.openBill.billPrinted : false,
          foodCooking: t.openBill?.saleId === bill.id ? t.openBill.foodCooking : true,
        },
      };
    }),
  }));
}

/** The tables with something still to send: the small mark on their tile. */
export function tablesToSend(queue: readonly Queued[]): Set<string> {
  return new Set(queue.filter((q) => q.state === 'waiting').map((q) => q.body.tableId));
}

/** `answered`: the server answered, with an error of its own (5xx); without it, nothing came back (no internet). */
export type SendAnswer = { ok: true } | { ok: false; refused: true; error: string; detail: string } | { ok: false; refused: false; answered?: boolean };
export interface SyncResult {
  sent: string[];
  stopped: Array<{ tableId: string; why: string; rest: ActionBody[] }>;
  /** Tables whose next action had no answer: they wait for the next try, under the same ids. */
  waiting: string[];
  /** Actions the server answered with an error of its own, with how many times now. */
  failed: Record<string, number>;
}

/**
 * FR-7 — sends what waits: each table's actions in the order taken, the tables side by side. A refusal stops that table: its rest goes to
 * `giveOver` (Needs checking, AC-6), the other tables go on. No answer: that table waits for the next try.
 */
export async function syncRoom(
  queue: readonly Queued[],
  io: { send: (body: ActionBody) => Promise<SendAnswer>; giveOver: (tableId: string, why: string, rest: ActionBody[]) => Promise<boolean> },
): Promise<SyncResult> {
  const byTable = new Map<string, ActionBody[]>();
  const failures = new Map<string, number>();
  for (const q of queue) {
    if (q.state !== 'waiting') continue;
    byTable.set(q.body.tableId, [...(byTable.get(q.body.tableId) ?? []), q.body]);
    failures.set(q.body.actionId, q.failures ?? 0);
  }
  const out: SyncResult = { sent: [], stopped: [], waiting: [], failed: {} };
  await Promise.all(
    [...byTable.entries()].map(async ([tableId, bodies]) => {
      const ordered = [...bodies].sort((x, y) => Date.parse(x.takenAt) - Date.parse(y.takenAt));
      for (let i = 0; i < ordered.length; i += 1) {
        const answer = await io.send(ordered[i]!);
        if (answer.ok) {
          out.sent.push(ordered[i]!.actionId);
          continue;
        }
        const id = ordered[i]!.actionId;
        const times = !answer.refused && answer.answered ? (failures.get(id) ?? 0) + 1 : 0;
        if (!answer.refused && times < SERVER_ERRORS_BEFORE_NEEDS_CHECKING) {
          if (times > 0) out.failed[id] = times;
          out.waiting.push(tableId);
          return;
        }
        const rest = ordered.slice(i);
        const why = answer.refused ? `${answer.error}: ${answer.detail}` : `server_error: The server could not save this change (${times} tries).`;
        if (await io.giveOver(tableId, why, rest)) out.stopped.push({ tableId, why, rest });
        else out.waiting.push(tableId);
        return;
      }
    }),
  );
  return out;
}

/** The queue after a sync: sent ones go, a stopped table's are kept as stopped (their reason shown), the rest wait. */
export function afterSync(queue: readonly Queued[], r: SyncResult): Queued[] {
  const sent = new Set(r.sent);
  const stopped = new Map(r.stopped.flatMap((s) => s.rest.map((b) => [b.actionId, s.why] as const)));
  return queue.flatMap((q): Queued[] => {
    if (sent.has(q.body.actionId)) return [];
    const why = stopped.get(q.body.actionId);
    if (why) return [{ ...q, state: 'stopped', why }];
    const failures = r.failed[q.body.actionId];
    return failures ? [{ ...q, failures }] : [q];
  });
}

/**
 * Review 2027-01-01 (#8) — this tab's row written over what another tab of this browser wrote since: per action, never row over row. Every
 * action either tab kept stays; of the same action, the one further on (stopped or failed more often) wins; an action this tab knew and
 * let go (sent) is not brought back. The newer copy of the room wins.
 */
export function mergeRoom<R extends { queue: Queued[]; copy: RoomCopy | null }>(mine: R, stored: Pick<R, 'queue' | 'copy'> | null, known: ReadonlySet<string>): R {
  if (!stored) return mine;
  const theirs = new Map(stored.queue.map((q) => [q.body.actionId, q]));
  const rank = (q: Queued) => (q.state === 'waiting' ? 0 : 1);
  const queue = mine.queue.map((q) => {
    const t = theirs.get(q.body.actionId);
    if (!t) return q;
    const further = rank(t) > rank(q) ? t : q;
    const failures = Math.max(q.failures ?? 0, t.failures ?? 0);
    return failures > 0 ? { ...further, failures } : further;
  });
  const mineIds = new Set(mine.queue.map((q) => q.body.actionId));
  for (const t of stored.queue) if (!mineIds.has(t.body.actionId) && !known.has(t.body.actionId)) queue.push(t);
  const copy = !mine.copy ? stored.copy : !stored.copy ? mine.copy : Date.parse(stored.copy.at) > Date.parse(mine.copy.at) ? stored.copy : mine.copy;
  return { ...mine, queue, copy };
}

/**
 * Re-review 2027-01-01 (R1, R3) — the room on this device is the business's at a branch: `business|branch`. The next person signed in on
 * the keeper till carries on with its copy and sends every change kept there; each change says who took it, signed with their key (S6),
 * and the server counts it for them. Nobody signed in keeps none.
 */
export const roomKey = (tenantId: string | null | undefined, branch: string): string | null => (tenantId ? `${tenantId}|${branch}` : null);
/** A row of the S10 design (`business|person|branch`) of this business and branch: folded into the room's row. */
export const isPersonRowOf = (key: string, tenantId: string, branch: string): boolean => {
  const parts = key.split('|');
  return parts.length === 3 && parts[0] === tenantId && parts[2] === branch;
};
/**
 * At sign-out, a row of this business stays while a change in it waits to be sent (a kept payment is never lost), or while this till runs
 * the room (R3: the next person on the till carries on with its copy). Else it goes; the copy has no guest's name or phone (DPDP).
 */
export const staysAfterSignOut = (row: { key: string; queue: readonly Queued[]; keeping?: boolean }, tenantId: string): boolean =>
  !row.key.startsWith(`${tenantId}|`) || row.keeping === true || row.queue.some((q) => q.state === 'waiting');
/** R1 — what waits on this till, by whose it is: "3 changes wait: Meena 2, Anita 1". */
export function waitingBy(queue: readonly Queued[]): Array<{ userId: string | null; name: string | null; n: number }> {
  const by = new Map<string, { userId: string | null; name: string | null; n: number }>();
  for (const q of queue) {
    if (q.state !== 'waiting') continue;
    const k = q.body.takenBy ?? '';
    const had = by.get(k) ?? { userId: q.body.takenBy, name: null, n: 0 };
    had.n += 1;
    had.name ??= q.takenByName ?? null;
    by.set(k, had);
  }
  return [...by.values()];
}

/** FR-10 — the room is given back when nothing of this till waits. */
export const mayGiveBack = (queue: readonly Queued[]): boolean => queue.every((q) => q.state !== 'waiting');

/**
 * The bill printed with no internet: the till's token (no GST number yet — "GST bill number follows"), and UPDATED when it changed after
 * a print. Words come from the caller (en/hi).
 */
export function offlinePrintHead(bill: CopyBill, words: { token: (n: string) => string; gstFollows: string; updated: string }, token: string | null): string[] {
  return [token ? words.token(token) : null, words.gstFollows, bill.changedAfterPrint ? words.updated : null].filter((x): x is string => Boolean(x));
}

/** Look-only devices hold no guest's phone or name: whatever the copy carries, only these fields are kept. */
export function keepable(copy: RoomCopy): RoomCopy {
  return {
    at: copy.at,
    branch: copy.branch,
    roomKeepers: [...copy.roomKeepers],
    ...(copy.gst ? { gst: { onTop: copy.gst.onTop, dineInRateBp: copy.gst.dineInRateBp } } : {}),
    areas: copy.areas.map((ar) => ({ id: ar.id, name: ar.name, pricing: ar.pricing, tables: ar.tables.map((t) => ({ id: t.id, name: t.name, seats: t.seats, openBill: t.openBill, seated: t.seated ?? null })) })),
    bills: copy.bills.map((b) => ({
      id: b.id, tableId: b.tableId, tableName: b.tableName, guests: b.guests, soldAt: b.soldAt, serviceChargeBp: b.serviceChargeBp, totalMinor: b.totalMinor,
      ...(typeof b.gstOnTop === 'boolean' ? { gstOnTop: b.gstOnTop } : {}),
      lines: b.lines.map((l) => ({
        id: l.id, productId: l.productId, variantId: l.variantId, name: l.name, kind: l.kind, qty: l.qty, priceMinor: l.priceMinor, paidMinor: l.paidMinor, cancelled: l.cancelled, sent: l.sent, takenFromId: l.takenFromId,
        ...(l.gstRateBp !== undefined ? { gstRateBp: l.gstRateBp } : {}),
      })),
      ...(b.local ? { local: true as const } : {}),
      ...(b.paid ? { paid: true as const } : {}),
      ...(b.changedAfterPrint ? { changedAfterPrint: true as const } : {}),
    })),
  };
}

/**
 * Re-review R3, R4 — rows of one business and branch, folded into its room row: the room's own, the S10 rows of each person, and a
 * version 1 row. Every change in any of them is kept (in the order taken), none twice; the newest copy; the room still run if one ran it.
 */
export function foldRows<R extends { queue: Queued[]; copy: RoomCopy | null; keeping: boolean; declined: boolean; offlineSince: number | null }>(
  parts: readonly R[],
): Pick<R, 'queue' | 'copy' | 'keeping' | 'declined' | 'offlineSince'> {
  const seen = new Set<string>();
  const queue: Queued[] = [];
  for (const p of parts) for (const q of p.queue) if (!seen.has(q.body.actionId)) (seen.add(q.body.actionId), queue.push(q));
  queue.sort((a, b) => Date.parse(a.body.takenAt) - Date.parse(b.body.takenAt));
  const copies = parts.flatMap((p) => (p.copy ? [p.copy] : []));
  const copy = copies.reduce<RoomCopy | null>((best, c) => (!best || Date.parse(c.at) > Date.parse(best.at) ? c : best), null);
  const since = parts.flatMap((p) => (p.offlineSince === null ? [] : [p.offlineSince]));
  return { queue, copy, keeping: parts.some((p) => p.keeping), declined: parts.some((p) => p.declined), offlineSince: since.length > 0 ? Math.min(...since) : null };
}

/**
 * Security re-probe N1 — what the till signs for one table change, as the server's `tableChangeText` (offline-seller.ts) checks it: the
 * change itself, every field the server acts on, under its own label. A signature of one change never proves another.
 */
export function tableActionContent(a: RoomAction): Record<string, unknown> {
  const lc = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : null);
  const n = (v: unknown) => (typeof v === 'number' ? v : null);
  const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const yes = (v: unknown) => (typeof v === 'boolean' ? v : null);
  switch (a.kind) {
    case 'seat':
      return { kind: 'seat', guests: n(a.guests) };
    case 'round':
      return {
        kind: 'round', guests: n(a.guests),
        lines: a.lines.map((l) => ({ lineId: lc(l.lineId), productId: lc(l.productId), variantId: lc(l.variantId), qty: n(l.qty), paidMinor: n(l.paidMinor), addons: (l.addons ?? []).map(lc) })),
      };
    case 'take_off':
      return { kind: 'take_off', lineId: lc(a.lineId), qty: n(a.qty), reason: txt(a.reason), cooked: yes(a.cooked) };
    case 'service_charge':
      return { kind: 'service_charge', on: yes(a.on), bp: n(a.bp) };
    case 'pay':
      return {
        kind: 'pay', expectedTotalMinor: n(a.expectedTotalMinor), lines: a.lines.map((l) => ({ id: lc(l.id), qty: n(l.qty) })), paymentMode: txt(a.paymentMode),
        payments: (a.payments ?? []).map((p) => ({ mode: txt(p.mode), amountMinor: n(p.amountMinor) })), guestName: txt(a.guestName), tokenNo: n(a.tokenNo),
      };
    case 'free':
      return { kind: 'free', reason: txt(a.reason), cooked: yes(a.cooked) };
  }
}
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function tableChangeText(at: { tenantId: string; branch: string; body: Pick<ActionBody, 'deviceKey' | 'actionId' | 'takenAt' | 'tableId' | 'tableBillId' | 'action'>; takenBy: string }): Promise<string> {
  const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(tableActionContent(at.body.action)))));
  const b = at.body;
  return ['growza.table.v1', at.tenantId, at.branch, b.deviceKey, b.actionId, new Date(b.takenAt).toISOString(), at.takenBy, b.tableId, b.tableBillId].map((x) => x.toLowerCase()).concat(hash).join('\n');
}

/**
 * Security re-probe N3 — a table the server stopped, as Needs checking keeps it: its dishes (`products`, with their names), the money the
 * till took for it (`taken`), and an amount that is the money taken when there was a payment. The card says money was taken, so the guest
 * is not charged again.
 */
export function stoppedTableBill(tableId: string, rest: readonly ActionBody[]): { totalMinor: number; bill: Record<string, unknown> } {
  const dishes = rest.flatMap((b) => (b.action.kind === 'round' ? b.action.lines : []));
  const taken = rest.flatMap((b) =>
    b.action.kind !== 'pay' ? [] : b.action.payments?.length ? b.action.payments.map((p) => ({ mode: p.mode, amountMinor: p.amountMinor })) : [{ mode: b.action.paymentMode ?? 'cash', amountMinor: b.action.expectedTotalMinor }],
  ).filter((p) => p.amountMinor > 0);
  const food = dishes.reduce((n, l) => n + l.paidMinor, 0);
  return {
    // Blind QA re-test (Q1) — the larger of the dishes and the money taken: never ₹0 over dishes. The server keeps its own figure for a table.
    totalMinor: Math.max(food, taken.reduce((n, p) => n + p.amountMinor, 0)),
    bill: {
      table: tableId,
      tableBillId: rest[0]?.tableBillId ?? null,
      products: dishes.map((l) => ({ productId: l.productId, variantId: l.variantId ?? null, qty: l.qty, paidMinor: l.paidMinor })),
      offline: { bill: { lines: dishes.map((l) => ({ name: l.name ?? '' })) } },
      taken,
      actions: rest.map((b) => ({ actionId: b.actionId, kind: b.action.kind, takenAt: b.takenAt, takenBy: b.takenBy, action: b.action.kind === 'round' ? { ...b.action, lines: b.action.lines.map(({ name: _n, ...l }) => l) } : b.action })),
    },
  };
}
