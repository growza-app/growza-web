import { AnswerTooLateError } from './answer-limit';
import { api, ApiError, type HeldBill, type UnsavedCopy } from './api';
import { rememberGstOf } from './gst-on-top';
import { formatTokenNo } from '../pos/pos-helpers';
import { ofBusiness, type StoredBill } from './offline-bill-check';
import { announce, catchUp, damagedToGive, deviceKey, heldUntil, holdLease, holdUntil, letGoDamaged, letGoLease, list, markGiven, markRefused, markSent, markWaiting, removeRefused, stillWaiting } from './offline-bills';

/**
 * Jira GRW-797 — sends the bills this device keeps, from whatever page is open: one sender at a time on the device, one request at a
 * time, oldest first, each until the server has answered it. The bill's own id is its key, so one sent twice is one sale (BR-1).
 *
 * The browser may send too, with the app closed: `public/sw.js`, under the same lock.
 */

/** Whose bills may be sent: this sign-in's business; a desk's, at its own branch (BR-3). The server checks both again. */
export interface Sender {
  tenantId: string | null;
  userId: string | null;
  /** The open ones it sees: only for a bill that does not say its business. */
  branches: readonly string[];
  /** The one branch this member works at, open or closed; null: every branch. */
  heldTo: string | null;
}
/** Of this business, and not of a branch this member does not work at. */
// Jira GRW-803 — a bill whose customer is closed after a sign-out waits until it is opened again (`till-people.ts`).
export const maySend = (bill: { tenantId?: string | null; branch: string; sealed?: true }, who: Sender): boolean =>
  !bill.sealed && ofBusiness(bill, who) && (who.heldTo === null || bill.branch === who.heldTo);

