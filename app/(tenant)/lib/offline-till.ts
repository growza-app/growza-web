'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { formatTokenNo } from '../pos/pos-helpers';
import type { StoredBill } from './offline-bill-check';
import { askToLast, dismissNotice, health, list, markRefused, markSent, markWaiting, moveOldBills, readLocal, removeRefused, tidy, watch, writeLocal, type BillList, type RenumberedOrder } from './offline-bills';

/**
 * Jira GRW-716 — the till keeps billing when the internet drops.
 *
 * While online, the till asks its branch for a LETTER (`POST /api/v1/till-devices`) and keeps it. Offline, a paid counter
 * order of products is kept on this device (`offline-bills.ts`, Jira GRW-796), under a token of that letter and the till's own
 * count for the day ("A12", owner 2026-11-16, option B); its kitchen slip and a receipt print from what the till already has. When the
 * connection is back each order is sent, oldest first, with the id this device made for it as the idempotency key — so a
 * send that is cut off halfway and retried is still one order (BR-01).
 *
 * Kept per BRANCH, not per person: a counter that signs out with orders still waiting does not lose them — the next
 * sign-in of the same business sends them. A branch id is one business's, and the server checks the till's letter
 * against the session's own business, so an order can never land in another business (it fails, and says so).
 *
 * The letter and this browser's id are in `localStorage`, which may be blocked (a private window): then the till cannot bill
 * offline, never that it breaks.
 */

const DEVICE_KEY = 'growza.till.device';
const letterKey = (branch: string) => `growza.till.letter.${branch}`;

/** This browser's till id. Made once; it names the till, it authorises nothing. */
export function deviceKey(): string | null {
  const had = readLocal(DEVICE_KEY);
  if (had) return had;
  const made = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : null;
  if (!made || !writeLocal(DEVICE_KEY, made)) return null;
  return made;
}

export function tillLetter(branch: string): string | null {
  const l = readLocal(letterKey(branch));
  return l && /^[A-Z]{1,2}$/.test(l) ? l : null;
}

/**
 * Did this request never reach the API? A fetch that could not connect throws a TypeError; a proxy in front of the API
 * answers 502/503/504 while the API is away. It may still have been recorded, its answer lost: sending again is safe (idempotent).
 * A 4xx is the server's answer about the order itself and is NEVER taken offline: it would come back refused.
 */
export function neverArrived(e: unknown): boolean {
  // Our own "busy" is the API's answer: there is internet, so the bill stays on the till, to be sent again under its key.
  if (e instanceof ApiError) return e.status === 502 || (e.status === 503 && e.code !== 'busy') || e.status === 504;
  return e instanceof TypeError;
}

/**
 * Review 2026-12-29 — nobody knows whether this was saved: the network, a wait that ran out, any 5xx, half an answer. Every
 * other refusal is the server's answer.
 */
export function noAnswer(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status >= 500 || e.status === 408;
}

/** The server has answered for good: changed since it was sent, or paid, or its token served. Sending it again brings the same. */
export function hasLastWord(e: unknown): e is ApiError {
  return e instanceof ApiError && (e.code === 'idempotency_key_in_use' || e.code === 'already_settled' || e.code === 'already_served');
}

/** The key of a send nobody answered, and which words say so. For the words only: it never decides which key a bill has. */
export interface LostSend {
  key: string;
  words: 'noAnswer' | 'noAnswerTable' | 'noAnswerVisit' | 'noAnswerPayment';
}
/**
 * After a send that failed. The next failure may say nothing of the first send (offline now, signed out, a wrong field), so the
 * mark stays until the server has answered the key. Known offline before it was sent, a failed connection never left the till.
 */
export function lostAfter(was: LostSend | null, sent: LostSend, e: unknown, knownOffline: boolean): LostSend | null {
  if (hasLastWord(e)) return null;
  return noAnswer(e) && !(knownOffline && e instanceof TypeError) ? sent : was;
}

/* ---------------------------------------------------------------- what this device holds */

/** The store as this tab last read it. `problem`: it could not be read now, and what it held before stays on the screen. */
export interface HeldTill extends BillList {
  lowSpace: boolean;
  mayClear: boolean;
}
const NOTHING: HeldTill = { bills: [], damaged: [], notices: [], problem: null, lowSpace: false, mayClear: false };
let held = NOTHING;
/** QA 2026-12-29 — the sale each kept bill became, while the tab is open: its paid screen may still be up. */
export type AnsweredSale = Awaited<ReturnType<typeof api.recordCounterSale>>;
const answered = new Map<string, AnsweredSale>();
let opened = false;
let sending = false;
const listeners = new Set<() => void>();

