'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useBranch } from '../components/BranchProvider';
import { useMayUse, useSession } from '../components/SessionProvider';
import { formatMoney, intlLocale } from '../lib/format';
import { list, watch } from '../lib/offline-bills';
import { ofBusiness } from '../lib/offline-bill-check';
import { readBookings, type BookingsCopy } from '../lib/till-copy';
import { clockWords, paidHere, visitsOf } from '../lib/till-bookings';

/**
 * Jira GRW-806 (FR-2, FR-3, FR-5) — today's bookings with no internet: the same day list, from what this phone kept, without what needs the
 * internet (move, cancel, message the guest). It says how old it is, in words, above the list. A booking whose money this phone took and has
 * not sent yet says so, in words and with an icon. "Take payment" opens the till on the booking, as online.
 */
export function OfflineDayList({ timezone }: { timezone: string }) {
  const t = useTranslations('tillBookings');
  const locale = useLocale();
  const session = useSession();
  const branch = useBranch();
  const mayPay = useMayUse('visit.recordPayment');
  const at = branch.ready ? (session?.heldTo ?? branch.choice ?? branch.one ?? null) : null;
  const [copy, setCopy] = useState<BookingsCopy | null | undefined>(undefined);
  const [paid, setPaid] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!at) return;
    let gone = false;
    const read = () => {
      void readBookings(at)
        .then((c) => !gone && setCopy(c))
        .catch(() => !gone && setCopy(null));
      void list()
        .then(({ bills }) => {
          const ours = bills.filter((b) => b.state === 'waiting' && ofBusiness(b, { tenantId: session?.tenantId ?? null, branches: [at] }));
          if (!gone) setPaid(paidHere(ours));
        })
        .catch(() => undefined);
    };
    read();
    // A payment sent meanwhile, or taken in another tab: the list says it at once. And past midnight the list is gone (BR-5).
    watch(() => read());
    const minute = window.setInterval(read, 60_000);
    return () => {
      gone = true;
      window.clearInterval(minute);
    };
  }, [at, session?.tenantId]);

  const clock = new Intl.DateTimeFormat(intlLocale(locale), { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: timezone });
  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const title = t('title');

  if (copy === undefined) return <section className="tb" aria-busy="true" aria-label={title} />;
  if (copy === null) {
    return (
      <section className="tb" aria-labelledby="tb-title">
        <h1 id="tb-title" className="tb-title">{title}</h1>
        <p className="tb-asof" role="status">{t('noCopy')}</p>
      </section>
    );
  }
  const visits = visitsOf(copy.bookings);
  return (
    <section className="tb" aria-labelledby="tb-title">
      <h1 id="tb-title" className="tb-title">{title}</h1>
      {/* FR-3 — "Bookings as of 11:55 am. New ones may be missing." */}
      <p className="tb-asof" role="status">
        <svg className="tb-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{t('asOf', { time: clockWords(copy.at, locale, timezone) })}</span>
      </p>
      {visits.length === 0 ? (
        <p className="tb-none">{t('none')}</p>
      ) : (
        <ul className="tb-list">
          {visits.map((v) => {
            const waiting = paid.has(v.id);
            const open = v.status === 'confirmed' && !waiting;
            return (
              <li key={v.key} className={`tb-row${open ? '' : ' is-closed'}`}>
                <div className="tb-when">
                  <span className="tb-time">{clock.format(new Date(v.startAt))}</span>
                </div>
                <div className="tb-what">
                  <p className="tb-guest">{v.guest?.trim() || t('guest')}</p>
                  <p className="tb-services">{v.services.map((s) => s.name).join(', ')}</p>
                  <p className="tb-meta">
                    {[v.stylist ? t('with', { name: v.stylist }) : null, money(v.totalMinor), waiting ? null : t(`state.${v.status}`)].filter(Boolean).join(' · ')}
                  </p>
                  {/* FR-5 — text and an icon, never colour alone. */}
                  {waiting ? (
                    <p className="tb-paid-here">
                      <svg className="tb-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                        <path d="M4 12.5 9 17.5 20 6.5M17 17h4v4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>{t('paidHere')}</span>
                    </p>
                  ) : null}
                </div>
                {open && mayPay ? (
                  <a className="btn tb-pay" href={`/appointments/new?purpose=payment&visit=${encodeURIComponent(v.id)}&on=${copy.day}`}>
                    {t('takePayment')}
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
