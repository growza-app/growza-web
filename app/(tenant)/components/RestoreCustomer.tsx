'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, ApiError, reasonOr } from '../lib/api';
import type { RefusedNumber } from '../lib/deleted-customer';
import { useNouns } from '../lib/use-nouns';

/** "Restore customer", inside the refusal it answers (`shown` is the error on screen now). See `deletedCustomer`.
 *  `finishes`: going on after it takes the payment, so the button says that too. */
export function RestoreCustomer({ refused, shown, finishes = false }: { refused: RefusedNumber | null; shown: string | null; finishes?: boolean }) {
  const t = useTranslations('deletedCustomer');
  const { customer } = useNouns();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Review, 2026-12-29 — the refusal still on screen. One that went while they were being restored is not carried on with.
  const open = useRef<RefusedNumber | null>(null);
  useEffect(() => {
    open.current = refused;
    return () => {
      open.current = null;
    };
  }, [refused]);
  if (!refused || refused.message !== shown) return null;

  const restore = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await api.restoreCustomer(refused.customerId).catch((e: unknown) => {
        // 404: another desk has restored them, or their 7 days are over and the number is free. Either way it can be used now.
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      });
      if (open.current === refused) refused.again();
    } catch (e) {
      setFailed(reasonOr(e, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn btn-ghost pf-restore" onClick={() => void restore()} disabled={busy} aria-busy={busy}>
        {busy ? t('restoring') : t(finishes ? 'restoreAndFinish' : 'restore', { customer })}
      </button>
      {failed ? <span className="pf-restore-failed">{failed}</span> : null}
    </>
  );
}
