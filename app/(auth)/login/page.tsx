'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { PasswordInput } from './PasswordInput';
import { GrowzaMark } from '../../(tenant)/components/GrowzaMark';
import { PhoneField } from '../../(tenant)/components/PhoneField';
import { toStoredPhone } from '../../(tenant)/lib/phone';
import { rememberLang, type Lang } from '../../(tenant)/lib/lang';
import { sendOwedSignOut, signedIn } from '../../(tenant)/lib/sign-out-owed';
import { forgetOnSignOut } from '../../(tenant)/lib/till-people';
import { localiseApiMessage } from '../../(tenant)/lib/api-messages';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';

/**
 * Jira GRW-66 · GRW-160 — where a salon owner signs in.
 *
 * Posts to `/api/v1/auth/login` (GRW-159) **same-origin**, through Next's
 * `/api/:path*` rewrite. That detail is the whole reason this works: the
 * browser sees the response as coming from the dashboard's own origin, so the
 * `Set-Cookie` is stored against it. Calling the API's port directly would set
 * the cookie on a different origin and the dashboard would never send it.
 *
 * The token is never touched here. It arrives as an `HttpOnly` cookie the
 * browser attaches by itself (BR-02) — unlike the admin plane, which keeps its
 * token in `sessionStorage` because every admin page is a client component.
 */
/**
 * C2 — the customers this device keeps are closed unless the server says somebody is signed in here: `/api/v1/me` answers 401, or it cannot
 * be asked (no internet, a 5xx; round 3, L3).
 */
async function forgetIfNobody(): Promise<'nobody' | 'someone' | 'unknown'> {
  const status = await fetch('/api/v1/me', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.status, () => 0);
  if (status !== 401 && status !== 0 && status < 500) return 'someone';
  await forgetOnSignOut();
  return status === 401 ? 'nobody' : 'unknown';
}

