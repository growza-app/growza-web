'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { Appointment, VisitProductLine } from './api-types';
import type { StoredBill } from './offline-bill-check';
import type { SlipSent } from './print/offline-slips';
import { deviceKey } from './offline-bills';
import { tillLetter } from './till-report';
import { KEPT_SENT_EVENT } from './orders-changed';

/**
 * Jira GRW-809 — pickup orders with no internet. Per business and branch this device keeps a copy of its own till's open orders from the
 * last read, and the steps taken on them (pay, add dishes, cancel, handed over), each under one action id until the server has it. An
 * order taken offline itself waits in `offline-bills.ts`; its steps go after it (`earlier_action_missing`).
 */
export type PickupKind = 'settle' | 'add_items' | 'cancel_bill' | 'handover';

export interface PickupStep {
  actionId: string;
  saleId: string;
  branch: string;
  tenantId: string | null;
  kind: PickupKind;
  takenAt: string;
  /** Who took it, when a login other than theirs sends it. */
  soldBy?: string;
  takenBy?: string;
  /** What the step says, as the server takes it (without its keys). */
  body: Record<string, unknown>;
  /** `add_items`: the lines as the queue shows them until the server has them. */
  added?: VisitProductLine[];
  /** `add_items`: what became of its kitchen slips (Jira GRW-808). */
  slips?: SlipSent[];
  totalMinor?: number;
  token?: string;
  state: 'waiting' | 'refused';
  reason?: string;
  /** `handover`: tapped with no internet. Only such a one is sent as a till's (`offline`): a browser that is no till hands over online. */
  offline?: true;
}

/** What the queue shows of a step not sent yet, and of an order kept here: the rows are the server's shape. */
export function applySteps(rows: readonly Appointment[], steps: readonly PickupStep[]): Appointment[] {
  let out = [...rows];
  for (const step of steps) {
    if (step.state !== 'waiting') continue;
    out = out.map((r) => {
      if ((r.bookingGroupId ?? r.id) !== step.saleId) return r;
      if (step.kind === 'cancel_bill') return { ...r, status: 'cancelled' };
      if (step.kind === 'handover') {
        const handedOver = step.body.handedOver !== false;
        return { ...r, handedOverAt: handedOver ? step.takenAt : null, handoverKept: true, handoverActionAt: step.takenAt };
      }
      if (step.kind === 'add_items') return { ...r, products: [...(r.products ?? []), ...(step.added ?? [])] };
      const payments = step.body.payments as Array<{ mode: string; amountMinor: number }> | undefined;
      return {
        ...r,
        paymentPending: false,
        paymentMode: String(step.body.paymentMode ?? payments?.[0]?.mode ?? 'cash'),
        ...(payments ? { payments: payments.map((p) => ({ mode: p.mode, amountMinor: String(p.amountMinor) })) } : {}),
      };
    });
  }
  return out;
}

/** An order taken with no internet that still waits here, as a queue row: unpaid ones, and a delivery app's. */
export function keptOrderRows(bills: readonly StoredBill[], branch: string): Appointment[] {
  return bills.flatMap((b) => {
    const body = b.body as Record<string, unknown> & { products?: Array<{ productId: string; variantId?: string; qty: number; paidMinor: number }> };
    const pending = body.paymentPending === true;
    const channel = typeof body.channel === 'string' ? body.channel : 'counter';
    if (b.branch !== branch || b.state !== 'waiting' || (!pending && channel === 'counter')) return [];
    const names = (body.offline as { bill?: { lines?: Array<{ name: string; size?: string }>; taxMinor?: number; taxOnTop?: boolean } } | undefined)?.bill;
    const products: VisitProductLine[] = (body.products ?? []).map((p, i) => ({
      productId: p.productId,
      variantId: p.variantId ?? null,
      name: [names?.lines?.[i]?.name ?? '', names?.lines?.[i]?.size ?? ''].filter(Boolean).join(' · '),
      priceMinor: String(Math.round(p.paidMinor / Math.max(1, p.qty))),
      qty: p.qty,
      paidMinor: String(p.paidMinor),
      kind: 'item',
    }));
    const tax = names?.taxOnTop ? (names.taxMinor ?? 0) : 0;
    if (tax > 0) products.push({ productId: null, name: 'GST', priceMinor: String(tax), qty: 1, paidMinor: String(tax), kind: 'tax' });
    return [{
      id: b.id,
      startAt: b.takenAt,
      endAt: b.takenAt,
      status: 'completed',
      createdVia: 'dashboard',
      customerName: typeof body.customerName === 'string' ? body.customerName : null,
      customerPhone: null,
      serviceId: null,
      serviceName: '',
      priceMinor: null,
      paidAmountMinor: null,
      paymentMode: pending ? null : 'other',
      paymentPending: pending,
      channel,
      locationId: branch,
      offlineToken: b.token,
      bookingGroupId: null,
      offerTitle: null,
      comboPriceMinor: null,
      providerId: null,
      providerName: null,
      reminderSent: false,
      customerIsNew: false,
      handoverKept: true,
      heldByLetter: tillLetter(branch),
      products,
    } as unknown as Appointment];
  });
}

