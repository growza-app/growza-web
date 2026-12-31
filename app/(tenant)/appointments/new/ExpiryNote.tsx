'use client';

import { useLocale, useTranslations } from 'next-intl';
import { noteWords, type ExpiredNote } from '../../lib/till-expiry';

/**
 * Jira GRW-785 — the till's message under a line whose next unit would be past its date: "Only 3 in date — 2 expired on 2 Dec", in
 * red, plain words, the date (card, UI States: Refused). The owner and a manager see "Sell anyway" beside it, one tap for the line
 * (FR-03); the desk and staff see the message alone (BR-02). `name` is said first where the line itself is not beside it.
 */
/**
 * Jira GRW-804 (FR-3) — `offline`: a shop's till with no internet. A cashier, who may not sell it anyway, is told who can: "This batch expired
 * on 29 Dec. Ask the owner." (nothing of it left in date, and none of it on hold).
 */
export function ExpiryNote({ note, name, canSell, onSellAnyway, offline = false }: { note: ExpiredNote; name?: string; canSell: boolean; onSellAnyway: (note: ExpiredNote) => void; offline?: boolean }) {
  const t = useTranslations('payFlow.expiry');
  const locale = useLocale();
  // Only the words: "2 Dec" in the current year. Whether a unit is expired was the server's call, never this clock's.
  const words = noteWords(note, locale, String(new Date().getFullYear()));
  return (
    <p className="exp-till-note" role="alert">
      <span className="exp-till-words">
        {name ? <span className="exp-till-name">{name}: </span> : null}
        {offline && !canSell && note.held === 0 && note.expired > 0 && words.values.date ? t('askOwner', { date: words.values.date }) : t(words.key, words.values)}
      </span>
      {canSell ? (
        <button type="button" className="exp-till-anyway" onClick={() => onSellAnyway(note)}>
          {t('sellAnyway')}
        </button>
      ) : null}
    </p>
  );
}
