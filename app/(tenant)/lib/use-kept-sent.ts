'use client';

import { useEffect, useRef } from 'react';
import { KEPT_SENT_EVENT } from './orders-changed';

/** Jira GRW-797 (FR-10) — runs `read` once when the bills this device kept have been sent, not after each one. */
export function useKeptSent(read: () => void): void {
  const now = useRef(read);
  now.current = read;
  useEffect(() => {
    const go = () => now.current();
    window.addEventListener(KEPT_SENT_EVENT, go);
    return () => window.removeEventListener(KEPT_SENT_EVENT, go);
  }, []);
}
