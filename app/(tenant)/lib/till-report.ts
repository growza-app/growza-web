import { useEffect } from 'react';
import { api, ApiError, type TillReport } from './api';
import { ofBusiness } from './offline-bill-check';
import { deviceKey, freeSpace, lastTokens, list, readLocal, writeLocal } from './offline-bills';
import { givenOver, type Sender } from './offline-sender';

/**
 * Jira GRW-799 (FR-1) — the till tells the server what it still holds, so the owner knows what the day's figures lack. Counts and an
 * amount: no name, no phone, no item. It is a claim, and no sales figure reads it.
 */

/** Never more often than this for one till, whatever happens on it. */
const AT_MOST_MS = 60_000;
/** Nothing new: said again all the same, for the server takes ten silent minutes as "no internet". */
const STILL_HERE_MS = 120_000;
/** Longer than two of its reports: the till's screen in another tab is gone. */
const UP_MS = 5 * 60_000;
/** The server takes 20 days at most, and looks at nine. */
const DAYS = 9;

const letterKey = (branch: string) => `growza.till.letter.${branch}`;
const nameKey = (branch: string) => `growza.till.branch.${branch}`;
/** In `localStorage`: two tabs are one till. */
const saidKey = (branch: string) => `growza.till.said.${branch}`;
const upKey = (branch: string) => `growza.till.up.${branch}`;

export function tillLetter(branch: string): string | null {
  const l = readLocal(letterKey(branch));
  return l && /^[A-Z]{1,2}$/.test(l) ? l : null;
}
/** FR-7 — the branch's name is kept with its letter: a login of another branch is not sent it. */
export function keepLetter(branch: string, letter: string, name: string | null): void {
  writeLocal(letterKey(branch), letter);
  if (name) writeLocal(nameKey(branch), name);
}
export const tillBranchName = (branch: string): string | null => readLocal(nameKey(branch));

/* ---------------------------------------------------------------- the till's screen */

/** Up in this tab. */
const up = new Set<string>();
let look: () => void = () => undefined;
export function tillUp(branch: string): void {
  up.add(branch);
  writeLocal(upKey(branch), String(Date.now()));
  look();
}
export function tillLeft(branch: string): void {
  up.delete(branch);
  writeLocal(upKey(branch), null);
  look();
}
function isUp(branch: string): boolean {
  if (up.has(branch)) {
    writeLocal(upKey(branch), String(Date.now()));
    return true;
  }
  const at = Number(readLocal(upKey(branch)) ?? 0);
  return at > 0 && Math.abs(Date.now() - at) < UP_MS;
}

/* ---------------------------------------------------------------- what is said, and when */

async function reportOf(branch: string, letter: string, who: Sender): Promise<TillReport | null> {
  // The numbers first: a bill kept meanwhile is then held and not yet given, which hides nothing and accuses nobody.
  const given = await lastTokens(branch, letter);
  const { bills, damaged, problem } = await list();
  if (!given || problem) return null;
  const mine = bills.filter((b) => b.branch === branch && ofBusiness(b, who));
  // The server has these: under Needs checking, or as the sale they were before they were changed.
  const waiting = mine.filter((b) => !givenOver(b) && b.code !== 'idempotency_key_in_use');
  return {
    location: branch,
    waiting: { count: waiting.length, amountMinor: waiting.reduce((n, b) => n + b.totalMinor, 0) },
    refused: mine.filter((b) => b.state === 'refused').length,
    damaged: damaged.filter((d) => d.branch === branch && (!d.tenantId || d.tenantId === who.tenantId)).length,
    oldestAt: waiting.map((b) => b.takenAt).sort()[0] ?? null,
    appVersion: process.env.APP_VERSION ?? null,
    freeBytes: await freeSpace(),
    open: isUp(branch),
    tokens: given
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, DAYS)
      .map((d) => ({ ...d, held: waiting.filter((b) => b.day === d.day && b.token.replace(/\d+$/, '') === letter).length })),
  };
}

/** The last of each till, for the moment its page is closed: there is no time then to read anything. */
const last = new Map<string, TillReport>();
function saidAt(branch: string): { at: number; what: string | null } {
  try {
    const { at, what } = JSON.parse(readLocal(saidKey(branch)) ?? 'null') as { at: number; what: string | null };
    // Ahead of now: the clock was set back.
    return at <= Date.now() ? { at, what } : { at: 0, what: null };
  } catch {
    return { at: 0, what: null };
  }
}
const nowSaid = (branch: string, at: number, what: string | null) => writeLocal(saidKey(branch), JSON.stringify({ at, what }));

async function tellOne(branch: string, letter: string, key: string, who: Sender): Promise<number> {
  const report = await reportOf(branch, letter, who);
  if (!report) return AT_MOST_MS;
  last.set(branch, report);
  // The free space moves by itself: it is no news.
  const what = JSON.stringify({ ...report, freeBytes: null });
  const was = saidAt(branch);
  const due = was.at + (was.what === what ? STILL_HERE_MS : AT_MOST_MS) - Date.now();
  if (due > 0) return due;
  nowSaid(branch, Date.now(), null); // before it is sent: another tab must not say it too
  try {
    await api.tillReport(key, report);
  } catch (e) {
    // Refused for good (not its till any more): no sooner than when there is nothing new.
    if (!(e instanceof ApiError && (e.status === 400 || e.status === 403))) return AT_MOST_MS;
  }
  // 0: the page was closed meanwhile, and what is said next is new.
  const { at } = saidAt(branch);
  if (at > 0) nowSaid(branch, at, what);
  return STILL_HERE_MS;
}

/** Says what is to be said of every till this device is, and for whom this sign-in may speak. Never throws. In how many ms to look again. */
export async function tellTills(who: Sender): Promise<number> {
  const key = deviceKey();
  if (!key) return STILL_HERE_MS;
  let next = STILL_HERE_MS;
  for (const branch of who.branches) {
    const letter = who.heldTo !== null && branch !== who.heldTo ? null : tillLetter(branch);
    if (letter) next = Math.min(next, await tellOne(branch, letter, key, who).catch(() => AT_MOST_MS));
  }
  return next;
}

/** The page is closed with the till on it: a till that is put away is not one that lost its internet. Opened again, it is said at once. */
export function sayGone(): void {
  const key = deviceKey();
  for (const branch of up) {
    writeLocal(upKey(branch), null);
    const report = last.get(branch);
    if (!key || !report) continue;
    nowSaid(branch, 0, null);
    void api.tillReport(key, { ...report, open: false }, true).catch(() => undefined);
  }
}

/** Mounted once in the signed-in shell, for a sign-in that may bill. `changed`: anything that is another object when the bills are. */
export function useTillReports({ tenantId, userId, heldTo, branches }: Sender, online: boolean, changed: unknown): void {
  const key = branches.join(',');
  useEffect(() => {
    if (!online || !tenantId || !key) return;
    const who = { tenantId, userId, heldTo, branches: key.split(',') };
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    let round = 0;
    look = () => {
      clearTimeout(timer);
      const mine = (round += 1);
      void tellTills(who).then((ms) => {
        if (!gone && mine === round) timer = setTimeout(look, ms);
      });
    };
    look();
    return () => {
      gone = true;
      clearTimeout(timer);
      look = () => undefined;
    };
  }, [online, tenantId, userId, heldTo, key, changed]);
  useEffect(() => {
    // Brought back by the Back button, the page is as it was: its bills are read again (`watch`), and that looks here.
    window.addEventListener('pagehide', sayGone);
    return () => window.removeEventListener('pagehide', sayGone);
  }, []);
}
