import { useSyncExternalStore } from 'react';
import { useOnline } from './offline-till';

/**
 * Jira GRW-800 — "Wi-Fi without internet": the browser says online, and the till could not reach the server. The till says so when it
 * had to read its products from this device, and takes it back when the server answered.
 */
let cut = false;
/** The question of each open till ("Add items" opens a second one): see `LeaveAsk`. */
const asks: Array<(go: () => void) => void> = [];
const listeners = new Set<() => void>();

export function setNoAnswer(now: boolean): void {
  if (cut === now) return;
  cut = now;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Review of GRW-803 round 2 (C3) — the same, read once, outside React. */
export const noInternetNow = (): boolean => cut || (typeof navigator !== 'undefined' && !navigator.onLine);
export function useNoInternet(): boolean {
  const online = useOnline();
  return useSyncExternalStore(subscribe, () => cut, () => false) || !online;
}

/** The open till is asked before a button of ours goes to another page. Returns how to take its question back. */
export function setLeaveQuestion(question: (typeof asks)[number]): () => void {
  asks.push(question);
  return () => void (asks.includes(question) && asks.splice(asks.indexOf(question), 1));
}
/** Answered: nothing more is asked. */
export const leaveAnswered = (): void => void (asks.length = 0);
/** The till asks by itself before it is left: no other question is needed. */
export const tillAsks = (): boolean => asks.length > 0;
/** FR-6 — goes, unless a till with no internet is open: then it asks first. */
export function leaveTill(go: () => void): void {
  const ask = asks.at(-1);
  if (ask) ask(go);
  else go();
}
