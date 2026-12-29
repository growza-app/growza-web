'use client';

import { useLocale, useTranslations } from 'next-intl';
import AppLink from '../../shared/AppLink';
import { formatMoney } from '../lib/format';
import { seenAt, type TillInLine, type WaitingOnTills } from '../lib/tills';
import { IconAlert } from './icons';
import { useMayOpen } from './SessionProvider';

const TILLS = '/settings/tills';
/** Why, and its words: one till, one with the day of its time, several. */
const AWAY = [
  ['last_online', 'silent', 'silentDay', 'silentMany'],
  ['not_today', 'notToday', 'notToday', 'notTodayMany'],
  ['not_said', 'notSaid', 'notSaidDay', 'notSaidMany'],
] as const;

/**
 * Jira GRW-799 (FR-4) — beside a day's figures: which bills they lack, and which till may hold more. One quiet line, and nothing at all when
 * no till waits. The API says it to an owner and a manager only.
 */
export function TillsLine({ waiting }: { waiting: WaitingOnTills | null | undefined }) {
  const t = useTranslations('tills');
  const locale = useLocale();
  const link = useMayOpen()(TILLS);
  if (!waiting) return null;
  const called = (x: TillInLine) => {
    const till = x.name ? t('named', { name: x.name, letter: x.letter }) : t('till', { letter: x.letter });
    return x.branch ? t('ofBranch', { till, branch: x.branch }) : till;
  };
  const holding = waiting.tills.filter((x) => x.count > 0);
  const said: string[] = [];
  const bills = { n: waiting.count, amount: formatMoney(waiting.amountMinor, 'INR', locale) };
  if (holding.length === 1) said.push(t('waiting', { till: called(holding[0]!), ...bills }));
  else if (holding.length > 1) said.push(t('waitingMany', { tills: holding.length, ...bills }));
  for (const [why, one, onDay, many] of AWAY) {
    const tills = waiting.tills.filter((x) => x.away === why);
    if (tills.length > 1) said.push(t(many, { tills: tills.length }));
    if (tills.length !== 1) continue;
    const { time, day } = seenAt(tills[0]!.since, tills[0]!.timezone, locale);
    said.push(t(day ? onDay : one, { till: called(tills[0]!), time, day: day ?? '' }));
  }
  if (said.length === 0) return null;
  const inside = (
    <>
      <span className="otb-icon" aria-hidden="true">
        <IconAlert />
      </span>
      <span className="nc-home-words">{said.join(' ')}</span>
    </>
  );
  return link ? (
    <AppLink className="nc-home tl-line" href={TILLS}>
      {inside}
      <span className="nc-home-go">{t('see')}</span>
    </AppLink>
  ) : (
    <p className="nc-home tl-line">{inside}</p>
  );
}
