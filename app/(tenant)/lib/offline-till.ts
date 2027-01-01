'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { AnswerTooLateError } from './answer-limit';
import { api, ApiError } from './api';
import type { StoredBill } from './offline-bill-check';
import { allowBackground, askToLast, branchName, catchUp, deviceKey, dismissNotice, keepDeviceProof, dropBranchNames, health, keepBranchName, list, markRefused, markWaiting, removeRefused, tidy, watch, type BillList } from './offline-bills';
import { releaseHeldRooms } from './room-held';
import { syncPickups } from './pickup-store';
import { beforeSignOut } from './sign-out';
import { enrolAgain } from './till-people';
import { billWhole, givenOver, isHeld, maySend, nextLook, onSending, RESEND_MS, sendingNow, sendKept, type Sender, type Sending } from './offline-sender';
import { KEPT_SENT_EVENT } from './orders-changed';
import { keepLetter, tillLeft, tillLetter, tillUp, useTillReports } from './till-report';

/**
 * Jira GRW-716 — the till keeps billing when the internet drops.
 *
 * While online, the till asks its branch for a LETTER (`POST /api/v1/till-devices`) and keeps it. Offline, a paid counter
 * order of products is kept on this device (`offline-bills.ts`, Jira GRW-796), under a token of that letter and the till's own
 * count for the day ("A12", owner 2026-11-16, option B); its kitchen slip and a receipt print from what the till already has. When the
 * connection is back each order is sent (`offline-sender.ts`, Jira GRW-797: from every signed-in page), oldest first, with the id
 * this device made for it as the idempotency key — so a send that is cut off halfway and retried is still one order (BR-01).
 *
 * Kept per BRANCH, not per person: a counter that signs out with orders still waiting does not lose them — the next
 * sign-in of the same business sends them. A branch id is one business's, and the server checks the till's letter
 * against the session's own business, so an order can never land in another business (it fails, and says so).
 *
 * The letter and this browser's id are in `localStorage`, which may be blocked (a private window): then the till cannot bill
 * offline, never that it breaks.
 */

export { branchName as tillBranchName, deviceKey, tillLetter };

/**
 * Did this request never reach the API? A fetch that could not connect throws a TypeError; a proxy in front of the API
 * answers 502/503/504 while the API is away. It may still have been recorded, its answer lost: sending again is safe (idempotent).
 * A 4xx is the server's answer about the order itself and is NEVER taken offline: it would come back refused.
 * Jira GRW-797 (FR-5) — nor did an answer come within the till's limit: the same, under the same key, so it is one sale either way.
 */
