'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { formatMoney } from '../lib/api';
import {
  dismissRenumbered,
  removeOfflineOrder,
  retryOfflineOrder,
  sendOfflineOrders,
  tillBranchName,
  tillLetter,
  useHeldTill,
  useOnline,
} from '../lib/offline-till';
import { ofBusiness, type StoredBill } from '../lib/offline-bill-check';
import { hindiPart } from '../lib/hindi-time';
import { givenOver, maySend } from '../lib/offline-sender';
import { useNoInternet } from '../lib/no-internet';
import { photosOf } from '../lib/till-photos';
import { ageOf, onCopy, OVER_MS, copyTime, readCopy, tillOpened, WARN_MS } from '../lib/till-copy';
import { useNouns } from '../lib/use-nouns';
import { useSalesMenu } from '../lib/use-sales-menu';
import { useBranch } from './BranchProvider';
import { ConfirmDialog } from './ConfirmDialog';
import { IconAlert, IconUpload } from './icons';
import { RemoveBillDialog } from './RemoveBillDialog';
import { useMayOpen, useSession } from './SessionProvider';
import { TillPersonLine, useEnrolHere, useTillPerson } from './TillPerson';
import { SIGN_IN_PATH } from '../lib/session-policy';

/** Review 2026-12-29 — sent before, its answer lost, then changed and kept: that sale is saved. Billed again, it would be sold twice. */
const savedBefore = (i: StoredBill) => i.code === 'idempotency_key_in_use';

const IconOffline = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    <path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18" />
  </svg>
);

/** What waits here, and who would send it. */
function useSender(branches: readonly string[]) {
  const session = useSession();
  const till = useHeldTill();
  const heldTo = (till.heldTo === undefined ? session?.heldTo : till.heldTo) ?? null;
  return { till, who: { tenantId: session?.tenantId ?? null, userId: session?.userId ?? null, branches, heldTo } };
}

/** Why a bill was refused: in words of ours when it is saved already, else the server's. */
function useWhyRefused() {
  const t = useTranslations('payFlow.offline');
  const salesMenu = useSalesMenu();
  return (i: StoredBill) => (i.savedAs ? t('alreadySaved', { no: i.savedAs }) : savedBefore(i) ? t('changedSaved', { menu: salesMenu }) : i.code === 'bill_removed' ? t('otherRemoved') : i.reason || t('failedUnknown'));
}

/** Jira GRW-798 — one refused bill, opened from "Is this the same sale?": it does not go by itself. */
export function RefusedBillDialog({ id, branches, onRetry, onClose }: { id: string; branches: readonly string[]; onRetry: (token: string) => void; onClose: () => void }) {
  const t = useTranslations('payFlow.offline');
  const online = useOnline();
  const why = useWhyRefused();
  const { till, who } = useSender(branches);
  const bill = till.bills.find((i) => i.id === id && i.state === 'refused');
  if (!bill) return null;
  const saved = savedBefore(bill);
  return (
    <ConfirmDialog
      title={t('refusedTitle', { token: bill.token, amount: formatMoney(String(bill.totalMinor)) })}
      body={why(bill)}
      detail={saved ? undefined : t('refusedDetail')}
      confirmLabel={saved ? t('ok') : online ? t('retry') : t('needsInternet')}
      cancelLabel={t('close')}
      held={!saved && !online}
      onConfirm={() => {
        onClose();
        if (saved) return;
        onRetry(bill.token);
        void retryOfflineOrder(id, who);
      }}
      onCancel={onClose}
    />
  );
}

/** The till draws the bar over itself: then the shell does not draw it a second time above the page. */
let onTill = 0;
const drawn = new Set<() => void>();
const count = (by: number) => {
  onTill += by;
  for (const l of drawn) l();
};
const useOnTill = () =>
  useSyncExternalStore(
    (l) => {
      drawn.add(l);
      return () => drawn.delete(l);
    },
    () => onTill > 0,
    () => false,
  );

