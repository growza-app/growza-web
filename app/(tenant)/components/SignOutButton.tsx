'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { formatMoney } from '../lib/api';
import { nounInSentence, pickNoun } from '../lib/nouns';
import { useLabels } from './LabelsProvider';
import { ofBusiness } from '../lib/offline-bill-check';
import { sendOfflineOrders, useHeldTill, useOnline } from '../lib/offline-till';
import { signOut } from '../lib/sign-out';
import { ConfirmDialog } from './ConfirmDialog';
import { useSession } from './SessionProvider';

/**
 * Jira GRW-66 · GRW-160 — the sign-out control, styled by whoever renders it.
 *
 * `className` and `children` are the caller's, because the three places this
 * appears look nothing alike: a Settings row, a sidebar footer link, a row on
 * the mobile More menu. What they share is the behaviour, which is the part
 * worth having once.
 */
export function SignOutButton({
  className,
  children,
  busyChildren,
}: {
  className?: string;
  children: ReactNode;
  /** Shown while the request is in flight, when the caller has room to say so. */
  busyChildren?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const t = useTranslations('tillPerson');
  // Review of GRW-803 (C7) — "this shop", "this salon": the business's own word, as Check-in says it.
  const locale = useLocale();
  const tn = useTranslations('nouns');
  const labels = useLabels();
  const businessWord = pickNoun(locale, nounInSentence(labels.business ?? 'Business'), tn('business'));
  const session = useSession();
  const online = useOnline();
  const till = useHeldTill();
  const who = { tenantId: session?.tenantId ?? null, userId: session?.userId ?? null, branches: session?.branches?.map((b) => b.id) ?? [], heldTo: session?.heldTo ?? null };
  // Jira GRW-803 (FR-4) — bills of this business that wait on this phone: said before the sign-out, with what they come to.
  const waits = till.bills.filter((b) => b.state === 'waiting' && !b.sealed && ofBusiness(b, who));
  const leave = async () => {
    if (busy) return;
    setAsking(false);
    setBusy(true);
    // Stays true: the page is about to be replaced, and re-enabling the
    // button in between would offer a second click that does nothing.
    await signOut();
  };

  return (
    <>
      <button
        className={className}
        type="button"
        disabled={busy}
        onClick={() => {
          if (busy) return;
          if (waits.length > 0) setAsking(true);
          else void leave();
        }}
      >
        {busy && busyChildren ? busyChildren : children}
      </button>
      {asking ? (
        <ConfirmDialog
          title={t('signOutTitle')}
          body={t('signOutBody', { n: waits.length, total: formatMoney(String(waits.reduce((n, b) => n + b.totalMinor, 0))), business: businessWord })}
          confirmLabel={t('signOutAnyway')}
          tone="danger"
          onConfirm={() => void leave()}
          onCancel={() => setAsking(false)}
        >
          <p className="so-wait">
            <button
              type="button"
              className="btn so-send"
              disabled={!online}
              onClick={() => {
                void sendOfflineOrders(who, true);
                setAsking(false);
              }}
            >
              {t('sendNow')}
            </button>
          </p>
          {!online ? <p className="tp-hint">{t('needsInternet')}</p> : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