/** The queue with no internet, or before the steps are sent: the last read (or this device's copy), what was taken here, and the steps. */
export function pickupRows(read: readonly Appointment[] | null, copy: readonly Appointment[], bills: readonly StoredBill[], steps: readonly PickupStep[], branch: string): Appointment[] {
  const base = read ?? copy;
  const have = new Set(base.map((r) => r.bookingGroupId ?? r.id));
  return applySteps([...base, ...keptOrderRows(bills, branch).filter((r) => !have.has(r.id))], steps.filter((s) => s.branch === branch));
}

/** What of a read is kept for a reload with no internet: this till's orders still open, with no phone numbers (D3). */
export function copyOf(rows: readonly Appointment[], branch: string, letter: string | null): Appointment[] {
  return rows
    .filter((r) => r.status !== 'cancelled' && Boolean(r.channel) && !r.serviceName && !r.tableName && (!r.locationId || r.locationId === branch) && letter !== null && r.heldByLetter === letter && (r.paymentPending || !r.handedOverAt))
    .map(({ customerNumber: _number, ...r }) => ({ ...r, customerPhone: null }));
}

/** The same delivery-app order already waits on this till (FR-6). */
export function appOrderKeptHere(bills: readonly StoredBill[], copy: readonly (Appointment & { externalRef?: string | null })[], branch: string, channel: string, ref: string): boolean {
  const same = (x: unknown) => typeof x === 'string' && x.trim().toLowerCase() === ref.trim().toLowerCase();
  return (
    ref.trim() !== '' &&
    (bills.some((b) => b.branch === branch && b.body.channel === channel && same(b.body.externalRef)) ||
      copy.some((r) => r.channel === channel && same(r.externalRef)))
  );
}

/* ---------------------------------------------------------------- the store */

interface Row {
  key: string;
  branch: string;
  tenantId: string | null;
  copy: Appointment[];
  steps: PickupStep[];
}

const DB = 'growza-pickup';
const STORE = 'branches';
let opening: Promise<IDBDatabase | null> | null = null;
function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    const ask = indexedDB.open(DB, 1);
    ask.onupgradeneeded = () => void ask.result.createObjectStore(STORE, { keyPath: 'key' });
    ask.onerror = () => resolve(null);
    ask.onsuccess = () => resolve(ask.result);
  });
  return opening;
}

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const keyOf = (tenantId: string | null, branch: string) => `${tenantId ?? ''}|${branch}`;

/** Read and written in one transaction: a second tab's step is never written over. */
async function change(tenantId: string | null, branch: string, how: (row: Row) => void): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  const key = keyOf(tenantId, branch);
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const get = store.get(key);
    get.onsuccess = () => {
      const row = (get.result as Row | undefined) ?? { key, branch, tenantId, copy: [], steps: [] };
      how(row);
      store.put(row);
    };
    tx.oncomplete = () => {
      tell();
      resolve(true);
    };
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

async function allRows(): Promise<Row[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    const ask = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    ask.onsuccess = () => resolve(ask.result as Row[]);
    ask.onerror = () => resolve([]);
  });
}

/** False when this device could not keep it: the tap is then not taken. */
export function keepStep(step: Omit<PickupStep, 'state'>): Promise<boolean> {
  return change(step.tenantId, step.branch, (row) => {
    if (!row.steps.some((s) => s.actionId === step.actionId)) row.steps.push({ ...step, state: 'waiting' });
  });
}

/** A refused step that was read and closed. */
export const forgetStep = (tenantId: string | null, branch: string, actionId: string): Promise<boolean> =>
  change(tenantId, branch, (row) => {
    row.steps = row.steps.filter((s) => s.actionId !== actionId);
  });

export const noteStepSlips = (tenantId: string | null, branch: string, actionId: string, slips: SlipSent[]): Promise<boolean> =>
  change(tenantId, branch, (row) => {
    for (const s of row.steps) if (s.actionId === actionId) s.slips = slips;
  });

export const keepCopy = (tenantId: string | null, branch: string, rows: readonly Appointment[]): Promise<boolean> =>
  change(tenantId, branch, (row) => {
    row.copy = copyOf(rows, branch, tillLetter(branch));
  });

const NOTHING: { copy: Appointment[]; steps: PickupStep[] } = { copy: [], steps: [] };

/** This branch's copy and steps, as they are now. */
export function usePickup(tenantId: string | null | undefined, branch: string | null): { copy: Appointment[]; steps: PickupStep[] } {
  const [held, setHeld] = useState(NOTHING);
  useEffect(() => {
    if (!branch) return;
    let live = true;
    const read = async () => {
      const row = (await allRows()).find((r) => r.key === keyOf(tenantId ?? null, branch));
      if (live) setHeld(row ? { copy: row.copy, steps: row.steps } : NOTHING);
    };
    listeners.add(read);
    void read();
    return () => {
      live = false;
      listeners.delete(read);
    };
  }, [tenantId, branch]);
  return held;
}

