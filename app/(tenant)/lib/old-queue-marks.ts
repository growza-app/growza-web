import { newAttemptKey } from '../../admin/lib/attempt-key';
import type { Appointment } from './api-types';
import { keepStep } from './pickup-store';

/**
 * Jira GRW-809 — once per device: a handover used to be written in this browser only (`growza.pos.queue.<branch>.<day>`). Today's marks at
 * this branch, on paid orders from before the server kept the handover, are sent to it once per branch; then this branch's keys go. Orders with no mark
 * keep the old rule, so a day's finished orders do not come back into the queue.
 */
const PREFIX = 'growza.pos.queue.';
export const movedKey = (branch: string): string => `${PREFIX}moved.v1.${branch}`;
/** The steps as first made, so a reload sends them under the same ids. Not under `PREFIX`: it must outlive the keys it was made from. */
const movingKey = (branch: string): string => `growza.pos.moving.${branch}`;

/** The marked orders the server is still to be told of. */
export function oldMarksToSend(raw: string | null, rows: readonly Appointment[]): string[] {
  let marks: Record<string, unknown>;
  try {
    marks = JSON.parse(raw ?? '{}') as Record<string, unknown>;
  } catch {
    return [];
  }
  if (!marks || typeof marks !== 'object') return [];
  const waiting = new Set(rows.filter((r) => !r.handoverKept && !r.paymentPending && !r.handedOverAt && r.status !== 'cancelled').map((r) => r.bookingGroupId ?? r.id));
  return Object.entries(marks).flatMap(([id, mark]) => (mark === 'completed' && waiting.has(id) ? [id] : []));
}

export async function moveOldQueueMarks(
  tenantId: string | null,
  branch: string,
  today: string,
  rows: readonly Appointment[],
  keep: typeof keepStep = keepStep,
): Promise<void> {
  try {
    const storage = window.localStorage;
    if (storage.getItem(movedKey(branch))) return;
    const raw = storage.getItem(`${PREFIX}${branch}.${today}`);
    const made = JSON.parse(storage.getItem(movingKey(branch)) ?? '{}') as Record<string, { actionId: string; takenAt: string }>;
    for (const saleId of oldMarksToSend(raw, rows)) made[saleId] ??= { actionId: newAttemptKey(), takenAt: new Date().toISOString() };
    storage.setItem(movingKey(branch), JSON.stringify(made));
    for (const [saleId, { actionId, takenAt }] of Object.entries(made)) {
      // Not kept: the marks stay, to be moved on another day's look.
      if (!(await keep({ actionId, takenAt, saleId, branch, tenantId, kind: 'handover', body: { handedOver: true } }))) return;
    }
    for (const key of Object.keys(storage)) if (key.startsWith(`${PREFIX}${branch}.`)) storage.removeItem(key);
    storage.removeItem(movingKey(branch));
    storage.setItem(movedKey(branch), '1');
  } catch {
    // Storage blocked: there are no marks to move.
  }
}
