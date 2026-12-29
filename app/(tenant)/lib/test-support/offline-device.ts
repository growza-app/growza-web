import { vi } from 'vitest';
import type { NewBill } from '../offline-bill-check';
import { FakeIdb, FakeStorage } from './fake-idb';

/** Jira GRW-796 — one device for a test: its IndexedDB and `localStorage`, and a page with the events the till listens to. */
export function offlineDevice() {
  const idb = new FakeIdb();
  const storage = new FakeStorage();
  const window = Object.assign(new EventTarget(), { localStorage: storage });
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  return { idb, storage, window, document };
}

/** A bill of one or more plain lines, paid in cash. */
export function aBill(id: string, more: Partial<NewBill> & { branch?: string; takenAt?: string } = {}): NewBill {
  const branch = more.branch ?? 'mg';
  const takenAt = more.takenAt ?? '2026-12-29T10:00:00.000Z';
  return {
    id, tenantId: 'biz', branch, letter: 'A', day: '2026-12-29', takenAt,
    lines: [{ productId: 'bat', name: 'Cricket Bat', qty: 2, listMinor: 24_000, paidMinor: 24_000 }],
    discountMinor: 0, offers: { offMinor: 0 }, gst: { onTop: false, taxMinor: 0, quoted: false }, totalMinor: 24_000,
    payments: [{ mode: 'cash', amountMinor: 24_000 }],
    customer: { name: 'Meena Rao', phone: '+919845311101' },
    bodyFor: (tokenNo) => ({ idempotencyKey: id, location: branch, customerName: 'Meena Rao', products: [{ productId: 'bat', qty: 2, paidMinor: 24_000 }], offline: { deviceKey: 'dev', tokenNo, takenAt } }),
    ...more,
  };
}

/** A bill as the till before this store kept it, in one list under one key. */
export const anOldBill = (id: string, n: number, more: Record<string, unknown> = {}) => {
  const takenAt = `2026-12-29T10:${String(n).padStart(2, '0')}:00.000Z`;
  return {
    id, branch: 'mg', token: `A${String(n).padStart(2, '0')}`, takenAt, totalMinor: 1_000 * n, state: 'waiting',
    body: { idempotencyKey: id, location: 'mg', offline: { deviceKey: 'dev', tokenNo: n, takenAt } },
    ...more,
  };
};
