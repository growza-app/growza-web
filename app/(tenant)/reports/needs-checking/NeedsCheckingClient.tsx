'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, ApiError } from '../../lib/api';
import type { FlagToCheck, NeedsChecking } from '../../lib/api-types';
import { useBranch } from '../../components/BranchProvider';
import { useAreas, useSession } from '../../components/SessionProvider';
import { useKeptSent } from '../../lib/use-kept-sent';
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

  const mark = async (flag: FlagToCheck) => {
    if (busy.has(flag.id)) return;
    setBusy((now) => new Set(now).add(flag.id));
    setNotMarked(null);
    try {
      const by = await api.checkFlag(flag.id);
      // The card stays until the list is read again, saying who marked it: it may have been somebody else, a moment before.
      setData((now) => now && { ...now, bills: now.bills.map((b) => ({ ...b, flags: b.flags.map((f) => (f.id === flag.id ? { ...f, ...by } : f)) })) });
    } catch (e) {
      setNotMarked(e instanceof ApiError && e.status < 500 ? e.message : t('markFailed'));
    } finally {
      setBusy((now) => new Set([...now].filter((id) => id !== flag.id)));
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
      <NeedsCheckingList data={data} timezone={session?.timezone ?? 'Asia/Kolkata'} several={branches.multi && branch === null} shop={areas.shop} busy={busy} onMark={(f) => void mark(f)} />
    </div>
  );
}