/* ---------------------------------------------------------------- sending */

/** What an answer means for a step: `done` it is there, `wait` try later, `refused` it never will be. */
export function stepAnswer(e: unknown): 'done' | 'wait' | 'refused' {
  if (!(e instanceof ApiError) || e.status >= 500 || e.status === 401 || e.status === 403 || e.status === 408 || e.status === 429) return 'wait';
  // Its order, or an earlier step of it, has not reached the server yet.
  if (e.code === 'earlier_action_missing') return 'wait';
  // The same action id is saved already: the tap's first send, whose answer was lost. The id is the tap's own, so a row of it — under other
  // words, or another login — is that tap. The server's own word for which is in the body (`code`), beside its `error`.
  const why = (e.body as { code?: string } | undefined)?.code;
  if (why === 'action_changed' || why === 'action_of_another') return 'done';
  return e.code ? 'refused' : 'wait';
}

/** No answer at all, or none for any order: nothing more is tried this round. Else only that order's later steps wait. */
const nothingGoes = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 401 || e.status === 429;

async function post(step: PickupStep, device: string): Promise<void> {
  const keys = { actionId: step.actionId, takenAt: step.takenAt };
  if (step.kind === 'handover') {
    const handOver = (asTill: boolean) => api.handOver(step.saleId, { handedOver: step.body.handedOver !== false, ...keys, ...(asTill ? { offline: { deviceKey: device } } : {}) });
    try {
      await handOver(step.offline === true);
    } catch (e) {
      /*
       * Jira GRW-809 — not found one way, asked the other (the server keeps nothing of a refusal): a device that is no till of the branch
       * hands over as online, and an order still known by the id its till made for it is found as a till's.
       */
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      await handOver(step.offline !== true);
    }
    return;
  }
  await api.pickupStep({ ...step.body, ...keys, offline: { deviceKey: device, takenAt: step.takenAt, ...(step.soldBy ? { soldBy: step.soldBy } : {}), ...(step.slips?.length ? { slips: step.slips } : {}) } });
}

let sending = false;
/** Every waiting step of this sign-in's branches, per branch in the order taken. Never throws. */
export async function syncPickups(who: { tenantId: string | null; heldTo: string | null }): Promise<void> {
  if (sending) return;
  sending = true;
  let went = false;
  const send = async () => {
    const mine = (await allRows()).filter((r) => r.tenantId === who.tenantId && (who.heldTo === null || r.branch === who.heldTo) && r.steps.some((s) => s.state === 'waiting'));
    // Every signed-in page looks here, and one with nothing to send must not make a till's id: a copied session would share it (GRW-799).
    const device = mine.length > 0 ? deviceKey() : null;
    if (!device) return;
    for (const row of mine) {
      // Orders with a step still to go: their later steps keep behind it.
      const behind = new Set<string>();
      for (const step of row.steps) {
        if (step.state !== 'waiting' || behind.has(step.saleId)) continue;
        const drop = () => {
          went = true;
          return change(row.tenantId, row.branch, (r) => void (r.steps = r.steps.filter((s) => s.actionId !== step.actionId)));
        };
        try {
          await post(step, device);
          await drop();
        } catch (e) {
          const answer = stepAnswer(e);
          if (answer === 'wait') {
            if (nothingGoes(e)) break;
            behind.add(step.saleId);
            continue;
          }
          if (answer === 'done') {
            await drop();
            continue;
          }
          const reason = (e as ApiError).message.slice(0, 300) || 'refused';
          // A handover carries no money, so nothing goes to Needs checking: the queue says it was not saved, until closed.
          if (step.kind === 'handover') {
            await change(row.tenantId, row.branch, (r) => void r.steps.forEach((s) => s.actionId === step.actionId && Object.assign(s, { state: 'refused', reason })));
            continue;
          }
          // Money that could not be saved goes to Needs checking, whole.
          const given = await api
            .offlineNotSaved({
              key: step.actionId, location: row.branch, deviceKey: device, reason, takenAt: step.takenAt,
              ...(step.takenBy ? { takenBy: step.takenBy } : {}), ...(step.token ? { token: step.token } : {}),
              ...(step.totalMinor !== undefined ? { totalMinor: step.totalMinor } : {}), bill: { pickup: step.kind, ...step.body },
            })
            .then((r) => r?.kept === true, () => false);
          if (given) await drop();
          else await change(row.tenantId, row.branch, (r) => void r.steps.forEach((s) => s.actionId === step.actionId && Object.assign(s, { state: 'refused', reason })));
        }
      }
    }
  };
  try {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (locks) await locks.request('growza-pickup-send', { ifAvailable: true }, async (lock) => (lock ? send() : undefined));
    else await send();
  } catch {
    // The next round goes on.
  } finally {
    sending = false;
    // The queue reads the server again, which now has them.
    if (went && typeof window !== 'undefined') window.dispatchEvent(new Event(KEPT_SENT_EVENT));
  }
}
