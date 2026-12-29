import { api, ApiError } from './api';
import { formatTokenNo } from '../pos/pos-helpers';
import type { StoredBill } from './offline-bill-check';
import { announce, catchUp, holdLease, letGoLease, list, markRefused, markSent, markWaiting, stillWaiting } from './offline-bills';

/**
 * Jira GRW-797 — sends the bills this device keeps, from whatever page is open: one sender at a time on the device, one request at a
 * time, oldest first, each until the server has answered it. The bill's own id is its key, so one sent twice is one sale (BR-1).
 *
 * The browser may send too, with the app closed: `public/sw.js`, under the same lock.
 */

/** Whose bills may be sent: this sign-in's business, at the branches it works at (BR-3). The server checks both again. */
export interface Sender {
  tenantId: string | null;
  branches: readonly string[];
}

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

/** 200, and not our answer: a hotel's or a phone company's sign-in page. The bill is not saved. */
class NotOurAnswer extends Error {}

/** A 403 about the sign-in or the account. Any other 403 is an answer about the bill, such as an expired batch. */
const NOT_OF_THE_BILL = /^(forbidden|no_membership|impersonation_.*|account_.*)$/;

/**
 * What a failed send means. `refused`: the server's answer about this bill. `later`: it fails on this bill, or not for this sign-in;
 * the others go on. `stop`: nobody answers, or not now; the whole queue waits (FR-4).
 */
export function whatNow(e: unknown): 'refused' | 'later' | 'stop' {
  if (!(e instanceof ApiError)) return 'stop';
  if (e.status === 401 || e.status === 408 || e.status === 429) return 'stop';
  if (e.status === 502 || e.status === 503 || e.status === 504) return e.code && e.code !== 'session_not_renewed' ? 'later' : 'stop'; // no code: a proxy, the API is away
  return e.status >= 500 || (e.status === 403 && NOT_OF_THE_BILL.test(e.code ?? '')) ? 'later' : 'refused';
}

/** Bills that got no answer in time, as this tab saw it: they go behind the others, so one of them cannot hold the queue. */
const unanswered = new Set<string>();

/** What is to be sent now, in order: never tried, by the time it was taken; then those the server failed on. `all`: "Send now". */
export function dueNow(bills: readonly StoredBill[], who: Sender, now: number, all = false): StoredBill[] {
  const longest = nextTryMs(RETRY_MS.length);
  // Further ahead than the longest wait: the clock was wrong when it was written.
  const waits = (b: StoredBill) => !all && b.nextAt !== undefined && b.nextAt > now && b.nextAt <= now + longest;
  const place = (b: StoredBill) => (b.tries ? 2 : unanswered.has(b.id) ? 1 : 0);
  return bills
    .filter((b) => b.state === 'waiting' && !b.newer && who.branches.includes(b.branch) && (!b.tenantId || !who.tenantId || b.tenantId === who.tenantId) && !waits(b))
    .sort((a, b) => place(a) - place(b) || (place(a) === 2 ? (a.nextAt ?? 0) - (b.nextAt ?? 0) : 0) || a.takenAt.localeCompare(b.takenAt));
}

/* ---------------------------------------------------------------- what the bar says */

export interface Sending {
  /** The round under way: how many it began with, and how many the server has. */
  round: { total: number; sent: number } | null;
  signedOut: boolean;
  /** The server asked to wait until then (429). */
  until: number | null;
}
let state: Sending = { round: null, signedOut: false, until: null };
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

async function round(who: Sender, now: boolean, mine: () => Promise<boolean>): Promise<void> {
  await catchUp();
  const tried = new Set<string>();
  let sent = 0;
  for (let next = 0; ; ) {
    const due = dueNow((await list()).bills, who, Date.now(), now).filter((b) => !tried.has(b.id));
    if (due.length === 0) break;
    say({ round: { total: tried.size + due.length, sent }, until: null });
    const { id } = due[0]!;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())));
    next = Date.now() + SEND_GAP_MS;
    if (!(await mine())) return;
    tried.add(id);
    const bill = await stillWaiting(id);
    if (!bill) continue;
    try {
      await sendOne(bill);
      sent += 1;
      untold = true;
      unanswered.delete(id);
      if (state.signedOut) say({ signedOut: false });
    } catch (e) {
      const what = whatNow(e);
      const asked = e instanceof ApiError ? (e.retryAfterMs ?? 0) : 0;
      if (what === 'stop') {
        const signedOut = e instanceof ApiError && e.status === 401;
        if (signedOut || asked > 0) hold = { until: Date.now() + (asked || SIGNED_OUT_MS), asked: signedOut };
        // Not a connection that failed: that is not of this bill.
        if (!(e instanceof ApiError) && !(e instanceof TypeError)) unanswered.add(id);
        say({ signedOut, until: asked > 0 ? hold.until : null });
        return;
      }
      if (what === 'later') {
        const tries = (bill.tries ?? 0) + 1;
        await markWaiting(id, { tries, nextAt: Date.now() + Math.max(nextTryMs(tries), asked) });
      } else {
        const { code, message, body } = e as ApiError;
        const savedAs = (body as { savedAs?: unknown } | undefined)?.savedAs;
        await markRefused(id, message, code, typeof savedAs === 'string' ? savedAs : undefined);
      }
    }
  }
  if (untold) announce('all_sent');
  untold = false;
}

async function sendOne(bill: StoredBill): Promise<void> {
  const done = await api.recordCounterSale(bill.body as unknown as Parameters<typeof api.recordCounterSale>[0], true);
  if (typeof done?.appointmentId !== 'string') throw new NotOurAnswer('Not our answer');
  answered(bill.id, done);
  const at = { id: bill.id, branch: bill.branch, was: bill.token, saleId: done.appointmentId };
  // L2 — the server already had this order (its answer was lost): say which number it really goes by.
  const now = done.offlineToken ?? (done.tokenNo ? formatTokenNo(done.tokenNo) : null);
  await markSent(bill.id, done, done.savedAs ? { ...at, now: done.savedAs, saved: true } : now && now !== bill.token ? { ...at, now } : undefined);
}

/** How long until there may be something to do: the server's wait, the next try of a bill, or the usual ten seconds. */
export function nextLook(bills: readonly StoredBill[], who: Sender, now: number): number {
  if (hold.until > now) return Math.min(hold.until - now, SIGNED_OUT_MS);
  const tries = bills.filter((b) => b.state === 'waiting' && who.branches.includes(b.branch)).flatMap((b) => (b.nextAt && b.nextAt > now ? [b.nextAt - now] : []));
  return Math.max(1_000, Math.min(RESEND_MS, ...tries));
}
