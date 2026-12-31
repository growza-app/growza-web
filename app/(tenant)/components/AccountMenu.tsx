'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import Link from '../../shared/AppLink';
import { useRouter } from 'next/navigation';
import { api } from '../lib/api';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import { homeCopy } from '../lib/home-copy';
import { putAvatar, putName, saveLang, type Lang } from '../lib/lang';
import { useLabels } from './LabelsProvider';
import { useSession } from './SessionProvider';
import { SignOutButton } from './SignOutButton';
import { TillPinItem } from './TillPerson';
import { useQuickExpense } from './QuickExpense';
import { AVATAR_KEYS, ClientCartoon } from './ClientCartoon';
import { IconClose, IconHelp, IconLogout } from './icons';

/**
 * Jira GRW-63 · GRW-202 — the avatar in the header, which did nothing.
 *
 * It was a `<div>` with a letter in it on every screen in the product: it looks
 * exactly like the account button every other web app puts there, and it had no
 * handler. A control that looks pressable and is not teaches people that the
 * product is broken in ways they then stop reporting.
 *
 * It answers the two questions somebody clicks an avatar for: who am I signed
 * in as, and how do I change my password.
 *
 * ## Jira GRW-306 — everything about *you*, in one place
 *
 * Role, the number you sign in with, language, Change password and Sign out.
 * Language is here rather than in the Home header because it is a setting
 * changed once, and it is now reachable from every screen instead of only Home.
 * On a phone it opens as a bottom sheet; from 861px it is the small card it was.
 *
 * It is a real modal now: focus moves in, Tab stays inside, Escape closes and
 * focus goes back to the avatar.
 */

/** Each role's name and one-line description are `chrome.account.roles.<role>`. */
const ROLES = ['owner', 'manager', 'receptionist', 'staff'] as const;
type Role = (typeof ROLES)[number];

