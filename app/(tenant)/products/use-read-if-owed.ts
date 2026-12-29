'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Blind QA, 29 Dec 2026 — the answer of a delete was lost and the person closed the question instead of trying again: the deleted product
 * stayed on the list, also with the connection back. `read` (which does nothing when no read is owed) runs when the last question closes
 * and when the browser says the connection is back; never while a question is open (`closed` false), so nothing moves under a yes.
 * One that is asked for while the screen is `busy` is kept, and done after. `itself`: no tap asked for it, so it may wait for a field that
 * is being typed in; a tap reads at once (an iPhone leaves the focus in the field when a button is tapped).
 * The answer is for a caller that learns of a lost delete at another moment, and for "Try again".
 */
export function useReadIfOwed(closed: boolean, busy: boolean, read: (itself: boolean) => void): RefObject<(itself?: boolean) => void> {
  const latest = useRef<(itself?: boolean) => void>(() => {});
  const kept = useRef<{ itself: boolean } | null>(null);
  latest.current = (itself = false) => {
    kept.current = busy ? { itself: itself && kept.current?.itself !== false } : null;
    if (closed && !busy) read(itself);
  };
  useEffect(() => {
    const back = () => latest.current(true);
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);
  useEffect(() => latest.current(), [closed]);
  useEffect(() => {
    if (kept.current) latest.current(kept.current.itself);
  }, [busy]);
  return latest;
}
