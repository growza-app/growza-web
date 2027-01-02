'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';

/**
 * An in-page number pad, so a figure can be typed without the phone's own keyboard.
 *
 * Owner, 2026-10-09 — Record payment is redesigned for an owner who does not read well. The one thing everyone
 * reads is a number, and the one keyboard everyone can use is the ten-digit one every UPI app and Khatabook draw
 * on the page itself: twelve keys of 64px, not a 40-key QWERTY sliding up over half the screen. `Keys` is the pad
 * alone, shared by the total (`Keypad`) and the client's number (`ClientSheet`).
 */
export function Keys({ onDigit, onBackspace, onDone, onDot, doneDisabled = false }: { onDigit: (d: string) => void; onBackspace: () => void; onDone: () => void; /** Jira GRW-809 (Q9) — a figure with paise has a point. */ onDot?: () => void; doneDisabled?: boolean }) {
  const t = useTranslations('payFlow');
  return (
    <div className="pf-keys">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
        <button key={k} type="button" className="pf-key" onClick={() => onDigit(k)}>
          {k}
        </button>
      ))}
      {onDot ? (
        <>
          <button type="button" className="pf-key" aria-label={t('keypadPoint')} onClick={onDot}>
            .
          </button>
          <button type="button" className="pf-key" onClick={() => onDigit('0')}>
            0
          </button>
        </>
      ) : null}
      <button type="button" className="pf-key pf-key-quiet" aria-label={t('backspace')} onClick={onBackspace}>
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z" />
          <path d="m18 9-6 6M12 9l6 6" />
        </svg>
      </button>
      {onDot ? null : (
        <button type="button" className="pf-key" onClick={() => onDigit('0')}>
          0
        </button>
      )}
      <button type="button" className={`pf-key pf-key-go${onDot ? ' pf-key-wide' : ''}`} aria-label={t('keypadDone')} onClick={onDone} disabled={doneDisabled}>
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </button>
    </div>
  );
}

/** Physical keys for a desk with a keyboard attached: the same digits, Backspace, Enter. */
export function useTypedDigits(onDigit: (d: string) => void, onBackspace: () => void, onDone: () => void, active = true, onDot?: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // Not while a real field has focus (the name on the client sheet): that keyboard is its own.
      const at = document.activeElement;
      if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) return;
      if (/^[0-9]$/.test(e.key)) onDigit(e.key);
      else if (e.key === 'Backspace') onBackspace();
      else if (e.key === 'Enter') onDone();
      else if (e.key === '.' && onDot) onDot();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDigit, onBackspace, onDone, active, onDot]);
}

/** One more digit, or the same value when there is no room. A 0 alone is ₹0; the next digit takes its place, so no figure starts with one. */
export function pushDigit(value: string, digit: string, max: number, leadingZero = false): string {
  if (!leadingZero && value === '0') return digit;
  if (value.length >= max) return value;
  return value + digit;
}

/** A digit on a pad: it replaces a figure the pad was opened with (`filledIn`), and is added to one the person is typing. */
export function typeDigit(value: string, digit: string, max: number, filledIn: boolean): string {
  return pushDigit(filledIn ? '' : value, digit, max);
}

/** A digit on a pad that takes paise: two after the point, and no more. */
export function typePaise(value: string, digit: string, max: number, filledIn: boolean): string {
  const now = filledIn ? '' : value;
  const point = now.indexOf('.');
  if (point < 0) return typeDigit(value, digit, max, filledIn);
  return now.length - point > 2 ? now : now + digit;
}

/** The point: once, after a 0 where nothing was typed. */
export function typePoint(value: string, filledIn: boolean): string {
  const now = filledIn ? '' : value;
  return now.includes('.') ? now : `${now || '0'}.`;
}

/** The typed figure as read: grouped rupees, and the paise exactly as typed so far. */
export function figureText(value: string): string {
  const [rupees, paise] = value.split('.');
  return `${Number(rupees).toLocaleString('en-IN')}${paise === undefined ? '' : `.${paise}`}`;
}

/** The figure on the pad: ₹0 only when a 0 was typed. With nothing typed it is a dash, because Done then sets no price. */
export function Figure({ value }: { value: string }) {
  const t = useTranslations('payFlow');
  return (
    <output className={`pf-keypad-figure${value === '' ? ' is-empty' : ''}`} aria-live="polite">
      <span aria-hidden="true">₹</span>
      {value === '' ? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">{t('keypadEmpty')}</span>
        </>
      ) : (
        figureText(value)
      )}
    </output>
  );
}

/** The total, changed: a discount or a price of the owner's own. Rupees only — a counter takes no paise; an app's order (`paise`) has them. */
export function Keypad({
  title,
  value,
  hint,
  problem = null,
  onChange,
  onDone,
  onClose,
  paise = false,
}: {
  /** Jira GRW-809 (Q9) — an app's prices have paise. */
  paise?: boolean;
  title: string;
  /** Rupees as typed, '' for nothing yet. */
  value: string;
  /** Under the figure: the list price it started from. */
  hint: string | null;
  /** Why this figure cannot be taken, in place of the hint and read out: ✓ does nothing while it stands. */
  problem?: string | null;
  onChange: (next: string) => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('payFlow');
  const ref = useRef<HTMLDivElement>(null);
  // A dialog over the tiles: focus in, Tab kept inside, Escape closes. No field in it, so no keyboard can follow.
  useDialog(ref, { onClose, initialFocus: 'container' });
  /*
   * QA, 2026-12-29 — the pad opens on the price there now, and the first digit typed replaces it: ₹899, then 1, 0, 0 was
   * ₹8,99,100. Backspace first edits that price, as before; after any key the figure is the person's own.
   */
  const [filledIn, setFilledIn] = useState(value !== '');
  const change = (next: string) => {
    setFilledIn(false);
    onChange(next);
  };
  // Seven digits is ₹99,99,999 — more than any one bill.
  const digit = (d: string) => change(paise ? typePaise(value, d, 7, filledIn) : typeDigit(value, d, 7, filledIn));
  const dot = paise ? () => change(typePoint(value, filledIn)) : undefined;
  const backspace = () => change(value.slice(0, -1));
  useTypedDigits(digit, backspace, onDone, true, dot);

  // A tap on the dimmed area closes it, as every other sheet in the app does (`sheet-backdrop`).
  // A tap beside the card closes it and presses nothing underneath (owner, 2026-10-28).
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{title}</span>
          <button type="button" className="pf-keypad-clear" onClick={() => change('')}>
            {t('keypadClear')}
          </button>
        </div>
        <Figure value={value} />
        {problem ? (
          <p className="pf-keypad-hint is-problem" role="alert">
            {problem}
          </p>
        ) : hint ? (
          <p className="pf-keypad-hint">{hint}</p>
        ) : null}
        <Keys onDigit={digit} onBackspace={backspace} onDone={onDone} onDot={dot} />
      </div>
    </div>
  );
}
