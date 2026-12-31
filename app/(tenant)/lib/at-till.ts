/**
 * Jira GRW-803 — who is at the till: the person picked with a till PIN, else the one signed in.
 * Review round 4 (C3) — the stored pick alone says so, never `useNoInternet`: after a full reload with Wi-Fi up and no internet, the first
 * kept bill is named and signed by the one picked, before any request has failed. The pick is cleared only by an answer of the server that
 * came after it (`server-answer.ts`, round 3 #5).
 */
export interface Picked {
  tenantId: string;
  userId: string;
  name: string | null;
}

export function atTill(
  shown: Picked | null,
  tenantId: string | null,
  session: { userId?: string | null; name?: string | null } | null,
): { userId: string | null; name: string | null; picked: boolean } {
  const picked = shown !== null && tenantId !== null && shown.tenantId === tenantId && shown.userId !== (session?.userId ?? null);
  return picked ? { userId: shown.userId, name: shown.name, picked } : { userId: session?.userId ?? null, name: session?.name ?? null, picked: false };
}
