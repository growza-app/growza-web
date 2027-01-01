'use client';

import { useTranslations } from 'next-intl';
import { declineRoom, takeRoom, type RoomView } from '../lib/room-store';

/**
 * Jira GRW-807 — above the room, in words: "Run the tables from this till?" after 20 s with no internet (FR-4, the counter, a manager or
 * the owner only); "Tables are run from the counter until the internet is back" on every other device (FR-5); and, on the till that runs
 * the room, how many tables still have changes to send (FR-7).
 */
export function RoomKeeperBar({ branch, room }: { branch: string; room: RoomView | null }) {
  const t = useTranslations('posTables.room');
  if (!room) return null;
  const waiting = room.row.queue.filter((q) => q.state === 'waiting').length;
  const stopped = new Set(room.row.queue.filter((q) => q.state === 'stopped').map((q) => q.body.tableId)).size;
  if (room.askTakeover) {
    return (
      <div className="rk-bar" role="group" aria-labelledby="rk-ask">
        <p id="rk-ask" role="status">
          {t('ask')}
        </p>
        <button type="button" className="btn" onClick={() => void takeRoom(branch)}>
          {t('take')}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => void declineRoom(branch)}>
          {t('notHere')}
        </button>
      </div>
    );
  }
  if (room.row.keeping) {
    return (
      <div className="rk-bar" role="status">
        <p>{room.row.syncing ? t('sending', { n: room.toSend.size }) : room.row.offlineSince !== null ? t('keeping', { n: room.toSend.size }) : waiting > 0 ? t('sending', { n: room.toSend.size }) : t('keeping', { n: 0 })}</p>
      </div>
    );
  }
  if (room.lookOnly) {
    return (
      <div className="rk-bar is-look" role="status">
        <p>{t('lookOnly')}</p>
      </div>
    );
  }
  if (stopped > 0) {
    return (
      <div className="rk-bar" role="status">
        <p>{t('stopped', { n: stopped })}</p>
      </div>
    );
  }
  return null;
}
