'use client';

import { useEffect, useRef, useState } from 'react';

/** How long a delete question that changed under the person's finger takes no yes. */
export const READ_FIRST_MS = 1000;

/**
 * Blind QA, 29 Dec 2026 — "This product has changed. Look again before you delete." came with the new number, and a second tap 300 ms
 * later deleted with it: nobody can read that fast. After a refusal (`lookAgain`) the yes button is `held` until `words`, what the
 * question says, has stood still for a second. The sizes come a moment after the count, so each change of `words` starts it again;
 * the time does not run while the screen is `busy` reading. A question that is opened new (`fresh`) is not held.
 *
 * The button says so with `aria-disabled` and ignores the tap. Never `disabled`: that would drop the focus out of the dialog.
 */
export function useReadFirst(words: string, busy: boolean): { held: boolean; lookAgain: () => void; fresh: () => void } {
  const count = useRef(0);
  /** 0: not refused. Else which refusal this is, so the same words after a second refusal are held again. */
  const [refusal, setRefusal] = useState(0);
  const [read, setRead] = useState('');
  const asked = `${refusal} ${words}`;
  useEffect(() => {
    if (refusal === 0 || busy) return;
    const timer = setTimeout(() => setRead(asked), READ_FIRST_MS);
    return () => clearTimeout(timer);
  }, [asked, refusal, busy]);
  return {
    held: refusal !== 0 && read !== asked,
    lookAgain: () => {
      count.current += 1;
      setRefusal(count.current);
    },
    fresh: () => setRefusal(0),
  };
}