/** "4:20 pm"; in Hindi "4:20", for "बजे" follows. A next try is never more than half an hour away. */
export const tryTime = (at: number, locale: string, timeZone?: string): string =>
  new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone })
    .formatToParts(at)
    .filter((p) => locale !== 'hi' || p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .toLowerCase()
    .replace(/\s/g, ' ')
    .trim();

const DAY_MS = 86_400_000;
/** "today 9:10 am", "yesterday 9:10 am", "28 Dec 9:10 am"; in Hindi "आज सुबह 9:10 बजे": the business's own days. */
export function pricesFrom(at: number, now: number, locale: string, timeZone: string | undefined, t: (key: 'todayAt' | 'yesterdayAt' | 'dayAt', values: { time: string; day: string }) => string): string {
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(at));
  const values = { time: locale === 'hi' ? `${hindiPart(hour)} ${tryTime(at, 'hi', timeZone)} बजे` : tryTime(at, 'en', timeZone), day: new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone }).format(at) };
  return t(day(at) === day(now) ? 'todayAt' : day(at) === day(now - DAY_MS) ? 'yesterdayAt' : 'dayAt', values);
}

/** Jira GRW-800 (FR-4) — of when the prices on this till are, while it has no internet. Null: there is no copy to say it of. */
function usePrices(branch: string | null, cut: boolean): { from: string; age: number } | null {
  const t = useTranslations('payFlow.offline');
  const locale = useLocale();
  const zone = useSession()?.timezone;
  const [, look] = useState(0);
  useEffect(() => {
    if (!branch || !cut) return;
    const again = () => look((n) => n + 1);
    if (copyTime(branch) === null) void readCopy(branch).then(again, () => undefined);
    const timer = setInterval(again, 60_000);
    const off = onCopy(again);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [branch, cut]);
  const at = branch && cut ? copyTime(branch) : null;
  return at === null ? null : { from: pricesFrom(at, Date.now(), locale, zone, t), age: ageOf({ at }) };
}

/**
 * Jira GRW-716 — what the till is holding, said plainly and never in the way: an amber line over the till while it is
 * offline or has orders waiting ("Offline — 3 orders waiting to send"), and under it any order the server refused, with
 * its reason in the server's words and a Retry. Online with nothing waiting, it draws nothing at all.
 *
 * Jira GRW-796 — and what may lose a bill: one that could not be read, a store that does not answer, a full phone, a browser
 * that may clear what waits.
 *
 * Jira GRW-797 — and on every signed-in page (`shell`), only while something waits: how far the sending is, when it is tried next, and
 * "Send now". The progress is outside the live region: a screen reader is told of each change of state, not of each bill.
 */
export function OfflineTillBar({
  branch,
  branches,
  onReprint,
  shell = false,
  sends = true,
}: {
  branch: string | null;
  branches: readonly string[];
  /** L2 — print the kitchen slip again, under the number the server gave the order. A kitchen's till only. */
  onReprint?: (saleId: string) => void;
  /** Above any page, by the shell. */
  shell?: boolean;
  /** Jira GRW-799 (FR-7) — false: this sign-in takes no payments, and only reads what waits here. */
  sends?: boolean;
}) {
  const t = useTranslations('payFlow.offline');
  const t2 = useTranslations('tillPerson');
  const { customer } = useNouns();
  const why = useWhyRefused();
  const salesMenu = useSalesMenu();
  const online = useOnline();
  const locale = useLocale();
  const session = useSession();
  const covered = useOnTill() && shell;
  useLayoutEffect(() => {
    if (shell) return;
    count(1);
    return () => count(-1);
  }, [shell]);
  const { ready } = useBranch();
  // Jira GRW-800 — a till is open here: its products are kept for a day with no internet, and the photos it draws.
  useEffect(() => {
    // Not the first branch of several, that stands here until the remembered one is read.
    if (shell || !branch || !ready) return;
    tillOpened(branch);
    photosOf(branch);
    return () => photosOf(null);
  }, [shell, branch, ready]);
  const cut = useNoInternet() && !shell;
  const prices = usePrices(shell ? null : branch, cut);
  const { till, who } = useSender(branches);
  useEnrolHere(!shell, sends);
  // Round 4 (C3) — a person picked is named on the bar before any request has failed too.
  const picked = useTillPerson().picked && !shell;
  const ours = till.bills.filter((i) => ofBusiness(i, who) && !i.sealed);
  // Jira GRW-803 (FR-5) — closed at a sign-out: how many and what they come to, until a login of this business opens them.
  const sealed = till.bills.filter((i) => i.sealed && i.state === 'waiting' && ofBusiness(i, who));
  // BR-5 — another business's bills on this phone: that there are some, nothing more.
  const otherBusiness = till.bills.some((i) => i.tenantId && who.tenantId && i.tenantId !== who.tenantId);
  const held = sends ? ours.filter((i) => maySend(i, who)) : [];
  const notMine = ours.filter((i) => !held.includes(i));
  const elsewhere = notMine.length;
  const renamed = sends ? till.notices.filter((r) => ofBusiness(r, who)) : [];
  const [removing, setRemoving] = useState<StoredBill | null>(null);
  const [asking, setAsking] = useState(false);
  const [notRemoved, setNotRemoved] = useState<string | null>(null);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  // FR-8 — whoever checks these bills may remove one.
  const mayCheck = useMayOpen()('/reports/needs-checking');
  const owner = session?.role == null || session.role === 'owner';
  // Never their own: a manager gets no button that the server refuses. One it does not have yet they would be giving, so it is theirs too.
  const others = (i: StoredBill) => Boolean(givenOver(i) && i.givenBy && i.givenBy !== who.userId && i.body.offline?.takenBy && i.body.offline.takenBy !== who.userId);
  const mayRemove = (i: StoredBill) => mayCheck && (owner || savedBefore(i) || others(i));
  const remove = async (id: string, reason: string) => {
    setAsking(true);
    setNotRemoved(null);
    const done = await removeOfflineOrder(id, reason, owner);
    setAsking(false);
    if (!done.gone) return setNotRemoved(done.phone ? t('removeFailed') : (done.why ?? t(done.words ?? 'removeNoAnswer')));
    setRemoving(null);
    if (done.savedAs && removing && !savedBefore(removing)) setSavedAs(done.savedAs);
  };
  const waits = held.filter((i) => i.state === 'waiting');
  const waiting = waits.length;
  const failed = held.filter((i) => i.state === 'refused');
  // What the server said of this sign-in, not of the bill: it is tried again, and somebody may put it right meanwhile.
  const waitsFor = (i: StoredBill) => (i.code === 'too_many_not_saved' ? t('tooManyNotSaved') : i.reason);
  const reasons = [...new Set(waits.flatMap((i) => waitsFor(i) ?? []))].map((reason) => t('waitsFor', { n: waits.filter((i) => waitsFor(i) === reason).length, reason }));
  // One that no longer says whose it is, is said at every business of this device: only that there is one.
  const damaged = till.damaged.filter((d) => d.branch === null || branches.includes(d.branch)).length;
  const needHelp = failed.length + damaged;
  const warnings = [
    till.problem ? t('storageProblem') : till.unmoved ? t('unmoved') : null,
    till.lowSpace ? t('lowSpace') : null,
    waiting > 0 && till.mayClear ? t('mayClear') : null,
    ...reasons,
    sealed.length > 0 ? t2('sealed', { n: sealed.length, total: formatMoney(String(sealed.reduce((n, i) => n + i.totalMinor, 0))) }) : null,
    otherBusiness && !shell ? t2('otherBusiness') : null,
  ].filter((w): w is string => w !== null);
  const open = removing !== null || savedAs !== null;
  if (!open && online && prices === null && waiting === 0 && needHelp === 0 && renamed.length === 0 && warnings.length === 0 && elsewhere === 0) return null;
  if (covered || (!open && shell && waiting === 0 && failed.length === 0 && renamed.length === 0 && elsewhere === 0)) return null;
  const { round } = till;
  // Each of them has its time, or there is one for all (the server's, or nobody answers): when the first is tried.
  const tries = waits.map((i) => i.nextAt ?? 0);
  const nextTry = till.until ?? (tries.length > 0 && tries.every((at) => at > Date.now()) ? Math.min(...tries) : till.retryAt);
  const canKeep = branch ? Boolean(tillLetter(branch)) : false;
  const old = prices !== null && prices.age > WARN_MS;
  const pricesLine = !prices ? null : prices.age > OVER_MS ? t('pricesOver', { n: Math.floor(prices.age / DAY_MS) }) : t(old ? 'pricesOld' : 'prices', { time: prices.from });
  const line = !online
    ? waiting === 0 && shell
      ? null
      : waiting > 0
        ? t('offlineWaiting', { n: waiting, total: formatMoney(String(waits.reduce((n, i) => n + i.totalMinor, 0))) })
        : till.problem
          ? null
          : canKeep
            ? (pricesLine ?? t('offlineReady'))
            : t('offlineCannot')
    : waiting > 0
      ? till.signedOut
        ? t('signIn', { n: waiting })
        : !round && nextTry !== null
          ? t('nextTry', { n: waiting, time: tryTime(nextTry, locale, session?.timezone) })
          : t('sending', { n: round?.total ?? waiting })
      : cut
        ? pricesLine
        : null;
  const mayAsk = online && waiting > 0 && !round && till.until === null;
  return (
    <div className={`otb${shell ? ' is-shell' : ''}`}>
      {/* Jira GRW-803 — with no internet, whose name goes on each bill, always in sight. Outside the live region: it opens a dialog. */}
      {/* Review of GRW-803 round 2 (C3) — with Wi-Fi and no internet too. */}
      {/* Round 4 (C3) — or while a person picked holds the till. */}
      {(cut || picked) && sends ? <TillPersonLine /> : null}
      <div className="otb-live" role="status" aria-live="polite">
        {line ? (
          <p className={`otb-line${old ? ' is-help' : online && !cut ? ' is-sending' : ''}`}>
            <span className="otb-icon" aria-hidden="true">
              {old ? <IconAlert /> : online && !cut ? <IconUpload /> : <IconOffline />}
            </span>
            <span>
              {line}
              {/* L1 (owner, 2026-11-17) — these orders exist only in this browser until they are sent. */}
              {waiting > 0 ? <span className="otb-keep">{t('keepBrowser')}</span> : null}
              {waiting > 0 && prices ? <span className="otb-keep"> {old ? pricesLine : t('pricesOnly', { time: prices.from })}</span> : null}
            </span>
          </p>
        ) : null}
        {warnings.map((words) => (
          <p key={words} className="otb-line">
            <span className="otb-icon" aria-hidden="true">
              <IconAlert />
            </span>
            <span>{words}</span>
          </p>
        ))}
        {[...new Set(notMine.map((i) => i.branch))].map((of) => {
          const those = notMine.filter((i) => i.branch === of);
          const name = tillBranchName(of) ?? session?.branches?.find((b) => b.id === of)?.name;
          const why = who.heldTo !== null && of !== who.heldTo ? 'elsewhere' : session?.writable ? 'cannotBill' : 'switchedOff';
          return (
            // Jira GRW-799 (AC-4) — how many, of which branch and what they come to; never whose.
            <p key={of} className="otb-line">
              <span className="otb-icon" aria-hidden="true">
                <IconAlert />
              </span>
              <span>
                <span>{name ? t(why, { n: those.length, branch: name }) : t(`${why}Unnamed`, { n: those.length })}</span>{' '}
                <span className="otb-keep">{t('inAll', { total: formatMoney(String(those.reduce((n, i) => n + i.totalMinor, 0))) })}</span>
              </span>
            </p>
          );
        })}
        {renamed.length > 0 ? (
          <ul className="otb-failed" aria-label={t(renamed.every((r) => r.removed) ? 'removedTitle' : 'renumberedTitle')}>
            {renamed.map((r) => (
              <li key={r.id} className="otb-failed-row">
                <span className="otb-failed-what">
                  {r.removed ? (
                    t('removedBy', { token: r.was, who: r.removed.owner ? t('theOwner') : (r.removed.name ?? t('aManager')) })
                  ) : r.saved ? (
                    <>
                      <strong>{r.was}</strong> {t('alreadySaved', { no: r.now })}
                    </>
                  ) : (
                    t('renumbered', { was: r.was, now: r.now, client: customer })
                  )}
                </span>
                <span className="otb-actions">
                  {onReprint && !r.removed ? (
                    <button type="button" className="btn btn-ghost otb-retry" disabled={!online} onClick={() => onReprint(r.saleId)}>
                      {t('printSlip')}
                    </button>
                  ) : null}
                  <button type="button" className="btn otb-retry" onClick={() => void dismissRenumbered(r.id)}>
                    {t('ok')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {needHelp > 0 ? (
          <p className="otb-line is-help">
            <span className="otb-icon" aria-hidden="true">
              <IconAlert />
            </span>
            <span>
              {t('needHelp', { n: needHelp })}
              {damaged > 0 ? <span className="otb-keep"> {t('damaged', { n: damaged })}</span> : null}
            </span>
          </p>
        ) : null}
        {failed.length > 0 ? (
          <ul className="otb-failed" aria-label={t('failedTitle')}>
            {failed.map((i) => (
              <li key={i.id} className="otb-failed-row">
                <span className="otb-failed-what">
                  <strong>{i.token}</strong> · {formatMoney(String(i.totalMinor))}
                  <span className="otb-failed-why">{why(i)}</span>
                  {mayRemove(i) ? null : <span className="otb-failed-why">{t(mayCheck ? 'ownerMustRemove' : 'removeAsk')}</span>}
                </span>
                <span className="otb-actions">
                  {savedBefore(i) ? null : (
                    <button type="button" className="btn btn-ghost otb-retry" disabled={!online} onClick={() => void retryOfflineOrder(i.id, who)}>
                      {online ? t('retry') : t('needsInternet')}
                    </button>
                  )}
                  {/* L3 (owner, 2026-11-17) — a refusal Retry cannot change: take it off, and bill it again as it should be. */}
                  {mayRemove(i) ? (
                    <button
                      type="button"
                      className="btn btn-ghost otb-retry"
                      disabled={!online}
                      onClick={() => {
                        setNotRemoved(null);
                        setRemoving(i);
                      }}
                    >
                      {t('remove')}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {online && round ? <p className="otb-progress">{t('progress', { sent: round.sent, total: round.total })}</p> : null}
      {mayAsk ? (
        <p className="otb-now">
          {till.signedOut ? (
            <a className="btn otb-retry" href={SIGN_IN_PATH}>
              {t('signInGo')}
            </a>
          ) : (
            <button type="button" className="btn btn-ghost otb-retry" onClick={() => void sendOfflineOrders(who, true)}>
              {t('sendNow')}
            </button>
          )}
        </p>
      ) : null}
      {removing ? (
        <RemoveBillDialog
          token={removing.token}
          amount={formatMoney(String(removing.totalMinor))}
          detail={savedBefore(removing) ? t('removeSavedBody', { menu: salesMenu }) : t('removeBody', { client: customer, amount: formatMoney(String(removing.totalMinor)) })}
          online={online}
          busy={asking}
          error={notRemoved}
          onRemove={(reason) => void remove(removing.id, reason)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
      {savedAs ? (
        <ConfirmDialog title={t('alreadySaved', { no: savedAs })} body={t('stillSaved')} confirmLabel={t('ok')} cancelLabel={t('close')} onConfirm={() => setSavedAs(null)} onCancel={() => setSavedAs(null)} />
      ) : null}
    </div>
  );
}
