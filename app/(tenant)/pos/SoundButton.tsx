'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { setSoundOn, SOUND_EVENT, soundIsOn } from '../lib/pay-feedback';

/**
 * Retail QA, 25 Dec 2026 — the till's sound switch, beside Printer. A scan beeps and a paid bill chimes; a shop that wants
 * quiet turns both off here. Kept on this device, like the printer. The card still flies onto the bill with the sound off.
 */
export function SoundButton() {
  const t = useTranslations('pos');
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(soundIsOn());
    const follow = (e: Event) => setOn((e as CustomEvent<boolean>).detail !== false);
    window.addEventListener(SOUND_EVENT, follow);
    return () => window.removeEventListener(SOUND_EVENT, follow);
  }, []);
  return (
    // One name, its state in aria-pressed (code review: "Sound off, not pressed" was a double negative). The icon shows it.
    <button type="button" className="btn btn-ghost tp-open pos-sound" aria-pressed={on} title={on ? t('soundOnTip') : t('soundOffTip')} onClick={() => setSoundOn(!on)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4z" />
        {on ? (
          <>
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.5 5.5a9 9 0 0 1 0 13" />
          </>
        ) : (
          <>
            <path d="m16 9 5 6" />
            <path d="m21 9-5 6" />
          </>
        )}
      </svg>
      <span className="tp-open-label">{t('sound')}</span>
    </button>
  );
}
