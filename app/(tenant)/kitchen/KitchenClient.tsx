'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type KitchenCard } from '../lib/api';
import { useBranch } from '../components/BranchProvider';
import AppLink from '../../shared/AppLink';
import { useMayOpen, useRecipesOn, useSession } from '../components/SessionProvider';
import { HeaderBranchPicker } from '../components/HeaderBranchPicker';
import { flushQueue, goBehind, keptPress, putBack, queueAction, queueKey, readQueue, readScreen, type KitchenAction, type Press, type SendOutcome } from '../lib/kitchen-queue';
import { noAnswer } from '../lib/offline-till';
import { SignOutButton } from '../components/SignOutButton';

/**
 * Jira GRW-714 — the kitchen's tablet: one card per order being cooked, oldest first. Large type read at arm's length; every tap target 44px
 * or more, for wet or gloved hands. No money and no contact details are ever on a card — the API does not send them (BR-01).
 *
 * New orders arrive within 5 seconds (the screen asks every 4). A failed refresh keeps the last cards and says "Not connected — retrying".
 * A dish ticked here is ticked on every tablet (it is saved on the dish). Ready takes the card off — on every screen — and Undo is on screen
 * for the 10 seconds the server allows (BR-02). A card past the branch's late time turns amber AND says how many minutes, so colour is never
 * the only signal. One short chime for a new order, off until this tablet turns it on.
 *
 * Jira GRW-733 — where the branch has kitchen stations, a tablet shows one station's part (Tandoor, Bar, Kitchen) or all of them, chosen on
 * the tablet and kept on it. A station's Ready takes the card off THAT screen; the order is Ready once every station has marked its part.
 */

export const KITCHEN_REFRESH_MS = 4_000;
const UNDO_MS = 10_000;
const CHIME_KEY = 'growza.kitchen.chime';
/** Jira GRW-733 — which station this tablet shows, kept on the tablet: `kitchen` for the default, a station's id, or nothing for all. */
const STATION_KEY = 'growza.kitchen.station';
/** One choice per branch: another branch's stations are other stations, never a "removed" one. */
const stationKeyAt = (location: string) => `${STATION_KEY}.${location}`;
function savedStation(location: string): string | null {
  try {
    return localStorage.getItem(stationKeyAt(location)) || null;
  } catch {
    return null;
  }
}
/**
 * The one key of an earlier build belongs to the branch that has its station: moved there when that branch answers, left alone at any other.
 * Returns the station this branch takes from it, or null.
 */
function adoptOldStation(location: string, named: ReadonlyArray<{ id: string }>): string | null {
  try {
    const old = localStorage.getItem(STATION_KEY);
    if (!old || !(old === 'kitchen' ? named.length > 0 : named.some((s) => s.id === old))) return null;
    const own = localStorage.getItem(stationKeyAt(location));
    if (!own) localStorage.setItem(stationKeyAt(location), old);
    localStorage.removeItem(STATION_KEY);
    return own ? null : old;
  } catch {
    return null;
  }
}

export const minutesSince = (iso: string, nowMs: number): number => Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 60_000));
/** Which words a card's age is said in: "Just now" in its first minute, never "0 min". */
export const ageKey = (late: boolean, mins: number): 'lateFor' | 'justNow' | 'minutes' => (late ? 'lateFor' : mins === 0 ? 'justNow' : 'minutes');

/**
 * Jira GRW-730 — who sent the order, said beside its minutes ("Ravi · 5 min"): each sender once, first sender first
 * ("Ravi, Amit" when a second waiter added a round). Null when nobody is named (an older order or an older API).
 */
export const sentByOf = (takenBy: readonly string[] | undefined): string | null => {
  const names = (takenBy ?? []).map((n) => n.trim()).filter(Boolean);
  return names.length > 0 ? names.join(', ') : null;
};

/**
 * Owner, 2026-11-17 (review #6) — Half or Full is what the cook acts on, so the portion is set in bold. The line's own name
 * ("Chicken Biryani (Half - 2 pcs) + Raita") is split around the portion the API names, never guessed from brackets: a
 * dish whose own name has brackets ("Chicken Drumstick (2 pcs)") stays as it is.
 */