export default function LoginPage() {
  const t = useTranslations('auth.login');
  const ta = useTranslations('auth');
  // Owner, 2026-11-24 — "add growza logo on login screen": the sidebar's mark and name, above both forms here.
  const brand = (
    <div className="login-brand">
      <GrowzaMark size={44} />
      <span className="login-brand-word">{ta('productName')}</span>
    </div>
  );
  const locale = useLocale();
  /** A visitor on a new device has no language cookie yet, so the sign-in card lets them pick one. */
  const chooseLang = (lang: Lang) => {
    if (lang === locale) return;
    rememberLang(lang);
    window.location.reload();
  };
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Jira GRW-233 — a newly enrolled owner signs in with the one-time password
   * Growza gave them, and the API answers 409 `password_change_required`. The
   * card then asks for their own password (twice) and posts it with the
   * one-time one to /auth/first-password, which signs them in.
   */
  const [temporary, setTemporary] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const ready = toStoredPhone(phone) !== null && password.length > 0;
  /*
   * Review of GRW-803 (S6) — nobody is signed in: what this device keeps of customers is closed, as at a sign-out, however the session ended
   * (a cookie that ran out, a browser started again). Waited for before a new sign-in.
   * Round 2 (C2) — not when the server says somebody is: this page opened in a second tab beside a signed-in one changes nothing of it.
   * Round 3 (L3) — when it cannot say (no internet), at once too: a phone left on this page offline keeps nothing readable.
   */
  const [forgotten] = useState(() => (typeof window === 'undefined' ? Promise.resolve('someone' as const) : forgetIfNobody()));

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading || !ready) return;
    setLoading(true);
    setError(null);

    try {
      await forgotten;
      await sendOwedSignOut();
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        /*
         * GRW-199 — the field holds ten NATIONAL digits; the API matches on the
         * stored `+91…` form. Sending `phone.trim()` sent "9876500001" against
         * an account stored as "+919876500001" and the sign-in simply said the
         * number or password was wrong.
         *
         * Caught by the device sweep's setup, which signs in for real. Every
         * one of the 154 viewport tests depends on this one request.
         */
        body: JSON.stringify({ phone: toStoredPhone(phone) ?? phone.trim(), password }),
      });

      if (res.status === 409) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (body?.error === 'password_change_required') {
          setTemporary(password);
          setPassword('');
          setLoading(false);
          return;
        }
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { detail?: string; error?: string } | null;
        // BR-04 — the API's own words. It answers generically on purpose
        // (GRW-159 FR-02) and rewording it here is how a leak gets put back.
        // Translated, not reworded: `localiseApiMessage` swaps a sentence for the same sentence in Hindi from a
        // fixed table and leaves anything it does not know exactly as the server said it. Without it a Hindi page
        // told a mistyped password in English. A bare code (`body.error`) is never a sentence, so it is not looked up.
        setError(body?.detail ? localiseApiMessage(body.detail, locale) : (body?.error ?? t('errors.failed')));
        setPassword('');
        setLoading(false);
        return;
      }

      /**
       * A full page load, deliberately, and NOT `router.refresh()` then
       * `router.push()` — those two race, and the refresh wins (the same bug
       * this cost us on sign-out). The dashboard's pages are server-rendered
       * and Next may be holding renders made before this cookie existed;
       * `location.assign` guarantees none of them survive, where `refresh()`
       * only tries to.
       *
       * `replace`, so the sign-in screen leaves the history: pressing Back
       * from the dashboard should take an owner out of the app, not show them
       * a login form for the session they are already inside.
       */
      signedIn();
      window.location.replace('/');
    } catch {
      setError(t('errors.unreachable'));
      setPassword('');
      setLoading(false);
    }
    /**
     * No `finally { setLoading(false) }`. On the success path the browser is
     * already navigating away, and re-enabling the form in the meantime just
     * offers a second submit of credentials that have already been accepted.
     * Each path that STAYS on this page clears it for itself.
     */
  }

  async function onChoosePassword(event: React.FormEvent) {
    event.preventDefault();
    if (loading || temporary === null) return;
    if (newPassword.length < 8) {
      setError(t('errors.min8'));
      return;
    }
    if (newPassword !== confirm) {
      setError(t('errors.mismatch'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await sendOwedSignOut();
      const res = await fetch('/api/v1/auth/first-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: toStoredPhone(phone) ?? phone.trim(), temporaryPassword: temporary, newPassword }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { detail?: string; error?: string } | null;
        setError(body?.detail ? localiseApiMessage(body.detail, locale) : t('errors.firstFailed'));
        // A refused one-time password cannot be retried from here; start again.
        if (body?.error === 'invalid_credentials') setTemporary(null);
        setLoading(false);
        return;
      }
      signedIn();
      window.location.replace('/');
    } catch {
      setError(t('errors.unreachable'));
      setLoading(false);
    }
  }

  if (temporary !== null) {
    return (
      <main className="login-page">
        <form className="login-card" onSubmit={onChoosePassword}>
          {brand}
          <div className="login-head">
            <h1>{t('choose.title')}</h1>
            <p>{t('choose.intro')}</p>
          </div>

          <div className="field">
            <label htmlFor="login-new-password">{t('choose.newPassword')}</label>
            <PasswordInput
              id="login-new-password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setError(null);
              }}
              disabled={loading}
              autoFocus={autoFocusField()}
            />
          </div>
          <div className="field">
            <label htmlFor="login-confirm-password">{t('choose.again')}</label>
            <PasswordInput
              id="login-confirm-password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value);
                setError(null);
              }}
              disabled={loading}
            />
          </div>

          {error ? (
            <p className="field-error login-error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="btn login-submit" type="submit" disabled={loading || !newPassword || !confirm}>
            {loading ? t('choose.saving') : t('choose.save')}
          </button>

          <button
            type="button"
            className="login-back"
            onClick={() => {
              setTemporary(null);
              setNewPassword('');
              setConfirm('');
              setError(null);
            }}
          >
            {t('choose.differentNumber')}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={onSubmit}>
        {brand}
        <div className="login-head">
          <h1>{t('title')}</h1>
          <p>{t('tagline')}</p>
        </div>

        {/* GRW-199 — the same field as everywhere else. Signing in with a
            number typed one way and stored another is the login half of the
            duplicate-client problem: the account is found by exact match. */}
        <PhoneField
          id="login-phone"
          label={t('phone')}
          required
          value={phone}
          onChange={setPhone}
          disabled={loading}
        />

        <div className="field">
          <label htmlFor="login-password">{t('password')}</label>
          <PasswordInput
            id="login-password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loading}
          />
        </div>

        {/* `role="alert"` so a screen reader announces a failed sign-in, which
            is otherwise a silent change three fields away from the focus. */}
        {error ? (
          <p className="field-error login-error" role="alert">
            {error}
          </p>
        ) : null}

        <button className="btn login-submit" type="submit" disabled={!ready || loading}>
          {loading ? t('signingIn') : t('submit')}
        </button>

        {/* Owner, 2026-11-24 — the "ask whoever set up your account" line is gone; a forgotten password gets its own
            way back with the SMS code (GRW-561), parked until DLT is approved. */}
        <div className="login-foot login-lang" role="group" aria-label={ta('language')}>
          <button type="button" lang="en" aria-pressed={locale === 'en'} onClick={() => chooseLang('en')}>
            {/* i18n-ok: a language is named in its own language */}
            English
          </button>
          <button type="button" lang="hi" aria-pressed={locale === 'hi'} onClick={() => chooseLang('hi')}>
            हिन्दी
          </button>
        </div>
      </form>
    </main>
  );
}
