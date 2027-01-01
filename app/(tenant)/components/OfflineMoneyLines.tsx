'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney, type Appointment } from '../lib/api';
import { paidAheadDay, prepaidOf, reopenedAt } from '../lib/paid-ahead';
import { IconCheck, IconRepeat } from './icons';

/**
 * Jira GRW-806 (review F2, F5) — on the booking sheet and the finished visit, in plain words with an icon, never by colour alone:
 * "Paid on 1 Jan: ₹1,200" for a leg paid for ahead (not charged again), and "Reopened by a payment taken offline. Was marked no-show by
 * Riya at 1:10 pm." for a booking an offline payment reopened. Nothing for any other booking.
 */
export function OfflineMoneyLines({ legs, timezone, className }: { legs: readonly Appointment[]; timezone: string; className: string }) {
  const t = useTranslations('chrome.sheet');
  const locale = useLocale();
  const prepaid = prepaidOf(legs);
  const reopened = legs.find((l) => l.reopenedFrom)?.reopenedFrom ?? null;
  return (
    <>
      {prepaid ? <PaidAheadLine prepaid={prepaid} timezone={timezone} className={className} /> : null}
      {reopened ? (
        <div className={`${className} bk-money-note`}>
          <IconRepeat />
          <span>
            {t('reopened', {
              status: reopened.status === 'no_show' ? 'no_show' : 'cancelled',
              who: reopened.byGuest ? 'guest' : reopened.by ? 'member' : 'none',
              by: reopened.by ?? '',
              time: reopened.at ? reopenedAt(reopened.at, locale, timezone, legs[0]?.startAt) : 'none',
            })}
          </span>
        </div>
      ) : null}
    </>
  );
}

/** "Paid on 1 Jan: ₹1,200", with its tick: the diary's row says it too. */
export function PaidAheadLine({ prepaid, timezone, className }: { prepaid: { minor: number; at: string }; timezone: string; className: string }) {
  const t = useTranslations('chrome.sheet');
  const locale = useLocale();
  return (
    <div className={`${className} bk-money-note`}>
      <IconCheck />
      <span>{t('paidAhead', { day: paidAheadDay(prepaid.at, locale, timezone), amount: formatMoney(String(prepaid.minor)) })}</span>
    </div>
  );
}
