/**
 * Owner, 2026-12-01 — the one line a shop prints at the foot of every bill about returns: on the WhatsApp bill and on
 * the printed one. One setting for the whole business, off until the owner picks a rule.
 *
 * Kept as the CHOICE, not as words: the bill is read in the reader's language, so "exchange within 7 days" is stored
 * as `{ kind: 'exchange', days: 7 }` and written out here. Only the owner's own words are stored as words.
 */
export type ReturnLineKind = 'off' | 'exchange' | 'exchange_return' | 'none' | 'own';

export interface ReturnLine {
  kind: ReturnLineKind;
  /** 1–90, for `exchange` and `exchange_return`. */
  days?: number | null;
  /** Up to 80 characters, for `own`. */
  text?: string | null;
}

export const RETURN_DAYS_MIN = 1;
export const RETURN_DAYS_MAX = 90;
export const RETURN_TEXT_MAX = 80;

/** The line as the bill prints it, or null when there is none to print (off, or a choice missing its part). */
export function returnLineText(rl: ReturnLine | null | undefined, words: (key: 'exchange' | 'exchange_return' | 'none', days: number) => string): string | null {
  if (!rl) return null;
  switch (rl.kind) {
    case 'exchange':
    case 'exchange_return': {
      const days = Number(rl.days);
      return Number.isInteger(days) && days >= RETURN_DAYS_MIN && days <= RETURN_DAYS_MAX ? words(rl.kind, days) : null;
    }
    case 'none':
      return words('none', 0);
    case 'own': {
      const text = (rl.text ?? '').trim();
      return text ? text.slice(0, RETURN_TEXT_MAX) : null;
    }
    default:
      return null;
  }
}
