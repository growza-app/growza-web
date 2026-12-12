'use client';

import { useLocale, useTranslations } from 'next-intl';
import { batchDate } from '../products/expiry-words';
import { blankDate, dateRead, type DateDraft } from '../lib/receive-dates';
import { MAX_DATES_PER_LINE } from '@growza-app/shared';
import { IconTrash } from './icons';

/**
 * Jira GRW-783 — "Expires on" and "Batch" for stock that came in, on a product with "Has an expiry date": one row to start, and
 * "+ another date" when the packs carry more than one (then each row says how many). The date is typed as the pack writes it and
 * said back under the box ("31 Jan 2027"), so "01/27" is seen to mean the last day of January before it is saved. Used by the
 * "Stock came in" sheet (and an order received) and the product sheet's "Received" — one way to ask, everywhere.
 */
export function ReceiveDates({
  dates,
  onChange,
  who,
  bad,
}: {
  dates: readonly DateDraft[];
  onChange: (next: DateDraft[]) => void;
  who: string;
  bad?: boolean;
}) {
  const t = useTranslations('buying.dates');
  const locale = useLocale();
  const several = dates.length > 1;
  const patch = (key: string, p: Partial<DateDraft>) => onChange(dates.map((d) => (d.key === key ? { ...d, ...p } : d)));
  return (
    <div className="rcv-dates" role="group" aria-label={`${who} · ${t('title')}`}>
      <ul className="exp-rows">
        {dates.map((d, j) => {
          const read = dateRead(d.expires);
          const n = j + 1;
          return (
            <li key={d.key} className={`exp-row${several ? '' : ' is-one'}${bad ? ' is-bad' : ''}`}>
              <label className="exp-field exp-field-date">
                <span>{t('expiresOn')}</span>
                <input
                  className="prd-input"
                  inputMode="text"
                  autoComplete="off"
                  maxLength={40}
                  value={d.expires}
                  placeholder={t('expiresPh')}
                  aria-label={`${who} · ${t('expiresOn')}${several ? ` ${n}` : ''}`}
                  aria-invalid={d.expires.trim() !== '' && read === null ? true : undefined}
                  onChange={(e) => patch(d.key, { expires: e.target.value })}
                />
                <span className="ks-hint rcv-echo" aria-live="polite">
                  {d.expires.trim() === '' ? t('hint') : read ? t('reads', { date: batchDate(read, locale) }) : t('badDate')}
                </span>
              </label>
              <label className="exp-field exp-field-batch">
                <span>{t('batch')}</span>
                <input
                  className="prd-input"
                  autoComplete="off"
                  maxLength={40}
                  value={d.batch}
                  aria-label={`${who} · ${t('batch')}${several ? ` ${n}` : ''}`}
                  onChange={(e) => patch(d.key, { batch: e.target.value })}
                />
              </label>
              {several ? (
                <>
                  <label className="exp-field exp-field-qty">
                    <span>{t('howMany')}</span>
                    <input
                      className="prd-input"
                      inputMode="numeric"
                      maxLength={7}
                      value={d.qty}
                      placeholder="0"
                      aria-label={`${who} · ${t('howManyOf', { n })}`}
                      onChange={(e) => patch(d.key, { qty: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost exp-remove"
                    aria-label={t('remove', { n })}
                    onClick={() => onChange(dates.filter((x) => x.key !== d.key))}
                  >
                    <IconTrash />
                  </button>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {dates.length < MAX_DATES_PER_LINE ? (
        <button type="button" className="btn btn-ghost exp-add" onClick={() => onChange([...dates, blankDate()])}>
          {t('another')}
        </button>
      ) : null}
    </div>
  );
}
