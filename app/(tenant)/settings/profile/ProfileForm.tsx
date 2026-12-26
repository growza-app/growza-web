'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PhoneField } from '../../components/PhoneField';
import { IconCheck, IconChevronRight, IconMapPin, IconPhone, IconShop, IconWhatsApp } from '../../components/icons';
import { fromStoredPhone, toStoredPhone } from '../../lib/phone';
import { api, ApiError, type SettingsSummary } from '../../lib/api';
import { usePhoneProblem } from '../../lib/use-phone-problem';
import { useCloseAfterSave } from '../../lib/close-after-save';
import { useAreas, useMayOpen, useWritable } from '../../components/SessionProvider';
import { hasOrderQueue } from '../../lib/areas';
import { useNouns } from '../../lib/use-nouns';
import { cleanGoogleReviewUrl } from '../../lib/receipt-text';
import { cleanSocialLink, THANK_YOU_NOTE_MAX, type SocialSite } from '../../lib/social-links';
import { LogoCard } from './LogoCard';

/**
 * Jira GRW-226 — Business profile, as a form that fits a laptop and a phone.
 *
 * The first version was one flat column of inline-styled fields, and every
 * text input rendered at the global `min-width: 180px` — so the address was
 * cut off inside a 640px card, the character counters floated at the card's
 * far edge, and on a phone Save was a long scroll away. Now:
 *
 * - four cards a salon owner recognises: logo, the business, where it is, how
 *   to reach it;
 * - fields that fill their column, two to a row on a laptop, one on a phone;
 * - a Save bar pinned to the bottom of the scroll area, disabled until
 *   something has changed, so "did that save?" always has an answer on screen.
 */

/** Each zone's name lives in `settingsProfile.timezones`; the value sent to the API is the IANA name. */
const TIMEZONES = [
  { value: 'Asia/Kolkata', key: 'india' },
  { value: 'Asia/Dubai', key: 'uae' },
  { value: 'Asia/Karachi', key: 'pakistan' },
  { value: 'Asia/Dhaka', key: 'bangladesh' },
  { value: 'Asia/Colombo', key: 'sriLanka' },
  { value: 'Asia/Kathmandu', key: 'nepal' },
] as const;

const NAME_MAX = 50;
const ADDRESS_MAX = 100;
const DESCRIPTION_MAX = 200;

type Fields = {
  name: string;
  timezone: string;
  phone: string;
  description: string;
  googleReviewUrl: string;
  /** Owner, 2026-12-26 — what the WhatsApp bill carries after payment: two pages and the business's own thank-you. */
  instagramUrl: string;
  facebookUrl: string;
  thankYouNote: string;
  /** Jira GRW-713 — a food business's FSSAI licence number, printed on its bills. */
  fssai: string;
  locationName: string;
  addressLine1: string;
  addressCity: string;
};

function isValidGoogleReviewUrl(raw: string): boolean {
  const v = raw.trim();
  if (!v) return true;
  if (v.length > 500 || !/^https:\/\/\S+$/i.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.hostname.startsWith('.') && !u.hostname.endsWith('.');
  } catch {
    return false;
  }
}

/** Jira GRW-713 — 14 digits, as printed on the licence; spaces and dashes typed with it do not count. Empty is fine. */
export function isValidFssai(raw: string): boolean {
  const v = raw.replace(/[\s-]/g, '');
  return v === '' || /^\d{14}$/.test(v);
}

function fieldsOf(s: SettingsSummary): Fields {
  return {
    name: s.tenant.name,
    timezone: s.tenant.timezone,
    // GRW-199 — the field holds ten NATIONAL digits; the stored value is E.164.
    phone: fromStoredPhone(s.tenant.phone),
    description: s.tenant.description,
    googleReviewUrl: cleanGoogleReviewUrl(s.tenant.googleReviewUrl ?? ''),
    instagramUrl: s.tenant.instagramUrl ?? '',
    facebookUrl: s.tenant.facebookUrl ?? '',
    thankYouNote: s.tenant.thankYouNote ?? '',
    fssai: s.tenant.fssaiLicense ?? '',
    locationName: s.location?.name ?? '',
    addressLine1: s.location?.addressLine1 ?? '',
    addressCity: s.location?.addressCity ?? '',
  };
}

