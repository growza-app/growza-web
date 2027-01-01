import type { useTranslations } from 'next-intl';

/**
 * QA, 2026-12-29 — words Growza wrote and the bill keeps as words: the service charge's name, and the reason picked when a dish is
 * taken off, kept in the language of whoever picked it. They are said in the reader's language; anything typed stays as typed.
 */
type OffReason = 'changed_mind' | 'wrong_dish' | 'too_late' | 'not_good';
type Words = ReturnType<typeof useTranslations<'posTables'>>;

/** `posTables.offReasons`, both languages (a test holds the two together: the messages are not loaded for both at once). */
const OFF_REASON: Record<string, OffReason> = {
  'Guest changed mind': 'changed_mind',
  'मेहमान ने मन बदला': 'changed_mind',
  'Wrong dish': 'wrong_dish',
  'गलत डिश': 'wrong_dish',
  'Took too long': 'too_late',
  'बहुत देर हुई': 'too_late',
  'Not good': 'not_good',
  'अच्छी नहीं थी': 'not_good',
  // Jira GRW-807 (blind QA) — the chips' own keys, as a till or a script may send them.
  changed_mind: 'changed_mind',
  wrong_dish: 'wrong_dish',
  too_late: 'too_late',
  not_good: 'not_good',
};

/** `t` is `posTables`. */
export function reasonWords(reason: string, t: Words): string {
  const key = OFF_REASON[reason.trim()];
  return key ? t(`offReasons.${key}`) : reason;
}

/** `t` is `posTables`. The API names it "Service charge (5%)". */
export function chargeName(name: string, t: Words): string {
  const rate = /^Service charge \(([\d.]+)%\)$/.exec(name)?.[1];
  return rate ? t('serviceChargeOnBill', { rate }) : name;
}
