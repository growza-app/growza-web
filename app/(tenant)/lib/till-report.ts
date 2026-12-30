import { useEffect } from 'react';
import { api, ApiError, type TillReport } from './api';
import { ofBusiness } from './offline-bill-check';
import { BRANCH_NAME, freeSpace, lastTokens, list, madeDeviceKey, readLocal, writeLocal } from './offline-bills';
import { givenOver, type Sender } from './offline-sender';
import { beforeSignOut } from './sign-out';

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
/** No answer for this long is none. */
const ANSWER_MS = 15_000;
/** Signing out waits no longer than this for the last word. */
const GOODBYE_MS = 2_000;
/** The server takes 20 days at most, and looks at nine. */
const DAYS = 9;

const letterKey = (branch: string) => `growza.till.letter.${branch}`;
const nameKey = (branch: string) => BRANCH_NAME + branch;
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
/** `open`: the server was last told that the till's screen is up, or that is on its way. */
/** `out`: said by a sign-out, that ends the session of every tab. */
type Said = { at: number; what: string | null; open: boolean; out?: boolean };
function saidAt(branch: string): Said {
  try {
    const { at, what, open, out } = JSON.parse(readLocal(saidKey(branch)) ?? 'null') as Said;
    // Ahead of now: the clock was set back.
    return at <= Date.now() ? { at, what, open, out } : { at: 0, what: null, open };
  } catch {
    return { at: 0, what: null, open: false };
  }
}
const nowSaid = (branch: string, said: Said) => writeLocal(saidKey(branch), JSON.stringify(said));
/** One at a time for each till: "closed" must not arrive before "open". */
const onItsWay = new Map<string, Promise<unknown>>();
/** Signed out: the last word was said, and the session is gone. */
let signedOut = false;

async function tellOne(branch: string, letter: string, key: string, who: Sender): Promise<number> {
  await onItsWay.get(branch);
  const report = await reportOf(branch, letter, who);
  if (signedOut) return STILL_HERE_MS;
  if (!report) return AT_MOST_MS;
  last.set(branch, report);
  // The free space moves by itself: it is no news.
  const what = JSON.stringify({ ...report, freeBytes: null });
  const was = saidAt(branch);
  const due = was.at + (was.what === what ? STILL_HERE_MS : AT_MOST_MS) - Date.now();
  // Left or opened again: said at once. An owner would wait for bills of a till that is put away, or miss none of one whose internet goes right after it opened.
  if (due > 0 && (was.open === report.open || was.out)) return due;
  nowSaid(branch, { at: Date.now(), what: null, open: report.open }); // before it is sent: another tab must not say it too
  let late: ReturnType<typeof setTimeout>;
  const sent = Promise.race([api.tillReport(key, report), new Promise<never>((_, no) => (late = setTimeout(() => no(new Error('No answer')), ANSWER_MS)))]).finally(() => clearTimeout(late));
  onItsWay.set(branch, sent.catch(() => undefined));
  try {
    await sent;
  } catch (e) {
    // Refused for good (not its till any more): no sooner than when there is nothing new.
    if (!(e instanceof ApiError && (e.status === 400 || e.status === 403))) return AT_MOST_MS;
  }
  // 0: the page was closed meanwhile, and what is said next is new.
  const now = saidAt(branch);
  if (now.at > 0) nowSaid(branch, { ...now, what });
  return STILL_HERE_MS;
}

/** Says what is to be said of every till this device is, and for whom this sign-in may speak. Never throws. In how many ms to look again. */
export async function tellTills(who: Sender): Promise<number> {
  const key = madeDeviceKey();
  if (!key || signedOut) return STILL_HERE_MS;
  let next = STILL_HERE_MS;
  for (const branch of who.branches) {
    const letter = who.heldTo !== null && branch !== who.heldTo ? null : tillLetter(branch);
    if (letter) next = Math.min(next, await tellOne(branch, letter, key, who).catch(() => AT_MOST_MS));
  }
  return next;
}

/** The page is closed, or the person signs out: a till that is put away is not one that lost its internet. Opened again, it is said at once. Never throws. `everywhere`: also a till that is open in another tab, for the session ends there too. */
export function sayGone(everywhere = false): Promise<unknown> {
  const key = madeDeviceKey();
  const sent: Array<Promise<unknown>> = [];
  // Also one that was left a moment ago, when that is not said yet.
  for (const branch of new Set([...up, ...last.keys()])) {
    const here = up.has(branch);
    if (here) writeLocal(upKey(branch), null);
    const report = last.get(branch);
    if (!key || !report || !saidAt(branch).open || (!here && !everywhere && isUp(branch))) continue;
    // The other tab may look before the session is gone: it has its minute to wait.
    nowSaid(branch, { at: everywhere ? Date.now() : 0, what: null, open: false, out: everywhere });
    sent.push(api.tillReport(key, { ...report, open: false }, true).catch(() => undefined));
  }
  return Promise.all(sent);
}
// Before the session ends: after it the server hears nothing more from this till.
beforeSignOut.add(async () => {
  signedOut = true;
  await Promise.race([sayGone(true), new Promise((late) => setTimeout(late, GOODBYE_MS))]);
});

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
    const closed = () => void sayGone();
    window.addEventListener('pagehide', closed);
    return () => window.removeEventListener('pagehide', closed);
  }, []);
}