/** FR-3 — a bill the server fails on waits this long, longer each time. */
export const RETRY_MS = [10_000, 30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
export const nextTryMs = (tries: number): number => RETRY_MS[Math.min(Math.max(tries, 1), RETRY_MS.length) - 1]!;
/** How often the queue is tried again while nobody answers. */
export const RESEND_MS = 10_000;
/** Signed out: only a sign-in helps, and that loads the page anew. */
const SIGNED_OUT_MS = 60_000;
/** 200 bills are 200 requests in a minute at most: a sign-in may make 300, and the counter goes on selling meanwhile (BR-4). */
export const SEND_GAP_MS = 300;
const LOCK = 'growza-till-send';
/** How often a bill the server has, and could not save, is asked about: somebody may have removed it from the list. */
export const ASK_REMOVED_MS = 5 * 60_000;
let askedRemoved = 0;
/** One the server has whole, and nobody could save. */
export const givenOver = (bill: StoredBill): boolean => bill.state === 'refused' && bill.code === 'cannot_be_saved';

/** Is this the very bill the server has under its key? The total and every line: another one was not removed, whatever its number. */
export function isHeld(bill: StoredBill, was: HeldBill | undefined): boolean {
  const lines = Array.isArray(bill.body.products) ? (bill.body.products as Array<{ productId?: string; variantId?: string | null; qty?: number; paidMinor?: number }>) : [];
  const says = (l: { productId?: string | null; variantId?: string | null; qty?: number; paidMinor?: number }) => `${l.productId}|${l.variantId ?? ''}|${l.qty}|${l.paidMinor}`;
  return Array.isArray(was?.lines) && was.totalMinor === bill.totalMinor && was.lines.map(says).join() === lines.map(says).join();
}
/** FR-8 — somebody removed it at the server. The very bill leaves this device, and that is said once; another one stays, and says why. */
async function letGoIfHeld(bill: StoredBill, was: HeldBill | undefined): Promise<void> {
  if (!isHeld(bill, was)) return markRefused(bill.id, bill.reason ?? '', 'bill_removed');
  await removeRefused(bill.id, { id: bill.id, tenantId: bill.tenantId, branch: bill.branch, was: bill.token, now: '', saleId: '', removed: was!.by ?? { name: null, owner: false } });
}

/** A bill as it is given to the server, whole. */
export function billWhole(bill: StoredBill, reason: string): UnsavedCopy {
  const { location, offline } = bill.body;
  return { location, token: bill.token, totalMinor: bill.totalMinor, takenAt: bill.takenAt, deviceKey: offline?.deviceKey ?? deviceKey(), ...(offline?.takenBy ? { takenBy: offline.takenBy } : {}), reason, bill: bill.body };
}

/** 200, and not our answer: a hotel's or a phone company's sign-in page. The bill is not saved. */
class NotOurAnswer extends Error {}

/** Another person, or another business, has signed in in this browser since the page was loaded. */
class SomebodyElse extends Error {}

/**
 * The API's codes that are about the BILL. A till that does not know a code tries again later: a paid bill that waits is seen and sent,
 * one marked as refused can be removed. Beside these the API says it in a sentence ("This product is not available").
 */
const OF_THE_BILL = new Set([
  'invalid_request', 'below_price', 'coupon_refused', 'guest_needed', 'owner_only', 'sell_expired_forbidden', 'amount_unusually_large',
  'idempotency_key_in_use', 'till_unknown', 'already_recorded', 'already_served', 'already_settled', 'bill_changed', 'not_waiting', 'wrong_branch',
  'customer_deleted', 'number_not_usable', 'table_unavailable', 'table_changed',
  'cannot_be_saved', 'bill_removed', 'invalid_identifier', 'value_out_of_range', 'still_referenced', 'invalid_date',
]);
const saysWhy = (e: ApiError): boolean =>
  OF_THE_BILL.has(e.code!) || (e.status !== 403 && e.code!.includes(' ') && (e.body as { statusCode?: unknown } | undefined)?.statusCode === undefined); // `statusCode`: the web server's own words, not the API's

/**
 * What a failed send means. `refused`: the server's answer about this bill. `later`: it fails on this bill, or not for this sign-in, its
 * role or its plan; the others go on. `stop`: no connection, not now, or something else answered for the server; the whole queue waits (FR-4).
 */
export function whatNow(e: unknown): 'refused' | 'later' | 'stop' {
  if (e instanceof AnswerTooLateError) return 'later';
  if (!(e instanceof ApiError)) return 'stop';
  if (e.status === 401 || e.status === 408 || e.status === 429) return 'stop';
  if (e.status === 502 || e.status === 503 || e.status === 504) return e.code && e.code !== 'session_not_renewed' ? 'later' : 'stop'; // no code: a proxy, the API is away
  if (e.status >= 500) return 'later';
  if (!e.code) return 'stop'; // every refusal of the API has one: this is a proxy or a web filter
  return saysWhy(e) ? 'refused' : 'later';
}

/** Further ahead than the longest wait: the clock was wrong when it was written. */
const isDue = (nextAt: number | undefined, now: number): boolean => nextAt === undefined || nextAt <= now || nextAt > now + nextTryMs(RETRY_MS.length);

/** What is to be sent now, in order: never tried, by the time it was taken; then those that failed, by their next try. `all`: "Send now". */
export function dueNow(bills: readonly StoredBill[], who: Sender, now: number, all = false): StoredBill[] {
  return bills
    .filter((b) => b.state === 'waiting' && !b.newer && maySend(b, who) && (all || isDue(b.nextAt, now)))
    .sort((a, b) => Number(Boolean(a.tries)) - Number(Boolean(b.tries)) || (a.nextAt ?? 0) - (b.nextAt ?? 0) || a.takenAt.localeCompare(b.takenAt));
}

/* ---------------------------------------------------------------- what the bar says */

export interface Sending {
  /** The round under way: how many it began with, and how many the server has. */
  round: { total: number; sent: number } | null;
  signedOut: boolean;
  /** The server asked to wait until then (429). */
  until: number | null;
  /** Nobody answered, and the queue stopped: when it is tried again. */
  retryAt: number | null;
  /** `Sender.heldTo` as the server last said it; absent: as the page has it. */
  heldTo?: string | null;
}
let state: Sending = { round: null, signedOut: false, until: null, retryAt: null };
type Answer = Awaited<ReturnType<typeof api.recordCounterSale>>;
let changed: () => void = () => undefined;
let answered: (id: string, answer: Answer) => void = () => undefined;
export const sendingNow = (): Sending => state;
/** For the bar, and for the paid screen that may still show the bill. */
export function onSending(state: typeof changed, answer: typeof answered): void {
  changed = state;
  answered = answer;
}
function say(next: Partial<Sending>): void {
  state = { ...state, ...next };
  changed();
}

/* ---------------------------------------------------------------- one sender */

const me = Math.random().toString(36).slice(2);

/** FR-2 — runs `work` when no other tab, and not the service worker, is sending. `mine` before each bill: still the only one? */
async function alone(work: (mine: () => Promise<boolean>) => Promise<void>): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks) {
    let began = false;
    try {
      await locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        began = true;
        if (lock) await work(async () => true);
      });
      return;
    } catch (e) {
      if (began) throw e;
      // A browser that has locks and does not give them here: the lease.
    }
  }
  if (!(await holdLease(me))) return;
  try {
    await work(() => holdLease(me));
  } finally {
    await letGoLease(me);
  }
}

