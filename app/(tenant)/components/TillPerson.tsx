'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useDialog } from '../../shared/a11y/useDialog';
import { api, ApiError } from '../lib/api';
import { deviceKey, madeDeviceKey } from '../lib/offline-bills';
import { useNoInternet } from '../lib/no-internet';
import { atTill, pickEndsAt, pickHolds, type Picked } from '../lib/at-till';
import { lastServerAnswer, onServerAnswer } from '../lib/server-answer';
import { activePerson, checkPin, clearActive, enrolHere, enrolOnBack, enrolOnce, keepPinCheck, onActive, peopleHere, PIN_TRIES, type PersonShown } from '../lib/till-people';
import { useSession } from './SessionProvider';

/**
 * Jira GRW-803 (FR-6, FR-7) — who takes the money at this till, and a change of person with no internet: their name, then their 4-digit
 * till PIN. The one signed in needs none: it is their sign-in.
 */

let shown: Picked | null = null;
let version = 0;
const watchers = new Set<() => void>();
function tell() {
  version += 1;
  for (const w of watchers) w();
}
/**
 * Review of GRW-803 (C2) — with the internet back, the one signed in has the till: a person picked offline is not brought back by a reload.
 * Round 3 (#5) — "back" is an answer of the server that came after the pick (`server-answer.ts`), never `navigator.onLine` or a page load:
 * reloaded on Wi-Fi with no internet, the till stays with the person picked.
 */
function giveBack(tenantId: string) {
  void clearActive(tenantId);
  if (shown) {
    shown = null;
    tell();
  }
}
function load(tenantId: string | null) {
  if (!tenantId) return;
  void activePerson(tenantId).then((p) => {
    // Round 4 (Medium) — or the pick is past its time (8 hours, or the end of its day).
    if (p && (lastServerAnswer() > p.at || !pickHolds(p.at))) return giveBack(tenantId);
    if (!p && !shown) return;
    shown = p ? { tenantId, userId: p.userId, name: p.name, at: p.at } : null;
    tell();
  });
}
const subscribe = (w: () => void) => {
  watchers.add(w);
  return () => watchers.delete(w);
};

/** The one at the till now: picked with a PIN, else the one signed in. The pick holds until the server answers after it. */
export function useTillPerson(): { userId: string | null; name: string | null; picked: boolean } {
  const session = useSession();
  const tenantId = session?.tenantId ?? null;
  useSyncExternalStore(subscribe, () => version, () => 0);
  useEffect(() => {
    load(tenantId);
    return onActive(() => load(tenantId));
  }, [tenantId]);
  // The server answered: the sign-in takes the till again, whether or not the one picked was read yet (C2, round 3 #5).
  useEffect(() => {
    if (!tenantId) return;
    return onServerAnswer(() => {
      if (shown?.tenantId === tenantId) giveBack(tenantId);
      else load(tenantId);
    });
  }, [tenantId]);
  // Round 4 (Medium) — at the pick's end the till goes back to the one signed in, on screen too; `atTill` asks the time on every read.
  const endsAt = shown && shown.tenantId === tenantId ? pickEndsAt(shown.at) : null;
  // Round 4 (L1) — read past its end (a tab asleep through it): the row and its key go at once, not at the next server answer.
  const over = endsAt !== null && !pickHolds(shown!.at);
  useEffect(() => {
    if (over && tenantId) giveBack(tenantId);
  }, [over, tenantId]);
  useEffect(() => {
    if (endsAt === null || !tenantId) return;
    const timer = setTimeout(() => giveBack(tenantId), Math.max(0, Math.min(endsAt - Date.now(), 2_147_000_000)));
    return () => clearTimeout(timer);
  }, [endsAt, tenantId]);
  // Round 4 (C3) — the stored pick alone, not the internet: cleared by a server answer after it, or by its time.
  return atTill(shown, tenantId, session);
}

/** FR-3 — while online, this person's own key on this browser, once a page load. `till`: this page is a till, and may make the browser one. */
export function useEnrolHere(till: boolean, sends: boolean): void {
  const session = useSession();
  const online = !useNoInternet();
  // Round 2 (R4 a) — the internet came back: asked again, so this till has the keys of now before anybody signs out.
  const away = useRef(false);
  useEffect(() => {
    if (!online) {
      away.current = true;
      return;
    }
    if (away.current) {
      away.current = false;
      enrolOnBack();
    }
    if (!sends || !session?.tenantId || !session.userId) return;
    const device = till ? deviceKey() : madeDeviceKey();
    if (!device) return;
    void enrolOnce({ tenantId: session.tenantId, userId: session.userId, name: session.name ?? null, heldTo: session.heldTo ?? null }, device);
  }, [online, sends, till, session?.tenantId, session?.userId, session?.name, session?.heldTo]);
}