let reads = 0;
let shown = 0;
let readAgain: ReturnType<typeof setTimeout> | undefined;
async function refresh(): Promise<void> {
  const read = (reads += 1);
  const [now, device] = await Promise.all([list(), health()]);
  if (read < shown) return; // a later read was quicker
  shown = read;
  held = { ...(now.problem ? { ...held, problem: now.problem } : now), ...device };
  for (const l of listeners) l();
  if (!now.problem || readAgain) return;
  readAgain = setTimeout(() => {
    readAgain = undefined;
    void moveOldBills().then(refresh);
  }, RESEND_MS);
}
function open(): void {
  if (opened || typeof window === 'undefined') return;
  opened = true;
  watch((sent) => {
    if (sent?.answer) answered.set(sent.id, sent.answer as AnsweredSale);
    void refresh();
  });
  void moveOldBills().then(() => tidy()).then(refresh);
}
function subscribe(l: () => void): () => void {
  open();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Send what is waiting at the branches this session works at, oldest first. Stops at the first one that cannot reach us. */
export async function sendOfflineOrders(branches: readonly string[]): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const { bills } = await list();
    for (const bill of bills.sort((a, b) => a.takenAt.localeCompare(b.takenAt))) {
      if (bill.state !== 'waiting' || bill.newer || !branches.includes(bill.branch)) continue;
      try {
        const done = await api.recordCounterSale(bill.body as unknown as Parameters<typeof api.recordCounterSale>[0]);
        if (done) answered.set(bill.id, done);
        // L2 — the server already had this order (its answer was lost): say which number it really goes by.
        const now = done?.offlineToken ?? (done?.tokenNo ? formatTokenNo(done.tokenNo) : null);
        await markSent(bill.id, done, done && now && now !== bill.token ? { id: bill.id, branch: bill.branch, was: bill.token, now, saleId: done.appointmentId } : undefined);
      } catch (e) {
        // Nobody answered, or not signed in right now (the session ran out while offline): wait, and send it later. So too when
        // the store did not take it off: the server answers the same bill again with the same sale.
        if (noAnswer(e) || (e instanceof ApiError && (e.status === 401 || e.status === 429))) return;
        await markRefused(bill.id, e instanceof Error ? e.message : String(e), e instanceof ApiError ? e.code : undefined);
      }
    }
  } catch {
    // The store did not answer: the bill waits as it is, and the next round sends it.
  } finally {
    sending = false;
  }
}

/** Retry one the server refused: back in line, and sent now. */
export async function retryOfflineOrder(id: string, branches: readonly string[]): Promise<void> {
  await markWaiting(id).catch(() => undefined);
  await sendOfflineOrders(branches);
}
export const removeOfflineOrder = (id: string): Promise<void> => removeRefused(id).catch(() => undefined);
/** L2 — the notice is read: it goes. */
export const dismissRenumbered = (id: string): Promise<void> => dismissNotice(id).catch(() => undefined);

/** What this device holds, for the bar. */
export function useHeldTill(): HeldTill {
  return useSyncExternalStore(subscribe, () => held, () => NOTHING);
}
/** The orders this device is holding. */
export const useOfflineOrders = (): StoredBill[] => useHeldTill().bills;

/** What the server answered for a bill this device kept; nothing while it waits, or was refused. */
export const answeredAs = (id: string | null): AnsweredSale | undefined => (id === null ? undefined : answered.get(id));
export function useAnsweredAs(id: string | null): AnsweredSale | undefined {
  return useSyncExternalStore(subscribe, () => answeredAs(id), () => undefined);
}

/** Is the browser online? Follows the browser's own events. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener('online', l);
      window.addEventListener('offline', l);
      return () => {
        window.removeEventListener('online', l);
        window.removeEventListener('offline', l);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** How often the till tries again while it holds orders and believes it is online. */
export const RESEND_MS = 10_000;

/**
 * Mounted once on the till: asks for this till's letter whenever it is online, and sends what is waiting — when the
 * browser says it is back, and every few seconds while anything waits (a phone's "online" can come before the network
 * actually works).
 */
export function useOfflineTill(branch: string | null, branches: readonly string[]): void {
  const online = useOnline();
  const waiting = useOfflineOrders().some((i) => i.state === 'waiting');
  const key = branches.join(',');
  useEffect(() => {
    if (!online || !branch) return;
    const device = deviceKey();
    if (!device) return;
    let gone = false;
    api
      .registerTill(branch, device)
      .then((r) => {
        if (gone) return;
        writeLocal(letterKey(branch), r.letter);
        void askToLast().then(refresh);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [online, branch]);
  // L1 (owner, 2026-11-17) — orders not yet sent live only in this browser: closing or reloading the tab asks first.
  useEffect(() => {
    if (!waiting) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [waiting]);
  useEffect(() => {
    if (!online || !waiting) return;
    const list = key ? key.split(',') : [];
    void sendOfflineOrders(list);
    const timer = window.setInterval(() => void sendOfflineOrders(list), RESEND_MS);
    return () => window.clearInterval(timer);
  }, [online, waiting, key]);
}