export function portionParts(name: string, size: string | null | undefined): { before: string; size: string | null; after: string } {
  const marker = size ? ` (${size})` : null;
  const at = marker ? name.indexOf(marker) : -1;
  if (!marker || at < 0) return { before: name, size: null, after: '' };
  return { before: name.slice(0, at), size: size!, after: name.slice(at + marker.length) };
}

const TYPE_ICON: Record<'dine_in' | 'takeaway' | 'delivery', string> = {
  // A plate with a fork; a carry bag; a scooter — one line weight, as the rest of the app's icons.
  dine_in: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
  takeaway: 'M6 8h12l-1 12H7L6 8zm3 0V6a3 3 0 0 1 6 0v2',
  delivery: 'M5 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0m10 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0M9 17h6l2-6h-4l-1-3H8M17 11l2 6',
};

/**
 * Jira GRW-808 (FR-6) — one kept press, sent. No answer, a server error or a lapsed sign-in: it waits. Any other refusal: let go (the
 * server's word stands), and `tooLate` is told of an Undo the server would not take (re-review N3).
 */
export async function sendKept(a: KitchenAction, tooLate?: (a: KitchenAction) => void): Promise<SendOutcome> {
  const kept = { actionId: a.actionId, at: a.at, ...(a.seen ? { seen: a.seen } : {}), ...(a.undoes ? { undoes: a.undoes } : {}) };
  try {
    if (a.kind === 'ready' || a.kind === 'undo') await api.kitchenReady(a.saleId ?? '', a.kind === 'ready', a.station ?? null, kept);
    else await api.kitchenDishDone(a.lineId ?? '', a.kind === 'done', kept);
    return 'sent';
  } catch (e) {
    if (noAnswer(e) || (e instanceof ApiError && (e.status >= 500 || e.status === 401))) return 'wait';
    if (a.kind === 'undo' && isTooLate(e)) tooLate?.(a);
    return 'refused';
  }
}
const isTooLate = (e: unknown): boolean => e instanceof ApiError && e.status === 409 && e.code === 'too_late';