export function AccountMenu() {
  /**
   * GRW-203 — from the layout's own `/me`, not a fetch of its own.
   *
   * The first version took an `initial` prop and looked the rest up when
   * opened. Two things were wrong. `initial` was optional on `PageHeader` and
   * ELEVEN OF FOURTEEN screens never passed it, so the account button did not
   * exist on most of the product — which is exactly how it was reported:
   * "clicking the name icon does nothing", on a page with no icon to click.
   * And re-fetching `/me` duplicated a request the layout had already made.
   */
  const t = useTranslations('chrome.account');
  const session = useSession();
  const labels = useLabels();
  const router = useRouter();
  const dialogId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [naming, setNaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [nameError, setNameError] = useState(false);
  /* Owner, 2026-11-26 — the picture they pick, shown at once; `undefined` = whatever the account says. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [pictureError, setPictureError] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Focus follows what the dialog is showing. It used to move only when the menu opened, so
  // pressing "Change password" (which unmounts the focused button), Cancel, a finished save, or
  // a save disabling the inputs all dropped it onto <body> — outside the Tab trap, behind an
  // aria-modal dialog. The form's first field when there is a form; the dialog otherwise.
  useEffect(() => {
    if (!open || busy) return;
    if (changing && !done) document.getElementById('acct-current')?.focus();
    else dialogRef.current?.focus();
  }, [open, changing, done, busy]);

  // Jira GRW-789 — Add expense, for whoever may (owner, manager, desk), in every kind of business.
  const expense = useQuickExpense();
  const tx = useTranslations('expenses');

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
    setChanging(false);
    setNaming(false);
    setCurrent('');
    setNext('');
    setError(null);
    setDone(false);
  };

  const role: Role = (ROLES as readonly string[]).includes(session?.role ?? '') ? (session!.role as Role) : 'owner';

  const name = session?.name ?? null;

  const saveName = async () => {
    const value = draft.trim();
    if (!value || busy) return;
    setBusy(true);
    setNameError(false);
    const ok = await putName(value);
    setBusy(false);
    if (!ok) return setNameError(true);
    setNaming(false);
    router.refresh();
  };

  const avatar = picked === undefined ? (session?.avatar ?? null) : picked;
  const faceId = session?.phone ?? name ?? session?.businessName ?? 'me';
  /* Kept on the account (owner, 2026-11-26: "save it on the account"), so it follows them to every phone. Shown at
     once; if the save fails the picture goes back to what the account holds and says so. */
  const choosePicture = async (next: string | null) => {
    if (next === avatar) return;
    setPicked(next);
    setPictureError(false);
    if (await putAvatar(next)) router.refresh();
    else {
      setPicked(undefined);
      setPictureError(true);
    }
  };

  const lang: Lang = session?.lang ?? 'en';
  const home = homeCopy(lang, labels);

  const chooseLang = (next: Lang) => {
    if (next === lang) return;
    // Jira GRW-329 — kept on the account, so it survives this browser. Not
    // awaited: the cookie inside `saveLang` is written synchronously before the
    // request, so the refresh below already renders in the new language.
    void saveLang(next);
    router.refresh();
  };

  const keepFocusInside = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])') ?? []).filter((n) => n.offsetParent !== null);
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.changePassword({ currentPassword: current, newPassword: next });
      setDone(true);
      setCurrent('');
      setNext('');
    } catch (err) {
      // The API's own sentence, which distinguishes a wrong current password
      // from one the pool refused — two different things for the person to do.
      setError(err instanceof Error ? err.message : t('changeFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acct">
      <button
        ref={triggerRef}
        type="button"
        className="avatar-lg acct-trigger"
        // Jira GRW-412 — a name that does not change with the language, for the device specs (the label is translated).
        data-testid="account-menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-label={t('menuAndAccount')}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {/*
          Emerald v3 (owner, 2026-11-14: "even if the user has not added an image, show the animated icon") — the same
          drawn face the client list gives a client, picked from the person's own number so it is theirs on every
          device; and on a laptop their name and role beside it, as the shot's header has. Nobody has a photo yet.
        */}
        <ClientCartoon id={faceId} choice={avatar} className="acct-face" />
        <span className="acct-trigger-text">
          <strong>{name ?? t(`roles.${role}.name`)}</strong>
          <span>{name ? t(`roles.${role}.name`) : (session?.phone ?? '')}</span>
        </span>
      </button>

      {open && (
        <>
          <div className="acct-scrim" onClick={close} aria-hidden="true" />
          <div ref={dialogRef} id={dialogId} className="acct-menu" role="dialog" aria-modal="true" aria-label={t('menuAndAccount')} tabIndex={-1} onKeyDown={keepFocusInside}>
            <div className="acct-head">
              <button type="button" className="acct-close acct-phone-only" aria-label={t('closeAccountMenu')} onClick={close}>
                <IconClose />
              </button>
              {name ? <div className="acct-name">{name}</div> : null}
              <div className={name ? 'acct-role-line' : 'acct-role'}>{t(`roles.${role}.name`)}</div>
              {name ? null : <div className="acct-sub">{t(`roles.${role}.sub`)}</div>}
              {/* The number, because it is what they sign in with (GRW-198) —
                  not an email, which this product never uses as a credential. */}
              {session?.phone && <div className="acct-phone">{session.phone}</div>}
              {session?.businessName && <div className="acct-biz">{session.businessName}</div>}
            </div>

            {!changing ? (
              <div className="acct-actions">
                {/*
                  * The one way to Help on a desktop. It was only on the phone's More tab, and the sidebar
                  * never got the matching row, so the screen existed for every role and had no link here.
                  * First, above the language switch: it is the thing somebody opens this menu for when they
                  * are stuck, and the switch is a setting changed once.
                  */}
                <Link href="/help" className="acct-item acct-help" onClick={close}>
                  <IconHelp />
                  {t('help')}
                </Link>
                {expense.mayAdd ? (
                  <button
                    type="button"
                    className="acct-item acct-expense"
                    onClick={() => {
                      close();
                      expense.open();
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
                      <path d="M9 8h6M9 12h6" />
                    </svg>
                    {tx('add')}
                  </button>
                ) : null}
                <div className="acct-lang" role="group" aria-label={home.langToggleLabel}>
                  <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => chooseLang('en')}>
                    {/* i18n-ok: a language is named in its own language */}
                    English
                  </button>
                  <button type="button" lang="hi" aria-pressed={lang === 'hi'} onClick={() => chooseLang('hi')}>
                    हिन्दी
                  </button>
                </div>
                <div className="acct-pictures">
                  <div className="acct-pictures-label" id={`${dialogId}-pic`}>
                    {t('yourPicture')}
                  </div>
                  <div className="acct-pictures-row" role="group" aria-labelledby={`${dialogId}-pic`}>
                    {([null, ...AVATAR_KEYS] as const).map((key) => (
                      <button
                        key={key ?? 'auto'}
                        type="button"
                        className="acct-picture"
                        aria-pressed={avatar === key}
                        aria-label={t(key === null ? 'pictureAuto' : `picture.${key}`)}
                        onClick={() => void choosePicture(key)}
                      >
                        <ClientCartoon id={faceId} choice={key} className="acct-picture-face" />
                      </button>
                    ))}
                  </div>
                  {pictureError && <div role="alert" className="field-error">{t('pictureFailed')}</div>}
                </div>
                {naming ? (
                  <div className="acct-form acct-name-form">
                    <label htmlFor="acct-name">{t('yourName')}</label>
                    <input
                      id="acct-name"
                      type="text"
                      autoComplete="name"
                      maxLength={60}
                      value={draft}
                      disabled={busy}
                      autoFocus={autoFocusField()}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        setNameError(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveName();
                      }}
                    />
                    {nameError && <div role="alert" className="field-error">{t('nameFailed')}</div>}
                    <div className="acct-form-actions">
                      <button type="button" className="btn" disabled={busy || draft.trim().length === 0} onClick={() => void saveName()}>
                        {busy ? t('saving') : t('saveName')}
                      </button>
                      <button type="button" className="btn-ghost" disabled={busy} onClick={() => setNaming(false)}>
                        {t('cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="acct-item"
                    onClick={() => {
                      setDraft(name ?? '');
                      setNameError(false);
                      setNaming(true);
                    }}
                  >
                    {name ? t('editName') : t('addName')}
                  </button>
                )}
                {/* Jira GRW-803 (FR-6) — the PIN another person of this shop types to bill under this name on a till with no internet. */}
                <TillPinItem />
                <button type="button" className="acct-item" onClick={() => setChanging(true)}>
                  {t('changePassword')}
                </button>
                <SignOutButton className="acct-item acct-signout">
                  <IconLogout />
                  {home.nav.signOut}
                </SignOutButton>
              </div>
            ) : (
              <div className="acct-form">
                {done ? (
                  <p className="acct-done">{t('changed')}</p>
                ) : (
                  <>
                    <label htmlFor="acct-current">{t('currentPassword')}</label>
                    <input
                      id="acct-current"
                      type="password"
                      autoComplete="current-password"
                      value={current}
                      disabled={busy}
                      onChange={(e) => {
                        setCurrent(e.target.value);
                        setError(null);
                      }}
                    />
                    <label htmlFor="acct-new">{t('newPassword')}</label>
                    <input
                      id="acct-new"
                      type="password"
                      autoComplete="new-password"
                      value={next}
                      disabled={busy}
                      onChange={(e) => {
                        setNext(e.target.value);
                        setError(null);
                      }}
                    />
                    <p className="acct-hint">{t('atLeast8')}</p>
                    {error && <div role="alert" className="field-error">{error}</div>}
                    <div className="acct-form-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || current.length === 0 || next.length < 8}
                        onClick={() => void submit()}
                      >
                        {busy ? t('saving') : t('changePassword')}
                      </button>
                      <button type="button" className="btn-ghost" disabled={busy} onClick={() => setChanging(false)}>
                        {t('cancel')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {expense.node}
    </div>
  );
}
