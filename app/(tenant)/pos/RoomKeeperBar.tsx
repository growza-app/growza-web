'use client';

import { useTranslations } from 'next-intl';
import { waitingBy } from '../lib/room-keeper';
import { declineRoom, takeRoom, type RoomView } from '../lib/room-store';

/**
 * Jira GRW-807 — above the room, in words: "Run the tables from this till?" after 20 s with no internet (FR-4, the counter, a manager or
 * the owner only); "Tables are run from the counter until the internet is back" on every other device (FR-5); and, on the till that runs
 * the room, how many tables still have changes to send (FR-7). Re-review R1 — and to whoever is signed in, how many changes wait on this
 * till and whose they are: the next person on the till sends them, each as who took it.
 */
export function RoomKeeperBar({ branch, room }: { branch: string; room: RoomView | null }) {
  const t = useTranslations('posTables.room');
  if (!room) return null;
  const waiting = room.row.queue.filter((q) => q.state === 'waiting').length;
  const stopped = new Set(room.row.queue.filter((q) => q.state === 'stopped').map((q) => q.body.tableId)).size;
  const whose = waitingBy(room.row.queue);
  const waits =
    waiting > 0 ? (
      <>
        <p className="rk-whose">{t('waitsHere', { n: waiting, who: whose.map((w) => t('waitsOf', { name: w.name ?? t('someone'), n: w.n })).join(', ') })}</p>
        {/* Re-review 2 (C3) — this login may not send them: they wait, and the bar says who may. */}
        {room.mustSignIn ? <p className="rk-whose" role="alert">{t('mustSignIn', { n: waiting })}</p> : null}
      </>
    ) : null;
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
        {waits}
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
  if (stopped > 0 || waits) {
    return (
      <div className="rk-bar" role="status">
        {stopped > 0 ? <p>{t('stopped', { n: stopped })}</p> : null}
        {waits}
      </div>
    );
  }
  return null;
}