export function KitchenClient() {
  const t = useTranslations('kitchen');
  const locale = useLocale();
  const tks = useTranslations('kitchenStock');
  // Jira GRW-737 — the cook reads what the kitchen has left (amounts only), from the kitchen screen they live on. Jira GRW-741 — Inventory.
  const mayOpen = useMayOpen();
  const stockLink = useRecipesOn() && mayOpen('/inventory');
  const branch = useBranch();
  const session = useSession();
  const location = branch.choice ?? branch.one ?? session?.branches?.[0]?.id ?? null;
  const [cards, setCards] = useState<KitchenCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [off, setOff] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** The note under the screen after Ready: `text` says what happened; `canUndo` false when it was Ready already (blind QA of GRW-808, Q2). */
  /** `pressId`: the Ready's own id, which its Undo names (re-review N1). */
  const [undo, setUndo] = useState<{ saleId: string; text: string; canUndo: boolean; until: number; station?: string | null; card?: KitchenCard; pressId?: string } | null>(null);
  /** Jira GRW-808 (FR-7) — when the server last answered, once it stops: "No internet since 7:40 pm". */
  const [offlineSince, setOfflineSince] = useState<number | null>(null);
  /** Code review R1 — a kept Undo the server would not take: said in its own line, never over the card just pressed. */
  const [refused, setRefused] = useState<{ text: string; until: number } | null>(null);
  /** QA round 2 — the station this tablet showed is no longer at the branch: said once. */
  const [stationGone, setStationGone] = useState(false);
  const lastOk = useRef<number | null>(null);
  /** Review #1 — when the server read the cards this screen shows, on its clock: sent with a kept press as `seen`. */
  const lastSeen = useRef<string | null>(null);
  /** Jira GRW-808 (FR-6) — presses kept on this tablet, waiting for the internet. */
  const [queued, setQueued] = useState(0);
  const [chime, setChime] = useState(false);
  /** Owner, 2026-11-17 — one kind of order at a time in a rush; on this tablet only, never saved. */
  const [only, setOnly] = useState<'all' | 'dine_in' | 'takeaway' | 'delivery'>('all');
  /** Jira GRW-733 — this tablet's station (null: every station) and the branch's stations, for the filter. */
  /* Read after the screen is on (the server has no tablet to read), once for each branch; no cards are asked for until it is. */
  const [saved, setSaved] = useState<{ at: string; station: string | null } | null>(null);
  const known = saved !== null && saved.at === location;
  const station = known ? saved.station : null;
  const [stations, setStations] = useState<Array<{ id: string; name: string }>>([]);
  const seen = useRef<Set<string> | null>(null);
  /** The branch on screen now: a read that comes back for the branch before is dropped. */
  const onScreen = useRef(location);
  onScreen.current = location;
  const mayLeave = session?.role === 'owner' || session?.role === 'manager';

  useEffect(() => {
    try {
      setChime(localStorage.getItem(CHIME_KEY) === 'on');
    } catch {
      /* a private window: no chime, as by default */
    }
  }, []);

  const qKey = location ? queueKey(session?.tenantId, location, session?.userId) : null;
  /** A line under the screen with nothing to press. */
  const say = useCallback((saleId: string, text: string) => setUndo({ saleId, text, canUndo: false, until: Date.now() + UNDO_MS }), []);
  /** Re-review N3 — the server would not take an Undo: the order stays Ready, off the screen, and the cook is told. */
  const tooLate = useCallback(
    (saleId: string, label: string) => {
      setCards((prev) => prev?.filter((c) => c.saleId !== saleId) ?? prev);
      // Code review R5 — a press kept by an earlier build has no order name: never a blank one.
      const text = label ? t('undoTooLate', { label }) : t('undoTooLateOrder');
      setRefused((was) => ({ text: was && !was.text.includes(text) ? `${was.text} ${text}` : text, until: Date.now() + UNDO_MS }));
    },
    [t],
  );
  /* Through a ref: the load (and its 4-second timer) must not start again because the words' function changed. */
  const tooLateNow = useRef(tooLate);
  tooLateNow.current = tooLate;
  const send = useCallback((a: KitchenAction) => sendKept(a, (u) => tooLateNow.current(u.saleId ?? '', u.label ?? '')), []);
  /** Code review R3 — what the screen had seen of this card: its own newest slip where a put-back card is newer than the last read. */
  const seenOf = (c: KitchenCard): string | null => (c.at && (!lastSeen.current || c.at > lastSeen.current) ? c.at : lastSeen.current);
  /** Keep a press the server did not hear (no internet), with when it was pressed (FR-6) and what the screen had loaded then (review #1). */
  const keepPress = (press: Press, actionId: string, at: Date, seen: string | null): boolean => {
    const kept = Boolean(qKey) && queueAction(qKey!, keptPress(press, actionId, at, seen));
    if (qKey) setQueued(readQueue(qKey).length);
    setFailed(true);
    setOfflineSince((was) => was ?? lastOk.current ?? Date.now());
    return kept;
  };
  /**
   * Review #2 — older presses still wait to be sent: a new one goes behind them, never around them, so an old "done" sent late never lands
   * after a newer untick or Undo (the server files each at its own time, and the later one stands).
   */
  const behind = async (press: Press, actionId: string, at: Date, seenThen: string | null): Promise<'send' | 'kept' | 'blocked'> => {
    if (!qKey) return 'send';
    const out = await goBehind(qKey, keptPress(press, actionId, at, seenThen), send);
    setQueued(readQueue(qKey).length);
    if (out.state === 'kept') void out.waiting.then(setQueued);
    return out.state;
  };
  const load = useCallback(async () => {
    if (!location || !known) return;
    const key = queueKey(session?.tenantId, location, session?.userId);
    try {
      // Jira GRW-808 (FR-6) — what was pressed with no internet goes first, once and in order; then the screen is read as the server has it.
      if (readQueue(key).length > 0) setQueued(await flushQueue(key, send));
      const answer = await api.kitchen(location, station);
      if (onScreen.current !== location) return;
      // QA round 2 — the remembered station was removed (or the branch has none now): its empty list is never shown. All stations, and say so.
      const named = answer.stations;
      if (station !== null && named && (station === 'kitchen' ? named.length === 0 : !named.some((s) => s.id === station))) {
        try {
          localStorage.removeItem(stationKeyAt(location));
        } catch {
          /* stays for this visit */
        }
        seen.current = null;
        setStationGone(true);
        // A slow read for the branch before never writes over the branch now shown.
        setSaved((was) => (was?.at === location ? { at: location, station: null } : was));
        return;
      }
      // Taken up before any card is drawn: the next read, for that station, draws them.
      const taken = named ? adoptOldStation(location, named) : null;
      if (taken !== null && station === null) {
        seen.current = null;
        setSaved((was) => (was?.at === location ? { at: location, station: taken } : was));
        return;
      }
      const read = readScreen(answer, readQueue(key), station, seen.current);
      setCards(read.shown);
      setStations(answer.stations ?? []);
      setFailed(false);
      setOfflineSince(null);
      lastOk.current = Date.now();
      lastSeen.current = read.seen;
      setNow(Date.now());
      if (chime && read.rings) {
        try {
          const ctx = new AudioContext();
          const o = ctx.createOscillator();
          o.frequency.value = 880;
          o.connect(ctx.destination);
          o.start();
          o.stop(ctx.currentTime + 0.15);
        } catch {
          /* no audio here */
        }
      }
      seen.current = read.ids;
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setOff(e.message);
      else {
        setFailed(true);
        setOfflineSince((was) => was ?? lastOk.current ?? Date.now());
      }
    }
  }, [location, known, chime, station, send, session?.tenantId, session?.userId]);

  /* A new branch: its own station, and nothing said or shown of the one before. */
  useEffect(() => {
    setStationGone(false);
    setCards(null);
    seen.current = null;
    if (location) setSaved({ at: location, station: savedStation(location) });
  }, [location]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), KITCHEN_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(() => setRefused(null), Math.max(0, refused.until - Date.now()));
    return () => clearTimeout(timer);
  }, [refused]);

  // Jira GRW-716 — an order taken while the till was offline is called by its till's token ("A12").
  const labelOf = (c: KitchenCard): string =>
    c.offlineToken ? c.offlineToken : c.tokenNo !== null ? t('token', { n: String(c.tokenNo).padStart(2, '0') }) : (c.tableName ?? t('order'));

  /** Jira GRW-733 — the station this screen marks Ready for, by name; null on an all-stations screen. */
  const stationName = station === null ? null : station === 'kitchen' ? t('kitchenStation') : (stations.find((s) => s.id === station)?.name ?? null);
  /** Re-review N5 — a press that went nowhere: the screen goes back to what it was, and says so. */
  const notSent = (saleId: string, label: string) => say(saleId, t('notSentYet', { label }));
  const ready = async (c: KitchenCard) => {
    const at = new Date();
    const pressId = crypto.randomUUID();
    const press: Press = { kind: 'ready', saleId: c.saleId, station };
    setCards((prev) => (prev ?? []).filter((x) => x.saleId !== c.saleId));
    // Blind QA of GRW-808 (Q2) — one sentence: "#10 · Bar is ready.", never "#10 · Bar ready is ready.".
    const said = {
      saleId: c.saleId, text: stationName ? t('stationReadyDone', { label: labelOf(c), station: stationName }) : t('readyDone', { label: labelOf(c) }),
      canUndo: true, until: Date.now() + UNDO_MS, station, card: c, pressId,
    };
    const back = () => {
      setCards((prev) => putBack(prev ?? [], c));
      notSent(c.saleId, labelOf(c));
    };
    const seenThen = seenOf(c);
    const went = await behind(press, pressId, at, seenThen);
    if (went === 'kept') return setUndo(said);
    if (went === 'blocked') return back();
    try {
      const answer = await api.kitchenReady(c.saleId, true, station, { pressId, pressedAt: at.toISOString() });
      // Q2 — another tablet closed it first: this press changed nothing, so there is nothing to undo.
      if (answer.already) {
        setUndo({ ...said, canUndo: false, text: stationName ? t('stationAlreadyReady', { label: labelOf(c), station: stationName }) : t('alreadyReady', { label: labelOf(c) }) });
        return;
      }
      setUndo(said);
    } catch (e) {
      // Jira GRW-808 (FR-6) — no internet: kept here, under the same id, and the card stays off the screen.
      if (!noAnswer(e)) void load();
      else if (keepPress(press, pressId, at, seenThen)) setUndo(said);
      else back();
    }
  };
  const doUndo = async () => {
    if (!undo?.canUndo || !undo.card) return;
    const u = undo;
    const card = undo.card;
    setUndo(null);
    const at = new Date();
    const actionId = crypto.randomUUID();
    const press: Press = { kind: 'undo', saleId: u.saleId, station: u.station ?? null, undoes: u.pressId, label: labelOf(card) };
    const back = () => setCards((prev) => putBack(prev ?? [], card));
    const seenThen = seenOf(card);
    const went = await behind(press, actionId, at, seenThen);
    if (went === 'kept') return back();
    if (went === 'blocked') return notSent(u.saleId, labelOf(card));
    try {
      await api.kitchenReady(u.saleId, false, u.station ?? null, { undoes: u.pressId });
    } catch (e) {
      if (noAnswer(e)) {
        if (keepPress(press, actionId, at, seenThen)) return back();
        return notSent(u.saleId, labelOf(card));
      }
      if (isTooLate(e)) tooLate(u.saleId, labelOf(card));
    }
    void load();
  };
  const tick = async (c: KitchenCard, dishId: string, done: boolean) => {
    const at = new Date();
    const actionId = crypto.randomUUID();
    const press: Press = { kind: done ? 'done' : 'undone', lineId: dishId };
    const show = (on: boolean) =>
      setCards((prev) => (prev ?? []).map((x) => (x.saleId === c.saleId ? { ...x, dishes: x.dishes.map((d) => (d.id === dishId ? { ...d, done: on } : d)) } : x)));
    const back = () => {
      show(!done);
      notSent(c.saleId, labelOf(c));
    };
    show(done);
    const seenThen = seenOf(c);
    const went = await behind(press, actionId, at, seenThen);
    if (went === 'kept') return;
    if (went === 'blocked') return back();
    try {
      await api.kitchenDishDone(dishId, done);
    } catch (e) {
      if (!noAnswer(e)) void load();
      else if (!keepPress(press, actionId, at, seenThen)) back();
    }
  };
  const sinceWords = offlineSince === null ? null : new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { hour: 'numeric', minute: '2-digit', ...(session?.timezone ? { timeZone: session.timezone } : {}) }).format(new Date(offlineSince));
  const pickStation = (next: string | null) => {
    setStationGone(false);
    if (!location) return;
    setSaved({ at: location, station: next });
    setCards(null);
    seen.current = null;
    try {
      if (next) localStorage.setItem(stationKeyAt(location), next);
      else localStorage.removeItem(stationKeyAt(location));
    } catch {
      /* stays for this visit */
    }
  };
  const toggleChime = () => {
    const next = !chime;
    setChime(next);
    try {
      localStorage.setItem(CHIME_KEY, next ? 'on' : 'off');
    } catch {
      /* stays for this visit */
    }
  };

  // Owner D-A, 2027-01-01 — a card the kitchen has on paper stays, but is not waiting for the screen: never late or new, in no count of those.
  // The filter chips count the cards each one shows.
  const waiting = (cards ?? []).filter((c) => !c.onPaper);
  const lateCount = waiting.filter((c) => c.late).length;

  if (off) {
    return (
      <div className="kd-empty" role="status">
        <p className="kd-empty-title">{off}</p>
      </div>
    );
  }

  return (
    <div className="kd">
      <div className="kd-bar">
        {/* Review #1 — no bottom bar here; the owner and manager get one way back. A Kitchen login has nowhere else to go. */}
        {mayLeave ? (
          <a className="kd-back" href="/">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {t('back')}
          </a>
        ) : null}
        <h1 className="kd-title">{t('title')}</h1>
        <div className="kd-bar-right">
          <HeaderBranchPicker variant="pill" />
          {stockLink ? (
            <AppLink className="btn btn-ghost kd-stock-link" href="/inventory">
              {tks('title')}
            </AppLink>
          ) : null}
          {/* Owner, 2026-11-17 — "Chime" was the design's word; "Sound" is the plain one. The speaker is struck through while off. */}
          <button type="button" className={`btn btn-ghost kd-sound${chime ? '' : ' is-off'}`} aria-pressed={chime} title={chime ? undefined : t('soundHint')} onClick={toggleChime}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path d="M4 9h4l5-4v14l-5-4H4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              {chime ? (
                <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              ) : (
                <path d="M17 9l5 6M22 9l-5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              )}
            </svg>
            {chime ? t('soundOn') : t('soundOff')}
          </button>
          {/* Owner, 2026-11-17 — a Kitchen login has no sidebar and no header menu: this is its way to sign out. */}
          {mayLeave ? null : <SignOutButton className="btn btn-ghost kd-signout">{t('signOut')}</SignOutButton>}
        </div>
      </div>

      {/* Jira GRW-733 — the station this tablet shows; only where the branch has named stations. */}
      {stations.length > 0 ? (
        <div className="kd-stations" role="group" aria-label={t('stationFilterAria')}>
          {[{ key: null as string | null, name: t('stationAll') }, { key: 'kitchen', name: t('kitchenStation') }, ...stations.map((s) => ({ key: s.id as string | null, name: s.name }))].map((s) => (
            <button key={s.key ?? 'all'} type="button" className="kd-filter kd-station-pick" aria-pressed={station === s.key} onClick={() => pickStation(s.key)}>
              {s.name}
            </button>
          ))}
        </div>
      ) : null}

      {stationGone ? (
        <p className="kd-offline kd-gone" role="alert">
          <span>{t('stationRemoved')}</span>
          <button type="button" className="btn btn-ghost" onClick={() => setStationGone(false)}>
            {t('ok')}
          </button>
        </p>
      ) : null}

      {refused ? (
        <p className="kd-offline" role="alert">
          {refused.text}
        </p>
      ) : null}

      {failed ? (
        <p className="kd-offline" role="alert">
          {/* Jira GRW-808 (FR-7) — since when, and that new orders now come on paper. */}
          {sinceWords ? t('offlineSince', { time: sinceWords }) : t('offline')}
          {queued > 0 ? <span className="kd-offline-kept"> {t('keptOffline', { count: queued })}</span> : null}
        </p>
      ) : null}

      {/*
        Review #5 — sound is off by default (a browser plays nothing until someone taps). Owner, 17 Nov 2026 — the
        banner that said so repeated the button above it in 118px of green; the button itself now turns amber while off.
      */}

      {cards === null ? (
        <div className="kd-grid" aria-busy="true" aria-label={t('loading')}>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="kd-card kd-skeleton" />
          ))}
        </div>
      ) : cards.length === 0 ? (
        <div className="kd-empty" role="status">
          <p className="kd-empty-title">{t('empty')}</p>
        </div>
      ) : (
        <>
        {/* The rush at a glance: how many, how many late, how many with dishes not yet seen; and a filter by how it is eaten. */}
        <div className="kd-summary" role="group" aria-label={t('summaryAria')}>
          <span className="kd-count">{t('waiting', { n: waiting.length })}</span>
          {lateCount > 0 ? <span className="kd-count is-late">{t('lateCount', { n: lateCount })}</span> : null}
          {waiting.some((c) => c.dishes.some((d) => d.isNew)) ? <span className="kd-count">{t('newCount', { n: waiting.filter((c) => c.dishes.some((d) => d.isNew)).length })}</span> : null}
          <span className="kd-filters">
            {(['all', 'dine_in', 'takeaway', 'delivery'] as const)
              .filter((k) => k === 'all' || cards.some((c) => c.orderType === k))
              .map((k) => (
                <button key={k} type="button" className="kd-filter" aria-pressed={only === k} onClick={() => setOnly(k)}>
                  {k === 'all' ? t('all') : t(`type.${k}`)} {k === 'all' ? cards.length : cards.filter((c) => c.orderType === k).length}
                </button>
              ))}
          </span>
        </div>
        <ul className="kd-grid">
          {/* D-A — a card on paper is never late, whatever an older server says. */}
          {cards.filter((c) => only === 'all' || c.orderType === only).map((raw) => (raw.onPaper ? { ...raw, late: false } : raw)).map((c) => {
            const mins = minutesSince(c.placedAt, now);
            // Jira GRW-809 (J2) — an order whose money comes after the food is called out by its guest: the server sends the key for those alone.
            const forGuest = 'guestName' in c;
            const sentBy = forGuest ? (c.guestName ?? null) : sentByOf(c.takenBy);
            return (
              <li key={c.saleId} className={`kd-card${c.late ? ' is-late' : ''}${c.onPaper ? ' is-paper' : ''}`} aria-label={labelOf(c)}>
                <div className="kd-card-head">
                  <span className="kd-card-label">{labelOf(c)}</span>
                  {/* Jira GRW-808 (FR-5) — came too late to cook from the screen: the words, never the colour alone. */}
                  {c.checkWithCounter ? (
                    <span className="kd-check" title={t('checkWithCounterHint')}>
                      {t('checkWithCounter')}
                    </span>
                  ) : null}
                  {/* Jira GRW-808 (review #3) — the till printed it with no internet: the kitchen has the paper. Words, never the grey alone. */}
                  {c.onPaper ? (
                    <span className="kd-paper" title={t('onPaperHint')}>
                      {t('onPaper')}
                    </span>
                  ) : null}
                  {/* Laptop sweep 2026-11-22 — who and how long travel as one piece: beside the table when there is room, on
                      their own line under it when not ("T10 · T… Arj…" at 1366), so the table is never the part that is cut. */}
                  <span className="kd-card-when">
                    {/* Jira GRW-730 — whom to ask about a dish. A long name gives way (…) before the minutes ever do. */}
                    {sentBy ? (
                      <>
                        <span className="kd-card-by" title={forGuest ? sentBy : t('sentBy', { name: sentBy })}>
                          {sentBy}
                        </span>
                        <span className="kd-card-dot" aria-hidden="true">
                          ·
                        </span>
                      </>
                    ) : null}
                    <span className="kd-card-age">
                      {/* Review #4 — late is said with a clock and words, never by the amber alone. */}
                      {c.late ? (
                        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                          <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : null}
                      {t(ageKey(c.late, mins), { min: mins })}
                    </span>
                  </span>
                </div>
                {/* Owner, 2026-11-17 — "the kitchen has no option to view if the order is dine in or take away": its own line, the word
                    always written out, on every ticket and every width. Plate it or pack it is the cook's second question. */}
                {c.orderType ? (
                  <span className={`kd-card-type is-${c.orderType}`}>
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
                      <path d={TYPE_ICON[c.orderType]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t(`type.${c.orderType}`)}
                  </span>
                ) : null}
                <ul className="kd-dishes">
                  {c.dishes.map((d) => (
                    <li key={d.id} className={`kd-dish${d.done ? ' is-done' : ''}${d.cancelled ? ' is-off' : ''}`}>
                      <button
                        type="button"
                        className="kd-dish-btn"
                        aria-pressed={d.done}
                        disabled={d.cancelled}
                        onClick={() => void tick(c, d.id, !d.done)}
                      >
                        {/* Review #3 — the row says it can be ticked: a circle that fills when the dish is done. */}
                        <span className="kd-tick" aria-hidden="true">
                          {d.done ? (
                            <svg viewBox="0 0 24 24" width="16" height="16" focusable="false">
                              <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          ) : null}
                        </span>
                        <span className="kd-qty">{d.qty} ×</span>
                        <span className="kd-dish-name">
                          {(() => {
                            const p = portionParts(d.name, d.size);
                            return p.size ? (
                              <>
                                {p.before} · <strong className="kd-portion">{p.size}</strong>
                                {p.after}
                              </>
                            ) : (
                              d.name
                            );
                          })()}
                        </span>
                        {/* Jira GRW-733 — on an all-stations screen, whose dish it is. */}
                        {station === null && d.station ? <span className="kd-station">{d.defaultStation ? t('kitchenStation') : d.station}</span> : null}
                        {d.isNew && !c.onPaper ? <span className="kd-new">{t('new')}</span> : null}
                        {d.onPaper && !c.onPaper ? <span className="kd-paper">{d.tillSlip ? t('onPaperSlip', { slip: d.tillSlip }) : t('onPaper')}</span> : null}
                        {d.cancelled ? <span className="kd-off">{t('cancelled')}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn kd-ready" onClick={() => void ready(c)}>
                  {t('ready')}
                </button>
              </li>
            );
          })}
        </ul>
        </>
      )}

      {undo ? (
        <div className="kd-undo" role="status">
          <span>{undo.text}</span>
          {undo.canUndo ? (
            <button type="button" className="btn btn-ghost" onClick={() => void doUndo()}>
              {t('undo')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
