/**
 * Jira GRW-803 — who is at the till: the person picked with a till PIN, else the one signed in.
 * Review round 4 (C3) — the stored pick alone says so, never `useNoInternet`: after a full reload with Wi-Fi up and no internet, the first
 * kept bill is named and signed by the one picked, before any request has failed. The pick is cleared by an answer of the server that came
 * after it (`server-answer.ts`, round 3 #5).
 * Round 4 (code review, Medium) — and it ends by itself: 8 hours after it was made, or at the end of that local day, whichever is first.
 * A browser closed at 19:00 and opened offline the next morning is back with the one signed in; the person picked types the PIN again.
 * Asked on every read (`atTill`, `signFor`), not only by a timer.
 */
export interface Picked {
  tenantId: string;
  userId: string;
  name: string | null;
  /** When the PIN was typed (ms). */
  at: number;
}

export const PICK_HOURS = 8;
const HOUR_MS = 3_600_000;

/** When a pick made at `at` ends: the earlier of 8 hours later and the next local midnight. */
export function pickEndsAt(at: number): number {
  const midnight = new Date(at);
  midnight.setHours(24, 0, 0, 0);
  return Math.min(at + PICK_HOURS * HOUR_MS, midnight.getTime());
}

/** Does a pick made at `at` still hold at `now`? No time (an old row) or a time ahead of now (a clock set back): no. */
export function pickHolds(at: number | undefined, now = Date.now()): boolean {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0 || at > now) return false;
  return now < pickEndsAt(at);
}

export function atTill(
  shown: Picked | null,
  tenantId: string | null,
  session: { userId?: string | null; name?: string | null } | null,
  now = Date.now(),
): { userId: string | null; name: string | null; picked: boolean } {
  const picked =
    shown !== null && tenantId !== null && shown.tenantId === tenantId && shown.userId !== (session?.userId ?? null) && pickHolds(shown.at, now);
  return picked ? { userId: shown.userId, name: shown.name, picked } : { userId: session?.userId ?? null, name: session?.name ?? null, picked: false };
}
