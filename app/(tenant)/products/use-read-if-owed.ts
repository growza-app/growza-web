'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Blind QA, 29 Dec 2026 — the answer of a delete was lost and the person closed the question instead of trying again: the deleted product
 * stayed on the list, also with the connection back. `read` (which does nothing when no read is owed) runs when the last question closes
 * and when the browser says the connection is back; never while a question is open (`closed` false), so nothing moves under a yes.
 * One that is asked for while the screen is `busy` is kept, and done after.
 * The answer is for a caller that learns of a lost delete at another moment, and for "Try again".
 */
export function useReadIfOwed(closed: boolean, busy: boolean, read: () => void): RefObject<() => void> {
  const latest = useRef(read);
  const kept = useRef(false);
  latest.current = () => {
    kept.current = busy;
    if (closed && !busy) read();
  };
  useEffect(() => {
    const back = () => latest.current();
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);
  useEffect(() => latest.current(), [closed]);
  useEffect(() => {
    if (kept.current) latest.current();
  }, [busy]);
  return latest;
}