export function ProfileForm({
  initial,
  branchCount = 1,
  branchName = null,
}: {
  initial: SettingsSummary;
  branchCount?: number;
  /** Jira GRW-230 — set when a branch is picked: this is that branch's profile. */
  branchName?: string | null;
}) {
  // Jira GRW-76 — a role that can only SEE Settings is not offered the button that saves.
  const writable = useWritable();
  const t = useTranslations('settingsProfile');
  const { customers } = useNouns();
  // Jira GRW-556 (follow-up) — Save finishes the task: back to the list, which says "Saved".
  const closeForm = useCloseAfterSave('/settings');
  const tCommon = useTranslations('common');
  // Jira GRW-713 — a kitchen sells food, and a food business's bills carry its FSSAI number.
  const kitchen = hasOrderQueue(useAreas());
  const [fssaiError, setFssaiError] = useState(false);
  const checkPhone = usePhoneProblem();
  const branchId = initial.scope.locationId;
  const [settings, setSettings] = useState(initial);
  const [savedFields, setSavedFields] = useState<Fields>(() => fieldsOf(initial));
  const [f, setF] = useState<Fields>(() => fieldsOf(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState(false);
  const [reviewUrlError, setReviewUrlError] = useState(false);
  const [socialError, setSocialError] = useState<SocialSite | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setF((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    if (key === 'name') setNameError(false);
    if (key === 'googleReviewUrl') setReviewUrlError(false);
    if ((key === 'instagramUrl' && socialError === 'instagram') || (key === 'facebookUrl' && socialError === 'facebook')) setSocialError(null);
  };
  const dirty = (Object.keys(f) as Array<keyof Fields>).some((k) => f[k] !== savedFields[k]);
  const multiBranch = branchCount > 1;
  // Branches is the owner's alone (Jira GRW-709): a manager is not offered a card that would only send them Home.
  const mayOpenBranches = useMayOpen()('/settings/branches');
  /**
   * Jira GRW-396 — Settings › Business name and logo at a business with several branches: only what the
   * business has once. Its phone and "about" are each branch's now, on the branch's profile.
   */
  const businessOnly = !branchId && multiBranch;

  /** The links as the API stores them (checked before this is called), and the note as typed. */
  const thankYou = () => ({
    instagramUrl: cleanSocialLink('instagram', f.instagramUrl) ?? '',
    facebookUrl: cleanSocialLink('facebook', f.facebookUrl) ?? '',
    thankYouNote: f.thankYouNote,
  });
  const socialField = (site: SocialSite) => {
    const key = site === 'instagram' ? 'instagramUrl' : 'facebookUrl';
    const id = `bp-${site}`;
    const bad = socialError === site;
    return (
      <div className="field bp-span">
        <label htmlFor={id}>
          <span>
            {t(`fields.${site}`)} <span className="field-optional">{tCommon('optional')}</span>
          </span>
        </label>
        <input
          id={id}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={f[key]}
          maxLength={300}
          onChange={(e) => set(key, e.target.value)}
          onBlur={() => {
            if (cleanSocialLink(site, f[key]) === null) setSocialError(site);
          }}
          placeholder={t(`placeholders.${site}`)}
          className={bad ? 'field-invalid' : ''}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? `${id}-error` : `${id}-hint`}
        />
        {bad ? (
          <div role="alert" className="field-error" id={`${id}-error`}>
            {t(`errors.${site}Invalid`)}
          </div>
        ) : null}
        <div className="field-hint" id={`${id}-hint`}>
          {t(`hints.${site}`)}
        </div>
      </div>
    );
  };

  const save = async () => {
    /*
     * Jira GRW-471 — check the number before sending it. A 9-digit phone went through `toStoredPhone(...) ?? ''`,
     * which turned it into "no phone": the stored number was erased and the screen said "saved". Empty still means
     * "no phone"; anything else must be a whole number.
     */
    const phoneProblem = f.phone.trim() ? checkPhone(f.phone) : null;
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }
    if (!businessOnly && !isValidGoogleReviewUrl(f.googleReviewUrl)) {
      setReviewUrlError(true);
      setError(t('errors.googleReviewUrlInvalid'));
      return;
    }
    if (!businessOnly) {
      for (const site of ['instagram', 'facebook'] as const) {
        if (cleanSocialLink(site, site === 'instagram' ? f.instagramUrl : f.facebookUrl) === null) {
          setSocialError(site);
          setError(t(`errors.${site}Invalid`));
          return;
        }
      }
    }
    if (kitchen && !businessOnly && !isValidFssai(f.fssai)) {
      setFssaiError(true);
      setError(t('errors.fssaiInvalid'));
      return;
    }
    if (branchId) {
      // Jira GRW-230 — a branch's name, address, phone and "about". The business's name and logo are not a branch's.
      if (!f.locationName.trim()) {
        setError(t('errors.branchNameEmpty'));
        return;
      }
      setBusy(true);
      setError(null);
      setSaved(false);
      try {
        const { locationName, addressLine1, addressCity, description, googleReviewUrl } = f;
        const updated = await api.updateProfile(
          {
            locationName,
            addressLine1,
            addressCity,
            description,
            googleReviewUrl: cleanGoogleReviewUrl(googleReviewUrl).trim(),
            ...thankYou(),
            phone: toStoredPhone(f.phone) ?? '',
            ...(kitchen ? { fssaiLicense: f.fssai.replace(/[\s-]/g, '') } : {}),
          },
          branchId,
        );
        setSettings(updated);
        setSavedFields(fieldsOf(updated));
        setF(fieldsOf(updated));
        setSaved(true);
        closeForm();
      } catch (e) {
        // The server's own reason for anything it refused — a taken name, a timezone it does not know.
        setError(e instanceof ApiError && e.status < 500 ? e.message : t('errors.saveFailed'));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!f.name.trim()) {
      setNameError(true);
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      // Jira GRW-227 — a multi-branch business edits branches on Settings ›
      // Branches; this screen sends no branch fields at all for it.
      const { locationName, addressLine1, addressCity, fssai, ...business } = f;
      const updated = await api.updateProfile(
        businessOnly
          ? // Jira GRW-474 — and the business's own number: the one WhatsApp number a multi-branch salon has, which
            // Settings › Branches shows. It could not be changed anywhere once a second branch existed.
            { name: f.name, timezone: f.timezone, phone: toStoredPhone(f.phone) ?? '' }
          : {
              ...business,
              googleReviewUrl: cleanGoogleReviewUrl(f.googleReviewUrl).trim(),
              ...thankYou(),
              phone: toStoredPhone(f.phone) ?? '',
              ...(kitchen ? { fssaiLicense: fssai.replace(/[\s-]/g, '') } : {}),
              ...(multiBranch ? {} : { locationName, addressLine1, addressCity }),
            },
      );
      setSettings(updated);
      const next = fieldsOf(updated);
      setSavedFields(next);
      setF(next);
      setSaved(true);
      closeForm();
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : t('errors.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      className={`bp-form ${branchId ? 'bp-form-branch' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="bp-intro">
        <h2 className="bp-title">
          {branchId ? (branchName ? t('branchTitleNamed', { name: branchName }) : t('branchTitleUnnamed')) : businessOnly ? t('titleBusinessOnly') : t('title')}
        </h2>
        <p className="bp-sub">{branchId ? t('subBranch', { customers }) : businessOnly ? t('subBusinessOnly') : t('sub', { customers })}</p>
      </div>

      <div className="bp-columns">
      <div className="bp-col">
      {branchId ? (
        <section className="card bp-card">
          <div className="bp-card-head">
            <span className="bp-card-icon">
              <IconMapPin />
            </span>
            <div className="bp-card-title">{t('cards.thisBranch')}</div>
          </div>
          <div className="bp-grid">
            <div className="field">
              <label htmlFor="bp-location">
                <span>{t('fields.branchName')}</span>
              </label>
              <input id="bp-location" type="text" value={f.locationName} maxLength={50} onChange={(e) => set('locationName', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="bp-city">
                <span>{t('fields.city')}</span>
              </label>
              <input id="bp-city" type="text" value={f.addressCity} onChange={(e) => set('addressCity', e.target.value)} />
            </div>
            <div className="field bp-span">
              <label htmlFor="bp-address">
                <span>{t('fields.address')}</span>
                <span className="field-counter">
                  {f.addressLine1.length}/{ADDRESS_MAX}
                </span>
              </label>
              <input id="bp-address" type="text" value={f.addressLine1} maxLength={ADDRESS_MAX} onChange={(e) => set('addressLine1', e.target.value)} placeholder={t('placeholders.address')} />
            </div>
            <div className="field bp-span">
              <label htmlFor="bp-description">
                <span>
                  {t('fields.aboutBranch')} <span className="field-optional">{tCommon('optional')}</span>
                </span>
                <span className="field-counter">
                  {f.description.length}/{DESCRIPTION_MAX}
                </span>
              </label>
              <textarea id="bp-description" value={f.description} maxLength={DESCRIPTION_MAX} onChange={(e) => set('description', e.target.value)} rows={2} />
            </div>
          </div>
        </section>
      ) : (
      <>
      {/* Jira GRW-728 — upload, take off, and see how it prints on the bill. */}
      <LogoCard settings={settings} onChange={setSettings} />

      <section className="card bp-card">
        <div className="bp-card-head">
          <span className="bp-card-icon">
            <IconShop />
          </span>
          <div className="bp-card-title">{t('cards.yourBusiness')}</div>
        </div>
        <div className="bp-grid">
          <div className="field">
            <label htmlFor="bp-name">
              <span>{t('fields.businessName')}</span>
              <span className="field-counter">
                {f.name.length}/{NAME_MAX}
              </span>
            </label>
            <input
              id="bp-name"
              type="text"
              value={f.name}
              maxLength={NAME_MAX}
              onChange={(e) => set('name', e.target.value)}
              className={nameError ? 'field-invalid' : ''}
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? 'bp-name-error' : undefined}
            />
            {nameError ? (
              <div role="alert" className="field-error" id="bp-name-error">
                {t('errors.nameEmpty')}
              </div>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="bp-timezone">
              <span>{t('fields.timezone')}</span>
            </label>
            <select id="bp-timezone" value={f.timezone} onChange={(e) => set('timezone', e.target.value)}>
              {TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {t(`timezones.${tz.key}`)}
                </option>
              ))}
            </select>
          </div>
          {businessOnly ? null : (
            <div className="field bp-span">
              <label htmlFor="bp-description">
                <span>
                  {t('fields.aboutBusiness')} <span className="field-optional">{tCommon('optional')}</span>
                </span>
                <span className="field-counter">
                  {f.description.length}/{DESCRIPTION_MAX}
                </span>
              </label>
              <textarea
                id="bp-description"
                value={f.description}
                maxLength={DESCRIPTION_MAX}
                onChange={(e) => set('description', e.target.value)}
                rows={3}
                placeholder={t('placeholders.description')}
              />
            </div>
          )}
        </div>
      </section>
      </>
      )}

      </div>
      <div className="bp-col">
      {branchId ? null : multiBranch ? (
        mayOpenBranches ? (
        <a className="card bp-card bp-link-card" href="/settings/branches">
          <span className="bp-card-icon">
            <IconMapPin />
          </span>
          <span className="bp-link-body">
            <span className="bp-card-title">{t('cards.addresses')}</span>
            <span className="field-hint">{t('addressesHint', { count: branchCount })}</span>
          </span>
          <span className="bp-link-chev">
            <IconChevronRight />
          </span>
        </a>
        ) : null
      ) : settings.location ? (
        <section className="card bp-card">
          <div className="bp-card-head">
            <span className="bp-card-icon">
              <IconMapPin />
            </span>
            <div className="bp-card-title">{t('cards.whereYouAre')}</div>
          </div>
          <div className="bp-grid">
            <div className="field">
              <label htmlFor="bp-location">
                <span>{t('fields.branchName')}</span>
              </label>
              <input id="bp-location" type="text" value={f.locationName} onChange={(e) => set('locationName', e.target.value)} placeholder={t('placeholders.branchName')} />
            </div>
            <div className="field">
              <label htmlFor="bp-city">
                <span>{t('fields.city')}</span>
              </label>
              <input id="bp-city" type="text" value={f.addressCity} onChange={(e) => set('addressCity', e.target.value)} />
            </div>
            <div className="field bp-span">
              <label htmlFor="bp-address">
                <span>{t('fields.address')}</span>
                <span className="field-counter">
                  {f.addressLine1.length}/{ADDRESS_MAX}
                </span>
              </label>
              <input id="bp-address" type="text" value={f.addressLine1} maxLength={ADDRESS_MAX} onChange={(e) => set('addressLine1', e.target.value)} placeholder={t('placeholders.address')} />
            </div>
          </div>
        </section>
      ) : null}

      {/* Jira GRW-474 — shown for a multi-branch business too: its number is the business's WhatsApp number. */}
      {(
      <section className="card bp-card">
        <div className="bp-card-head">
          <span className="bp-card-icon">
            <IconPhone />
          </span>
          <div className="bp-card-title">{t('cards.contact')}</div>
        </div>
        <div className="bp-grid">
          {/* GRW-199 — the same field as everywhere else. Optional: a salon
              may not publish a number, and this one is display, not identity. */}
          <PhoneField id="business-phone" label={t('fields.businessPhone')} optionalLabel={tCommon('optional')} value={f.phone} onChange={(v) => set('phone', v)} />
          {businessOnly ? null : (
            <div className="field bp-span">
              <label htmlFor="bp-google-review">
                <span>
                  {t('fields.googleReviewUrl')} <span className="field-optional">{tCommon('optional')}</span>
                </span>
              </label>
              <input
                id="bp-google-review"
                type="url"
                value={f.googleReviewUrl}
                maxLength={1000}
                onChange={(e) => set('googleReviewUrl', cleanGoogleReviewUrl(e.target.value))}
                onBlur={() => {
                  if (f.googleReviewUrl.trim() && !isValidGoogleReviewUrl(f.googleReviewUrl)) {
                    setReviewUrlError(true);
                  }
                }}
                placeholder={t('placeholders.googleReviewUrl')}
                className={reviewUrlError ? 'field-invalid' : ''}
                aria-invalid={reviewUrlError || undefined}
                aria-describedby={reviewUrlError ? 'bp-google-review-error' : undefined}
              />
              {reviewUrlError ? (
                <div role="alert" className="field-error" id="bp-google-review-error">
                  {t('errors.googleReviewUrlInvalid')}
                </div>
              ) : null}
              <div className="field-hint">{t('hints.googleReviewUrl', { customers })}</div>
            </div>
          )}
          {/* Jira GRW-713 — a food business must print its FSSAI number on every bill; each branch holds its own licence. */}
          {kitchen && !businessOnly ? (
            <div className="field bp-span">
              <label htmlFor="bp-fssai">
                <span>
                  {t('fields.fssai')} <span className="field-optional">{tCommon('optional')}</span>
                </span>
              </label>
              <input
                id="bp-fssai"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={f.fssai}
                maxLength={20}
                onChange={(e) => {
                  set('fssai', e.target.value);
                  setFssaiError(false);
                }}
                onBlur={() => {
                  if (!isValidFssai(f.fssai)) setFssaiError(true);
                }}
                placeholder={t('placeholders.fssai')}
                className={fssaiError ? 'field-invalid' : ''}
                aria-invalid={fssaiError || undefined}
                aria-describedby={fssaiError ? 'bp-fssai-error' : 'bp-fssai-hint'}
              />
              {fssaiError ? (
                <div role="alert" className="field-error" id="bp-fssai-error">
                  {t('errors.fssaiInvalid')}
                </div>
              ) : null}
              <div className="field-hint" id="bp-fssai-hint">
                {t('hints.fssai')}
              </div>
            </div>
          ) : null}
        </div>
      </section>
      )}
      {/* Owner, 2026-12-26 — what the WhatsApp bill says at its foot after payment. */}
      {businessOnly ? null : (
        <section className="card bp-card">
          <div className="bp-card-head">
            <span className="bp-card-icon">
              <IconWhatsApp />
            </span>
            <div>
              <div className="bp-card-title">{t('cards.thankYou')}</div>
              <div className="field-hint">{t('hints.thankYouCard', { customers })}</div>
            </div>
          </div>
          <div className="bp-grid">
            {socialField('instagram')}
            {socialField('facebook')}
            <div className="field bp-span">
              <label htmlFor="bp-thank-you-note">
                <span>
                  {t('fields.thankYouNote')} <span className="field-optional">{tCommon('optional')}</span>
                </span>
                <span className="field-counter">
                  {f.thankYouNote.length}/{THANK_YOU_NOTE_MAX}
                </span>
              </label>
              <textarea
                id="bp-thank-you-note"
                value={f.thankYouNote}
                maxLength={THANK_YOU_NOTE_MAX}
                onChange={(e) => set('thankYouNote', e.target.value)}
                rows={3}
                placeholder={t('placeholders.thankYouNote')}
                aria-describedby="bp-thank-you-note-hint"
              />
              <div className="field-hint" id="bp-thank-you-note-hint">
                {t('hints.thankYouNote')}
              </div>
            </div>
          </div>
        </section>
      )}

      </div>
      </div>

      <div className="bp-savebar" role="status" aria-live="polite">
        <span className={`bp-save-state ${error ? 'is-error' : ''}`}>
          {error ? (
            error
          ) : saved && !dirty ? (
            <>
              <IconCheck /> {t('bar.saved')}
            </>
          ) : dirty ? (
            t('bar.unsaved')
          ) : (
            t('bar.allSaved')
          )}
        </span>
        {writable ? (
          <button type="submit" className="btn bp-save" disabled={busy || !dirty}>
            {busy ? t('bar.saving') : t('bar.save')}
          </button>
        ) : null}
      </div>
    </form>
  );
}
