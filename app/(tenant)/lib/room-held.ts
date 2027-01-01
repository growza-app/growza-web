/**
 * Jira GRW-807, re-review 2 (C3) and 3 (D1) — a branch's kept table changes this login may not send (403 not_this_till, or the waiter's
 * forbidden) wait, and are not tried again every 5 s. Held for 2 minutes at most: then the next tick tries again. Let go at once when
 * this person's key reaches the server (a sign-in, the till's secret given) — the 403 may have been only that the key was not there yet.
 * A module of its own: the room store and the till's people both use it, and neither imports the other's way round.
 */
export const RETRY_HELD_MS = 120_000;
const held = new Map<string, number>();
const listeners = new Set<() => void>();

export function holdRoom(key: string, now = Date.now()): void {
  held.set(key, now);
}
export function isRoomHeld(key: string, now = Date.now()): boolean {
  const at = held.get(key);
  if (at === undefined) return false;
  if (now - at < RETRY_HELD_MS) return true;
  held.delete(key);
  return false;
}
export function releaseHeldRooms(): void {
  if (held.size === 0) return;
  held.clear();
  for (const l of listeners) l();
}
export function onRoomsReleased(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
