import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Appointment } from './api-types';
import { movedKey, moveOldQueueMarks, oldMarksToSend } from './old-queue-marks';

/** Jira GRW-809 — the marks an older till kept in this browser are told to the server once, then let go. */
const row = (id: string, o: Partial<Appointment> = {}) => ({ id, status: 'completed', paymentPending: false, handedOverAt: null, ...o }) as unknown as Appointment;
const rows = [row('a'), row('unpaid', { paymentPending: true }), row('kept', { handoverKept: true }), row('done', { handedOverAt: 'x' })];
const marks = JSON.stringify({ a: 'completed', unpaid: 'completed', kept: 'completed', done: 'completed', gone: 'completed' });

beforeEach(() => {
  const held = new Map<string, string>();
  const storage = new Proxy(
    {
      getItem: (k: string) => held.get(k) ?? null,
      setItem: (k: string, v: string) => void held.set(k, v),
      removeItem: (k: string) => void held.delete(k),
    },
    { ownKeys: () => [...held.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );
  vi.stubGlobal('window', { localStorage: storage });
});

describe('the old marks', () => {
  it('only a paid, not handed over order from before the server kept it', () => {
    expect(oldMarksToSend(marks, rows)).toEqual(['a']);
    expect(oldMarksToSend('not json', rows)).toEqual([]);
  });

  it('are sent once, every queue key of the branch goes, and another day is not sent', async () => {
    window.localStorage.setItem('growza.pos.queue.b1.2027-01-02', marks);
    window.localStorage.setItem('growza.pos.queue.b1.2027-01-01', marks);
    const keep = vi.fn(async () => true);
    await moveOldQueueMarks('t1', 'b1', '2027-01-02', rows, keep);
    await moveOldQueueMarks('t1', 'b1', '2027-01-02', rows, keep);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('growza.pos.queue.b1.2027-01-01')).toBeNull();
    expect(window.localStorage.getItem(movedKey('b1'))).toBe('1');
  });

  it('R7 — another branch’s marks stay, and are sent when that branch is opened', async () => {
    window.localStorage.setItem('growza.pos.queue.b1.2027-01-02', marks);
    window.localStorage.setItem('growza.pos.queue.b2.2027-01-02', marks);
    const keep = vi.fn(async () => true);
    await moveOldQueueMarks('t1', 'b1', '2027-01-02', rows, keep);
    expect(window.localStorage.getItem('growza.pos.queue.b2.2027-01-02')).toBe(marks);
    await moveOldQueueMarks('t1', 'b2', '2027-01-02', rows, keep);
    expect(keep).toHaveBeenCalledTimes(2);
  });

  it('a step this device could not keep leaves the marks, and the next look uses the same id', async () => {
    window.localStorage.setItem('growza.pos.queue.b1.2027-01-02', marks);
    const ids: string[] = [];
    await moveOldQueueMarks('t1', 'b1', '2027-01-02', rows, async (s) => (ids.push(s.actionId), false));
    await moveOldQueueMarks('t1', 'b1', '2027-01-02', rows, async (s) => (ids.push(s.actionId), true));
    expect(ids[0]).toBe(ids[1]);
  });
});