export function neverArrived(e: unknown): boolean {
  // Our own "busy" is the API's answer: there is internet, so the bill stays on the till, to be sent again under its key.
  if (e instanceof ApiError) return e.status === 502 || (e.status === 503 && e.code !== 'busy') || e.status === 504;
  return e instanceof TypeError || e instanceof AnswerTooLateError;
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

/** What this device holds, as this tab last read it, and how the device is. */
export interface HeldTill extends BillList, Sending {
  lowSpace: boolean;
  mayClear: boolean;
}
const NOTHING: HeldTill = { bills: [], damaged: [], notices: [], problem: null, unmoved: false, again: false, lowSpace: false, mayClear: false, round: null, signedOut: false, until: null, retryAt: null };
let held = NOTHING;
/** QA 2026-12-29 — the sale each kept bill became, while the tab is open: its paid screen may still be up. */
export type AnsweredSale = Awaited<ReturnType<typeof api.recordCounterSale>>;
const answered = new Map<string, AnsweredSale>();
let opened = false;
const listeners = new Set<() => void>();

let reads = 0;
let shown = 0;
let readAgain: ReturnType<typeof setTimeout> | undefined;
function show(now: Partial<HeldTill>): void {
  held = { ...held, ...now };
  for (const l of listeners) l();
}
onSending(() => show(sendingNow()), (id, answer) => answered.set(id, answer));
async function refresh(): Promise<void> {
  const read = (reads += 1);
  const [now, device] = await Promise.all([list(), health()]);
  if (read < shown) return; // a later read was quicker
  shown = read;
  dropBranchNames(now); // after each send and each removal, and as somebody signs in
  show({ ...now, ...device });
  if (!now.again || readAgain) return;
  readAgain = setTimeout(() => {
    readAgain = undefined;
    void catchUp().then(refresh);
  }, RESEND_MS);
}
function open(): void {
  if (opened || typeof window === 'undefined') return;
  opened = true;
  watch((told) => {
    if (told === 'all_sent') return void window.dispatchEvent(new Event(KEPT_SENT_EVENT));
    if (told === 'signed_out') return;
    if (told?.answer) answered.set(told.id, told.answer as AnsweredSale);
    void refresh();
  });
  void catchUp().then(refresh).then(() => tidy());
}
function subscribe(l: () => void): () => void {
  open();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Send what is waiting at the branches this session works at. */
export const sendOfflineOrders = (who: Sender, now = false): Promise<void> => sendKept(who, now);

/** Retry one the server refused: back in line, and sent now. */
export async function retryOfflineOrder(id: string, who: Sender): Promise<void> {
  await markWaiting(id);
  await sendOfflineOrders(who);
}
export type Removed = { gone: true; savedAs?: string | null } | { gone: false; why: string | null; words?: 'ownerRemoves' | 'otherRemoved'; phone?: true };
/**
 * Jira GRW-798 (FR-8) — the server first: it writes down who removed the bill and why, and says whether it is saved after all. Then it leaves
 * this device. `why`: the server's words; `phone`: written down there, and this phone could not take it off yet.
 *
 * Only the owner removes a bill the server never had. For a manager it is given over first, so the owner sees it whatever comes next.
 */
export async function removeOfflineOrder(id: string, reason: string, owner: boolean): Promise<Removed> {
  const bill = (await list()).bills.find((b) => b.id === id && b.state === 'refused');
  if (!bill) return { gone: false, why: null };
  const whole = billWhole(bill, bill.code ?? 'refused');
  let savedAs: string | null | undefined;
  try {
    if (!owner) {
      const given = await api.offlineNotSaved({ key: id, ...whole });
      if (given?.kept !== true) return { gone: false, why: null };
      if (!isHeld(bill, given.was)) return { gone: false, why: null, words: 'otherRemoved' };
      // From now on it is asked about: the owner may remove it from the list.
      if (bill.code !== 'idempotency_key_in_use') await markRefused(id, bill.reason ?? '', 'cannot_be_saved');
    }
    const done = await api.removeUnsavedBill(id, { reason, deviceKey: deviceKey(), ...(owner ? { copy: whole } : {}) });
    if (typeof done?.removedAt !== 'string') return { gone: false, why: null };
  } catch (e) {
    if (!(e instanceof ApiError)) return { gone: false, why: null };
    if (e.code === 'own_bill') return { gone: false, why: null, words: 'ownerRemoves' };
    if (e.code !== 'already_saved') return { gone: false, why: e.status < 500 ? e.message : null };
    savedAs = (e.body as { savedAs?: string | null } | undefined)?.savedAs ?? null;
  }
  if (!(await removeRefused(id))) return { gone: false, why: null, phone: true };
  return savedAs === undefined ? { gone: true } : { gone: true, savedAs };
}
/** L2 — the notice is read: it goes. */
export const dismissRenumbered = (id: string): Promise<void> => dismissNotice(id);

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

/**
 * Jira GRW-797 (FR-1) — mounted once in the signed-in shell, for a sign-in that may bill: sends what waits when the browser says it is
 * back, and again as long as anything waits (a phone's "online" can come before the network actually works).
 */
export function useSendKept({ tenantId, branches, userId, heldTo }: Sender): void {
  const online = useOnline();
  const { bills, damaged } = useHeldTill();
  const key = branches.join(',');
  useTillReports({ tenantId, userId, heldTo, branches }, online, bills);
  const waits = bills.filter((b) => b.state === 'waiting' && maySend(b, { tenantId, userId, heldTo, branches }));
  // Jira GRW-798 — or a record that cannot be read is to be given to the server, or one it has may have been removed there.
  const waiting = waits.length > 0 || bills.some((b) => givenOver(b) && maySend(b, { tenantId, userId, heldTo, branches })) || damaged.some(({ toGive, branch, tenantId: of }) => toGive && branch && maySend({ tenantId: of, branch }, { tenantId, userId, heldTo, branches }));
  useEffect(() => {
    if (!online || !waiting) return;
    const who = { tenantId, userId, heldTo, branches: key.split(',') };
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    const look = async () => {
      await sendKept(who);
      if (!gone) timer = setTimeout(() => void look(), nextLook(held.bills, who, Date.now()));
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [online, waiting, key, tenantId, userId, heldTo]);
  // Jira GRW-809 — the pickup steps kept here go after the bills (a step of an order not sent yet waits), and once before a sign-out.
  useEffect(() => {
    if (!online || !userId) return;
    const send = () => syncPickups({ tenantId, heldTo });
    const look = () => void send();
    look();
    const timer = setInterval(look, 8_000);
    beforeSignOut.add(send);
    return () => {
      clearInterval(timer);
      beforeSignOut.delete(send);
    };
  }, [online, tenantId, heldTo, userId]);
  // With the app closed the browser may send them (`public/sw.js`): these, for this sign-in, and no others.
  const theirs = waits.filter((b) => b.write).map((b) => `${b.id} ${b.write}`).join('\n');
  useEffect(() => {
    if (!theirs || !tenantId || !userId || !navigator.locks || !navigator.serviceWorker) return;
    const kept = held.bills.filter((b) => theirs.split('\n').includes(`${b.id} ${b.write}`));
    void allowBackground({ userId, tenantId }, kept)
      .then(() => navigator.serviceWorker.ready)
      .then((worker) => (worker as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync?.register(SYNC_TAG))
      .catch(() => undefined); // not in this browser, or switched off in it: the open app sends them
  }, [theirs, tenantId, userId]);
}
/** What the browser calls `public/sw.js` with when there is internet again. */
const SYNC_TAG = 'growza-till-send';

/**
 * Mounted once on the till: asks for this till's letter whenever it is online. What it keeps is sent by the shell (`useSendKept`).
 */
export function useOfflineTill(branch: string | null, name: string | null): void {
  const online = useOnline();
  const orders = useOfflineOrders();
  const waiting = orders.some((i) => i.state === 'waiting');
  const holds = orders.some((i) => i.branch === branch);
  useEffect(() => {
    if (holds && branch && name) keepBranchName(branch, name);
  }, [holds, branch, name]);
  useEffect(() => {
    if (!online || !branch) return;
    const device = deviceKey();
    if (!device) return;
    let gone = false;
    api
      .registerTill(branch, device)
      .then((r) => {
        // N4 — kept even if this page has gone: it is the till's, once. C1 — a key given before it goes again, with it.
        keepDeviceProof(r.deviceProof);
        if (r.deviceProof) void enrolAgain({ proofNew: true }).then(releaseHeldRooms);
        if (gone) return;
        keepLetter(branch, r.letter);
        tillUp(branch); // it can say what it holds only now
        if (!r.deviceProof) void enrolAgain(); // Jira GRW-803 (S10 a) — a person's key is given only for a till the server knows: it knows this one now
        void askToLast().then(refresh);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [online, branch]);
  useEffect(() => {
    if (!branch) return;
    tillUp(branch);
    return () => tillLeft(branch);
  }, [branch]);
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
}