let running = false;
/** The server said when: until then nothing is sent, whoever asks. Signed out: "Send now" may ask. */
let hold = { until: 0, asked: false };
/** Bills were sent, and the pages have not been told: they are, once, when nothing is left to send now (FR-10). */
let untold = false;

/** Sends what may be sent now. Never throws. `now`: "Send now" — also what waits for its next try. */
export async function sendKept(who: Sender, now = false): Promise<void> {
  const t = Date.now();
  // Not longer than an hour ahead: a clock that was set back.
  if (running || (hold.until > t && hold.until <= t + 3_600_000 && !(now && hold.asked))) return;
  running = true;
  try {
    await alone((mine) => round(who, now, mine));
  } catch {
    // The lock was taken from this tab: the next round goes on.
  } finally {
    running = false;
    if (state.round) say({ round: null });
  }
}

/**
 * Who sends NOW, by the cookie the bills go with: the page's own idea of who is signed in is as old as the page. Throws when it is
 * somebody else, or nobody says.
 */
async function whoNow(who: Sender): Promise<Sender> {
  const me = await api.meNow();
  if (me?.tenant === undefined) throw new NotOurAnswer('Not our answer');
  if (me.impersonation || (me.tenant?.id ?? null) !== who.tenantId || (me.member?.userId ?? null) !== who.userId) throw new SomebodyElse('Somebody else is signed in');
  rememberGstOf(me.branches);
  const heldTo = me.member?.locationId ?? null;
  if ((state.heldTo === undefined ? who.heldTo : state.heldTo) !== heldTo) say({ heldTo });
  return { ...who, heldTo };
}

/** The queue stops, for as long as the server asks; nothing is marked. */
async function halt(e: unknown): Promise<void> {
  const asked = e instanceof ApiError ? (e.retryAfterMs ?? 0) : 0;
  const signedOut = e instanceof SomebodyElse || (e instanceof ApiError && e.status === 401);
  if (signedOut || asked > 0) hold = { until: Date.now() + (asked || SIGNED_OUT_MS), asked: signedOut };
  if (asked > 0 && !signedOut) await holdUntil(hold.until);
  say({ signedOut, until: asked > 0 ? hold.until : null, retryAt: signedOut || asked > 0 ? null : Date.now() + RESEND_MS });
}

