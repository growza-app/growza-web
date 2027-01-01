'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useSession } from '../../components/SessionProvider';
import { api, ApiError } from '../../lib/api';
import type { TillRow } from '../../lib/tills';
import { useKeptSent } from '../../lib/use-kept-sent';
import { NAME_MAX, nameOk, TillsList, useTillName } from './TillsList';

const NOTE_MAX = 200;
type Asking = { what: 'name' | 'lost' | 'reset'; till: TillRow; text: string };

export function TillsClient() {
  const t = useTranslations('tills');
  const session = useSession();
  const called = useTillName();
  const id = useId();
  const [tills, setTills] = useState<TillRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setTills((await api.tills()).tills);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void load(), [load]);
  useKeptSent(() => void load());

  const change = async (till: TillRow, to: Parameters<typeof api.changeTill>[1]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.changeTill(till.id, to);
      setAsking(null);
      await load();
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };
  const ask = (what: Asking['what'], till: TillRow) => {
    setError(null);
    setAsking({ what, till, text: what === 'name' ? (till.name ?? '') : '' });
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
  if (tills === null) {
    return (
      <ul className="srp-list" aria-busy="true" aria-label={t('loading')}>
        {[0, 1].map((i) => (
          <li key={i} className="srp-card srp-skeleton" />
        ))}
      </ul>
    );
  }
  const naming = asking?.what === 'name';
  const text = asking?.text.trim() ?? '';
  return (
    <div className="nc">
      <p className="srp-hint">{t('intro')}</p>
      {error && !asking ? (
        <p className="nc-error" role="alert">
          {error}
        </p>
      ) : null}
      <TillsList
        tills={tills}
        several={new Set(tills.map((x) => x.locationId)).size > 1}
        owner={session?.role == null || session.role === 'owner'}
        onRename={(x) => ask('name', x)}
        onLost={(x) => ask('lost', x)}
        onFound={(x) => void change(x, { lost: false })}
        onReset={(x) => ask('reset', x)}
      />
      {asking?.what === 'reset' ? (
        <ConfirmDialog
          title={t('resetTitle', { till: called(asking.till) })}
          body={t('resetBody')}
          confirmLabel={t('resetConfirm')}
          cancelLabel={t('cancel')}
          // Blind QA re-test (Q2) — it opens on Cancel: Enter must not start the check again.
          tone="danger"
          busy={busy}
          error={error}
          onConfirm={() => void change(asking.till, { resetCheck: true })}
          onCancel={() => setAsking(null)}
        />
      ) : asking ? (
        <ConfirmDialog
          title={t(naming ? 'renameTitle' : 'lostTitle', { till: called(asking.till) })}
          body={t(naming ? 'renameBody' : 'lostBody')}
          confirmLabel={t(naming ? 'save' : 'markLost')}
          cancelLabel={t('cancel')}
          busy={busy}
          held={naming && !nameOk(asking.text)}
          error={error}
          onConfirm={() => void change(asking.till, naming ? { name: text || null } : { lost: true, ...(text ? { note: text } : {}) })}
          onCancel={() => setAsking(null)}
        >
          <div className="nc-reason">
            <label htmlFor={id}>{t(naming ? 'nameLabel' : 'noteLabel')}</label>
            {naming ? (
              <input id={id} type="text" maxLength={NAME_MAX} value={asking.text} disabled={busy} aria-describedby={`${id}-hint`} onChange={(e) => setAsking({ ...asking, text: e.target.value })} />
            ) : (
              <textarea id={id} rows={3} maxLength={NOTE_MAX} value={asking.text} disabled={busy} aria-describedby={`${id}-hint`} onChange={(e) => setAsking({ ...asking, text: e.target.value })} />
            )}
            <p id={`${id}-hint`} className="srp-hint">
              {t(naming ? 'nameHint' : 'noteHint')}
            </p>
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
