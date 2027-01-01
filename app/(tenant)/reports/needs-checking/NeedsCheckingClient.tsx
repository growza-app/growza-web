'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { FlagToCheck, NeedsChecking } from '../../lib/api-types';
import { useBranch } from '../../components/BranchProvider';
import { useAreas, useSession } from '../../components/SessionProvider';
import { useKeptSent } from '../../lib/use-kept-sent';
import { RemoveBillDialog } from '../../components/RemoveBillDialog';
import { formatMoney } from '../../lib/format';
import { deviceKey, list as keptHere, removeRefused } from '../../lib/offline-bills';
import { isHeld } from '../../lib/offline-sender';
import { useOnline } from '../../lib/offline-till';
import { NeedsCheckingList } from './NeedsCheckingList';

export function NeedsCheckingClient() {
  const t = useTranslations('needsChecking');
  const session = useSession();
  const areas = useAreas();
  const branches = useBranch();
  const branch = branches.multi ? (branches.choice ?? null) : null;
  const [data, setData] = useState<NeedsChecking | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notMarked, setNotMarked] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState<keyof NeedsChecking['more'] | null>(null);
  const [removing, setRemoving] = useState<{ bill: NeedsChecking['notSaved'][number]; busy: boolean; error: string | null } | null>(null);
  const online = useOnline();
  const locale = useLocale();
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!branches.ready) return;
    const mine = ++seq.current;
    setFailed(false);
    try {
      const res = await api.needsChecking(branch);
      if (mine === seq.current) setData(res);
    } catch {
      if (mine === seq.current) setFailed(true);
    }
  }, [branches.ready, branch]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  useKeptSent(() => void load());

  const more = async (list: keyof NeedsChecking['more']) => {
    const after = data?.more[list];
    if (!after || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(list);
    setNotMarked(null);
    try {
      const page = await api.needsChecking(branch, { [list]: after });
      // Read again from the start meanwhile: this page is of the list before.
      if (mine === seq.current) setData((now) => now && { count: page.count, bills: [...now.bills, ...page.bills], notSaved: [...now.notSaved, ...page.notSaved], removed: [...(now.removed ?? []), ...(page.removed ?? [])], checked: [...(now.checked ?? []), ...(page.checked ?? [])], more: { ...now.more, [list]: page.more[list] }, ...(now.byHand ? { byHand: now.byHand } : {}) });
    } catch {
      if (mine === seq.current) setNotMarked(t('loadError'));
    } finally {
      setLoadingMore(null);
    }
  };

  const markThen = async (id: string, done: (now: NeedsChecking, by: Pick<FlagToCheck, 'checkedAt' | 'checkedBy'>) => NeedsChecking, date?: 'today') => {
    if (busy.has(id)) return;
    setBusy((now) => new Set(now).add(id));
    setNotMarked(null);
    try {
      const by = await api.checkFlag(id, date);
      setData((now) => now && done(now, by));
      // Jira GRW-802 — a bill that waited for its date has its number now: the list says it.
      if (by.billNo) void load();
    } catch (e) {
      setNotMarked(e instanceof ApiError && e.status < 500 ? e.message : t('markFailed'));
    } finally {
      setBusy((now) => new Set([...now].filter((x) => x !== id)));
    }
  };
  // The card stays until the list is read again, saying who marked it: it may have been somebody else, a moment before.
  const mark = (flag: FlagToCheck, date?: 'today') =>
    markThen(flag.id, (now, { checkedAt, checkedBy }) => ({ ...now, bills: now.bills.map((b) => ({ ...b, flags: b.flags.map((f) => (f.id === flag.id ? { ...f, checkedAt, checkedBy } : f)) })) }), date);
  // Jira GRW-806 (AC-4) — the owner's choice of a second payment: given back, or kept as the guest's advance. The list is read again.
  const decide = async (id: string, decision: 'refund' | 'advance') => {
    if (busy.has(id)) return;
    setBusy((now) => new Set(now).add(id));
    setNotMarked(null);
    try {
      await api.decidePaidTwice(id, decision);
      void load();
    } catch (e) {
      setNotMarked(e instanceof ApiError && e.status < 500 ? e.message : t('markFailed'));
    } finally {
      setBusy((now) => new Set([...now].filter((x) => x !== id)));
    }
  };
  const seen = (bill: NeedsChecking['notSaved'][number]) =>
    markThen(bill.id, (now) => ({ ...now, count: Math.max(0, now.count - 1), notSaved: now.notSaved.filter((b) => b.id !== bill.id) }));

  const remove = async (bill: NeedsChecking['notSaved'][number], reason: string) => {
    setRemoving({ bill, busy: true, error: null });
    setNotMarked(null);
    try {
      const done = await api.removeUnsavedBill(bill.key, { reason, deviceKey: deviceKey() });
      if (typeof done?.removedAt !== 'string') throw new Error('Not our answer');
      setRemoving(null);
      setData((now) => now && { ...now, count: Math.max(0, now.count - 1), notSaved: now.notSaved.filter((b) => b.id !== bill.id) });
      // The till it waits on may be this very device. Only the bill that was removed goes from it.
      const here = (await keptHere()).bills.find((b) => b.id === bill.key);
      if (here && isHeld(here, done.was)) void removeRefused(bill.key);
      void load();
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'already_saved' || e.status === 404)) {
        setRemoving(null);
        setNotMarked(e.status === 404 ? e.message : t('remove.saved'));
        void load();
      } else setRemoving({ bill, busy: false, error: e instanceof ApiError && e.status < 500 ? e.message : t('remove.failed') });
    }
  };

  if (failed) {
    return (
      <div className="ord-state" role="alert">
        <p>{t('loadError')}</p>
        <button type="button" className="btn nc-btn" onClick={() => void load()}>
          {t('retry')}
        </button>
      </div>
    );
  }
  if (data === null) {
    return (
      <ul className="srp-list" aria-busy="true" aria-label={t('loading')}>
        {[0, 1, 2].map((i) => (
          <li key={i} className="srp-card srp-skeleton" />
        ))}
      </ul>
    );
  }
  return (
    <div className="nc">
      {notMarked ? (
        <p className="nc-error" role="alert">
          {notMarked}
        </p>
      ) : null}
      <NeedsCheckingList data={data} timezone={session?.timezone ?? 'Asia/Kolkata'} several={branches.multi && branch === null} shop={areas.shop} busy={busy} onMark={(f, date) => void mark(f, date)} onSeen={(b) => void seen(b)} loadingMore={loadingMore} onMore={(list) => void more(list)} onRemove={(bill) => setRemoving({ bill, busy: false, error: null })} isOwner={session?.role === 'owner'} onDecide={(id, decision) => void decide(id, decision)} />
      {removing ? (
        <RemoveBillDialog
          token={removing.bill.token}
          amount={removing.bill.totalMinor === null ? t('amountUnknown') : formatMoney(removing.bill.totalMinor, 'INR', locale)}
          detail={t('remove.detail')}
          online={online}
          busy={removing.busy}
          error={removing.error}
          onRemove={(reason) => void remove(removing.bill, reason)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  );
}