async function round(sender: Sender, now: boolean, mine: () => Promise<boolean>): Promise<void> {
  const until = await heldUntil();
  if (until > 0) {
    hold = { until, asked: false };
    return say({ until });
  }
  if (state.until !== null) say({ until: null });
  // Long past: the phone was offline, or asleep.
  if (state.retryAt !== null && state.retryAt < Date.now() - RESEND_MS) say({ retryAt: null });
  await catchUp();
  const tried = new Set<string>();
  let who = sender;
  let asked = false;
  let sent = 0;
  for (let next = 0; ; ) {
    const due = dueNow((await list()).bills, who, Date.now(), now).filter((b) => !tried.has(b.id));
    if (due.length === 0) break;
    if (!asked) {
      asked = true;
      if (!(await mine())) return;
      try {
        who = await whoNow(who);
        if (state.retryAt !== null) say({ retryAt: null });
      } catch (e) {
        return halt(e);
      }
      continue;
    }
    say({ round: { total: tried.size + due.length, sent } });
    const { id } = due[0]!;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())));
    next = Date.now() + SEND_GAP_MS;
    // Before each request: a lease outlasts one of them, not two.
    if (!(await mine())) return;
    tried.add(id);
    const bill = await stillWaiting(id);
    if (!bill) continue;
    try {
      await sendOne(bill);
      sent += 1;
      untold = true;
      if (state.signedOut) say({ signedOut: false });
    } catch (e) {
      const what = whatNow(e);
      if (what === 'stop') return halt(e);
      // Before it is written down: was it said to this sign-in, and does anybody answer at all? Else it says nothing of the bill.
      if (!(e instanceof ApiError && e.status >= 500)) {
        if (!(await mine())) return;
        try {
          who = await whoNow(who);
        } catch (other) {
          return halt(other);
        }
        if (!maySend(bill, who)) continue;
      }
      if (what === 'later') {
        await markWaiting(id, { ...waitAfter(bill.tries, e), ...(e instanceof ApiError && e.status < 500 ? { reason: e.message } : {}) });
      } else {
        const { code, message, body } = e as ApiError;
        const { savedAs, cannotBeSaved, why, was } = (body ?? {}) as { savedAs?: unknown; cannotBeSaved?: unknown; why?: unknown; was?: HeldBill };
        let removed = code === 'bill_removed' ? { was } : null;
        const givenBy = cannotBeSaved === true ? (bill.givenBy ?? who.userId ?? undefined) : undefined;
        // Jira GRW-798 (FR-7) — no later try can save it: the owner is told of the money, and has the bill whole. No connection: all of it again.
        if (cannotBeSaved === true) {
          const done = await giveOver({ key: id, ...billWhole(bill, typeof why === 'string' ? why : 'invalid') });
          if (done.removed) removed = { was: done.was };
          if ('said' in done) {
            const { said } = done;
            if (!aboutUs(said)) await markWaiting(id, { ...waitAfter(bill.tries, said), ...(said instanceof ApiError && said.code && said.status < 500 ? { reason: said.message, code: said.code } : {}) });
            if (whatNow(said) === 'stop') return halt(said);
            continue;
          }
        }
        await markRefused(id, message, code, typeof savedAs === 'string' ? savedAs : undefined, givenBy);
        if (removed) await letGoIfHeld({ ...bill, reason: message }, removed.was);
      }
    }
  }
  const damaged = await damagedToGive((d) => maySend(d, who), (nextAt) => now || isDue(nextAt, Date.now()));
  if (damaged.length > 0) {
    if (!(await mine())) return;
    try {
      who = await whoNow(who);
    } catch (e) {
      return halt(e);
    }
  }
  for (const { key, sendAs, raw, branch, tries } of damaged) {
    if (who.heldTo !== null && branch !== who.heldTo) continue;
    const done = await giveOver({ key: sendAs, location: branch, deviceKey: deviceKey(), reason: 'unreadable', bill: { raw } });
    const no = 'said' in done ? done : null;
    if (!no || !aboutUs(no.said)) await markGiven(key, no ? waitAfter(tries, no.said) : undefined);
    if (no && whatNow(no.said) === 'stop') return halt(no.said);
  }
  if (Math.abs(Date.now() - askedRemoved) >= ASK_REMOVED_MS) {
    askedRemoved = Date.now();
    if (!(await letGoRemoved(who, tried, new Set(damaged.map((d) => d.key)), mine))) return;
  }
  if (untold) announce('all_sent');
  untold = false;
}

/** The next try of what has failed `tries` times before. */
const waitAfter = (before: number | undefined, e: unknown): { tries: number; nextAt: number } => {
  const tries = (before ?? 0) + 1;
  return { tries, nextAt: Date.now() + Math.max(nextTryMs(tries), e instanceof ApiError ? (e.retryAfterMs ?? 0) : 0) };
};
/** Of this sign-in, or of how much it sends: nothing is written of the bill, the queue waits. */
const aboutUs = (e: unknown): boolean => e instanceof ApiError && (e.status === 401 || e.status === 429);