/** The cashier's name on the till bar with no internet, and the way to hand the till over. */
export function TillPersonLine() {
  const t = useTranslations('tillPerson');
  const person = useTillPerson();
  const [open, setOpen] = useState(false);
  return (
    <p className="otb-line tp-line">
      <span className="tp-who">{t('cashier', { name: person.name ?? t('noName') })}</span>
      <button type="button" className="btn btn-ghost tp-change" onClick={() => setOpen(true)}>
        {t('change')}
      </button>
      {open ? <TillPersonDialog onClose={() => setOpen(false)} /> : null}
    </p>
  );
}

const IconBack = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M21 5H9l-6 7 6 7h12zM17 9l-6 6M11 9l6 6" />
  </svg>
);

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

export function TillPersonDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('tillPerson');
  const session = useSession();
  const tenantId = session?.tenantId ?? null;
  const [people, setPeople] = useState<PersonShown[] | null>(null);
  const [who, setWho] = useState<PersonShown | null>(null);
  const [pin, setPin] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose });
  useEffect(() => {
    if (tenantId) void peopleHere(tenantId).then((all) => setPeople(all.filter((p) => p.userId !== session?.userId)));
  }, [tenantId, session?.userId]);

  const pick = (p: PersonShown) => {
    setSaid(p.locked ? t('locked') : p.pinSet ? null : t('noPin'));
    setPin('');
    setWho(p);
  };
  const back = async () => {
    if (tenantId) await clearActive(tenantId);
    onClose();
  };
  const press = async (key: (typeof KEYS)[number]) => {
    if (!who || !tenantId || busy || who.locked || !who.pinSet) return;
    if (key === 'del') return setPin((p) => p.slice(0, -1));
    const next = (pin + key).slice(0, 4);
    setPin(next);
    if (next.length < 4) return;
    const device = madeDeviceKey();
    setBusy(true);
    const answer = device ? await checkPin(tenantId, who.userId, next, device) : 'unknown';
    setBusy(false);
    setPin('');
    // Right: `checkPin` has given them the till, with their key opened by this PIN.
    if (answer === 'ok') return onClose();
    if (answer === 'locked') {
      setWho({ ...who, locked: true });
      setPeople((all) => all?.map((p) => (p.userId === who.userId ? { ...p, locked: true } : p)) ?? null);
      return setSaid(t('locked'));
    }
    if (answer === 'wrong') {
      setPeople(await peopleHere(tenantId).then((all) => all.filter((p) => p.userId !== session?.userId)));
      return setSaid(t('wrong'));
    }
    setSaid(answer === 'no_pin' ? t('noPin') : t('signInFirst'));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-fit tp-modal" role="dialog" aria-modal="true" aria-label={t('title')} ref={ref} onClick={(e) => e.stopPropagation()}>
        <h3>{who ? (who.name ?? t('noName')) : t('title')}</h3>
        <div className="modal-body">
          {!who ? (
            <>
              <ul className="tp-people">
                <li>
                  <button type="button" className="tp-person" onClick={() => void back()}>
                    {t('signedIn', { name: session?.name ?? t('noName') })}
                  </button>
                </li>
                {(people ?? []).map((p) => (
                  <li key={p.userId}>
                    <button type="button" className="tp-person" onClick={() => pick(p)}>
                      {p.name ?? t('noName')}
                      {p.locked ? <span className="tp-note"> {t('lockedShort')}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="tp-hint">{t('notListed')}</p>
            </>
          ) : (
            <>
              <p className="tp-dots" aria-label={t('pinTyped', { n: pin.length })}>
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className={`tp-dot${i < pin.length ? ' is-on' : ''}`} aria-hidden="true" />
                ))}
              </p>
              {said ? (
                <p className="tp-said" role="alert">
                  {said}
                </p>
              ) : (
                <p className="tp-hint">{t('typePin', { n: PIN_TRIES })}</p>
              )}
              <div className="tp-keys" role="group" aria-label={t('pin')}>
                {KEYS.map((key, i) =>
                  key === '' ? (
                    <span key={i} />
                  ) : (
                    <button key={key} type="button" className="tp-key" disabled={busy || who.locked || !who.pinSet} aria-label={key === 'del' ? t('delete') : key} onClick={() => void press(key)}>
                      {key === 'del' ? <IconBack /> : key}
                    </button>
                  ),
                )}
              </div>
            </>
          )}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={who ? () => setWho(null) : onClose}>
            {who ? t('back') : t('close')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * FR-6 — the person's own till PIN, set with the internet on: in the account menu, beside their name. Review of GRW-803 (S5): it is set with
 * the PIN they have now, or with none yet, their account password; (S4) and it says not to use a bank or card PIN.
 */
export function TillPinItem() {
  const t = useTranslations('tillPerson');
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [proof, setProof] = useState('');
  // What the server asks for: the PIN of now when this phone knows of one, else the password; the server's answer corrects it.
  const [need, setNeed] = useState<'currentPin' | 'password'>('password');
  // Round 2 (R3) — they have one: the password stands in for a PIN they forgot.
  const [hasPin, setHasPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  useEffect(() => {
    if (!open || !session?.tenantId || !session.userId) return;
    void peopleHere(session.tenantId, 0).then((all) => {
      const set = all.find((p) => p.userId === session.userId)?.pinSet === true;
      setHasPin(set);
      setNeed(set ? 'currentPin' : 'password');
    });
  }, [open, session?.tenantId, session?.userId]);
  if (!session?.tenantId || !session.userId || !['owner', 'manager', 'receptionist', null, undefined].includes(session.role)) return null;
  const save = async () => {
    if (busy) return;
    if (!/^\d{4}$/.test(pin)) return setSaid({ ok: false, words: t('pinDigits') });
    if (!proof) return setSaid({ ok: false, words: need === 'currentPin' ? t('pinCurrentNeeded') : t('pinPasswordNeeded') });
    setBusy(true);
    setSaid(null);
    const device = madeDeviceKey();
    try {
      const done = await api.setTillPin(pin, device, need === 'currentPin' ? { currentPin: proof } : { password: proof });
      if (done.pin) await keepPinCheck(session.tenantId!, session.userId!, done.pin);
      // S1 (c) — a new key on this phone, closed with the new PIN.
      if (device) await enrolHere({ tenantId: session.tenantId!, userId: session.userId!, name: session.name ?? null, heldTo: session.heldTo ?? null }, device, true);
      setPin('');
      setProof('');
      setNeed('currentPin');
      setHasPin(true);
      setSaid({ ok: true, words: t('pinSaved') });
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { why?: string; error?: string; need?: 'currentPin' | 'password' } | null) : null;
      if (body?.need) {
        setNeed(body.need);
        if (body.need === 'currentPin') setHasPin(true);
        setProof('');
      }
      const words =
        body?.error === 'wrong_current_pin' ? t('pinCurrentWrong')
        : body?.error === 'invalid_credentials' ? t('pinPasswordWrong')
        : body?.error === 'pin_locked' ? t('pinLocked')
        : body?.error === 'password_not_checked' ? t('pinPasswordNotChecked')
        : body?.error === 'provider_unavailable' ? t('pinServiceDown')
        : body?.error === 'too_many_attempts' ? t('pinTooMany')
        : body?.error === 'too_many_pin_changes' ? t('pinChangesToday')
        : body?.need === 'currentPin' ? t('pinCurrentNeeded')
        : body?.need === 'password' ? t('pinPasswordNeeded')
        : body?.why === 'easy' ? t('pinEasy')
        : body?.why === 'phone' ? t('pinPhone')
        : body?.why === 'digits' ? t('pinDigits')
        : t('pinFailed');
      setSaid({ ok: false, words });
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button type="button" className="acct-item" onClick={() => setOpen(true)}>
        {t('pinTitle')}
      </button>
    );
  return (
    <div className="acct-form">
      <label htmlFor="acct-till-pin-proof">{need === 'currentPin' ? t('pinCurrent') : t('pinPassword')}</label>
      <input
        id="acct-till-pin-proof"
        type="password"
        inputMode={need === 'currentPin' ? 'numeric' : undefined}
        autoComplete={need === 'currentPin' ? 'off' : 'current-password'}
        maxLength={need === 'currentPin' ? 4 : 256}
        value={proof}
        disabled={busy}
        onChange={(e) => {
          setProof(need === 'currentPin' ? e.target.value.replace(/\D/g, '').slice(0, 4) : e.target.value);
          setSaid(null);
        }}
      />
      {hasPin ? (
        <button
          type="button"
          className="btn-ghost tp-proof-switch"
          disabled={busy}
          onClick={() => {
            setNeed(need === 'currentPin' ? 'password' : 'currentPin');
            setProof('');
            setSaid(null);
          }}
        >
          {need === 'currentPin' ? t('pinForgot') : t('pinUseCurrent')}
        </button>
      ) : null}
      <label htmlFor="acct-till-pin">{t('pinNew')}</label>
      <p className="acct-hint">{t('pinBody')}</p>
      <p className="acct-hint">{t('pinNotBank')}</p>
      <input
        id="acct-till-pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        maxLength={4}
        value={pin}
        disabled={busy}
        onChange={(e) => {
          setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
          setSaid(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save();
        }}
      />
      {said ? (
        <div role={said.ok ? 'status' : 'alert'} className={said.ok ? 'acct-done' : 'field-error'}>
          {said.words}
        </div>
      ) : null}
      <div className="acct-form-actions">
        <button type="button" className="btn" disabled={busy || pin.length !== 4 || !proof} onClick={() => void save()}>
          {t('pinSave')}
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => setOpen(false)}>
          {t('close')}
        </button>
      </div>
    </div>
  );
}