/** Jira GRW-798 (FR-8) — what the server has whole and somebody removed there leaves this device too. Given again it is the same one. False: the queue stopped. */
async function letGoRemoved(sender: Sender, fresh: ReadonlySet<string>, freshDamaged: ReadonlySet<number>, mine: () => Promise<boolean>): Promise<boolean> {
  const bills = (await list()).bills.filter((b) => givenOver(b) && !fresh.has(b.id) && maySend(b, sender));
  const damaged = (await damagedToGive((d) => maySend(d, sender), () => true, true)).filter((d) => !freshDamaged.has(d.key));
  if (bills.length + damaged.length === 0) return true;
  if (!(await mine())) return false;
  let who: Sender;
  try {
    who = await whoNow(sender);
  } catch (e) {
    await halt(e);
    return false;
  }
  const ask = [
    ...bills.map((b) => ({ branch: b.branch, bill: { key: b.id, ...billWhole(b, 'invalid') }, letGo: (was?: HeldBill) => letGoIfHeld(b, was) })),
    ...damaged.map((d) => ({ branch: d.branch, bill: { key: d.sendAs, location: d.branch, deviceKey: deviceKey(), reason: 'unreadable', bill: { raw: d.raw } }, letGo: () => letGoDamaged(d.key) })),
  ];
  for (const { branch, bill, letGo } of ask) {
    if (who.heldTo !== null && branch !== who.heldTo) continue;
    if (!(await mine())) return false;
    const done = await giveOver(bill);
    if (done.removed) await letGo(done.was);
    if ('said' in done && whatNow(done.said) === 'stop') {
      await halt(done.said);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, SEND_GAP_MS));
  }
  return true;
}

/** `said`: anything but the server's word that it has it, a refusal too. Then it does not, and the bill is given again later. */
async function giveOver(bill: Parameters<typeof api.offlineNotSaved>[0]): Promise<{ removed: boolean; was?: HeldBill } | { removed: false; said: unknown }> {
  try {
    const done = await api.offlineNotSaved(bill);
    return done?.kept === true ? { removed: done.removed === true, was: done.was } : { removed: false, said: new NotOurAnswer('Not our answer') };
  } catch (said) {
    return { removed: false, said };
  }
}

async function sendOne(bill: StoredBill): Promise<void> {
  // Jira GRW-806 — a booking's payment goes to its checkout: the server finds the booking as it is now, and saves it whatever became of it.
  const booking = typeof bill.body.bookingId === 'string' ? bill.body.bookingId : null;
  const done = booking
    ? ((await api.checkoutKept(booking, bill.body)) as unknown as Answer)
    : await api.recordCounterSale(bill.body as unknown as Parameters<typeof api.recordCounterSale>[0], true);
  if (typeof done?.appointmentId !== 'string') throw new NotOurAnswer('Not our answer');
  answered(bill.id, done);
  const at = { id: bill.id, tenantId: bill.tenantId, branch: bill.branch, was: bill.token, saleId: done.appointmentId };
  // L2 — the server already had this order (its answer was lost): say which number it really goes by.
  const now = done.offlineToken ?? (done.tokenNo ? formatTokenNo(done.tokenNo) : null);
  await markSent(bill.id, done, done.savedAs ? { ...at, now: done.savedAs, saved: true } : now && now !== bill.token ? { ...at, now } : undefined);
}

/** How long until there may be something to do: the server's wait, the next try of a bill, or the usual ten seconds. */
export function nextLook(bills: readonly StoredBill[], who: Sender, now: number): number {
  if (hold.until > now) return Math.min(hold.until - now, SIGNED_OUT_MS);
  const tries = bills.filter((b) => b.state === 'waiting' && maySend(b, who)).flatMap((b) => (b.nextAt && b.nextAt > now ? [b.nextAt - now] : []));
  return Math.max(1_000, Math.min(RESEND_MS, ...tries));
}
