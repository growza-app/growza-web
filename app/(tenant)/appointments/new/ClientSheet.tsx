'use client';

import { deletedCustomer, type RefusedNumber } from '../../lib/deleted-customer';
import { RestoreCustomer } from '../../components/RestoreCustomer';
import { neverArrived } from '../../lib/offline-till';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import type { Customer } from '../../lib/api-types';
import { displayPhone, toNationalDigits, toStoredPhone } from '../../lib/phone';
import { isNoNameWord, nameOrNumber, realName, whoIsAdded } from '../../lib/name-or-number';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useLabel } from '../../components/LabelsProvider';
import { useAreas, useSession } from '../../components/SessionProvider';
import { useNoInternet } from '../../lib/no-internet';
import { todayCustomers, type TodayCustomer } from '../../lib/till-people';
import { nounInSentence, pickNoun } from '../../lib/nouns';
import { usePhoneProblem } from '../../lib/use-phone-problem';
import { opensSoftKeyboard } from '../../../shared/a11y/soft-keyboard';
import { useDialog } from '../../../shared/a11y/useDialog';
import { IconContacts, IconSearch, IconUserPlus } from '../../components/icons';
import { PhoneField } from '../../components/PhoneField';
import { SearchClear } from '../../components/SearchClear';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';
import { guestFromPhoneBook, hasPhoneBook, type PhoneBookOutcome } from '../../lib/phone-book';

/** What the sheet hands back: a client on file, or the one it just created. */
export type PickedClient = {
  /** null when only a name was given: no row exists yet, and the sale creates it. */
  id: string | null;
  name: string | null;
  waPhone: string | null;
};

/** The number box's id: `PhoneField` wires its own label and error to it, and the focus rule below reaches it by it. */
const PHONE_ID = 'pf-client-phone';
const NAME_ID = 'pf-client-name';


/**
 * "Who is paying?" — one sheet, one screen (owner, 2026-10-10).
 *
 * It was three views: search, then an add step with its own number pad, then back. Nothing is swapped out now.
 * A box at the top takes a name or a number, matches appear under it, and when none do, the row beneath them
 * offers to add what was typed. Tapping it opens two small fields IN PLACE, with the typed value already in
 * whichever one it belongs to, and Save beside them.
 *
 * No number pad here: the keyboard is already up for the search box, so a numeric field costs nothing and saves a
 * whole view. The pad stays on the total, which is the one figure nobody should have to open a keyboard for.
 */
export function ClientSheet({
  location,
  onPick,
  onClose,
  startAdding = false,
  nameStaysOnBill = false,
  numberAloneSaves = nameStaysOnBill,
  onSkip,
  onNobody = onSkip,
  prefill,
}: {
  location: string | null;
  onPick: (c: PickedClient) => void;
  onClose: () => void;
  /** Open with the add row already expanded (the + beside the search bar). */
  startAdding?: boolean;
  /**
   * Jira GRW-747 — a till where a bill needs no guest (a kitchen's). A name typed here with no number stays on the bill
   * and is never saved to the list, so the sheet says so, and a number alone is enough to save someone.
   */
  nameStaysOnBill?: boolean;
  /**
   * Owner, 2026-12-29 — a number with no name is enough to save somebody (`numberAloneIsACustomer`): a kitchen's till,
   * as before, and now a shop's bill of products. The sale goes on the customer that number already is, or on a new
   * one with the number and no name. Not a salon's till, and not a bill with a service on it: those need the name.
   * Unlike `nameStaysOnBill`, a name typed with no number at a shop is still saved as a customer.
   */
  numberAloneSaves?: boolean;
  /** Owner, 2026-11-22 — Pickup's "Who is paying?" may be skipped at a kitchen: the order is paid as Walk-in. */
  onSkip?: () => void;
  /**
   * QA, 2026-12-29 — "Walk-in" or "No name" typed as the name, with no number: the bill has nobody on it. Given only where a
   * bill may have nobody (a kitchen's, a shop's bill of products); without it, that word is not enough to save.
   */
  onNobody?: () => void;
  /**
   * Owner, 2026-12-12 — a contact picked from the phone book on the guest bar that needs a look before it is saved (a
   * landline, no name, or a refusal). The add row opens with it already in the fields, and the reason under them.
   */
  prefill?: Extract<PhoneBookOutcome, { check: unknown }>['check'] | null;
}) {
  const t = useTranslations('payFlow');
  const tNouns = useTranslations('nouns');
  // Jira GRW-610's rule, as the Customers list keeps it: a business that takes no bookings has no "visits" to count. A
  // sports shop's till said "Tarun Goyal · 7 visits" (sports-shop QA, 13 Nov 2026).
  const bookingsOn = useAreas().bookings;
  const tc = useTranslations('common');
  const locale = useLocale();
  // Guest at a restaurant, Customer at a shop, Client at a salon — lower-cased where it sits inside a sentence.
  const clientNoun = nounInSentence(pickNoun(locale, useLabel('customer', 'Client'), tNouns('customer')));
  // Jira GRW-747 — the list's own name ("Guests" at a restaurant), as the side menu says it.
  const listName = pickNoun(locale, useLabel('customers', 'Clients'), tNouns('customersTitle'));
  const nv = useNewVisitCopy();
  const checkPhone = usePhoneProblem();
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  /** `PhoneField` owns its own input, so the number box is reached by the id given to it. */
  const focusPhone = () => document.getElementById(PHONE_ID)?.focus({ preventScroll: true });
  useDialog(ref, { onClose, initialFocus: 'container' });

  const [term, setTerm] = useState('');
  const [matches, setMatches] = useState<Customer[] | null>(null);
  // Jira GRW-803 (FR-8) — no internet: nobody is looked up. Only today's customers of this till are offered, at most 20.
  const cut = useNoInternet();
  const session = useSession();
  const tenantId = session?.tenantId ?? null;
  const zone = session?.timezone ?? 'Asia/Kolkata';
  const t2 = useTranslations('tillPerson');
  const [today, setToday] = useState<TodayCustomer[]>([]);
  useEffect(() => {
    if (!cut || !tenantId || !location) return setToday([]);
    let gone = false;
    void todayCustomers(tenantId, location, new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())).then((list) => {
      if (!gone) setToday(list);
    });
    return () => {
      gone = true;
    };
  }, [cut, tenantId, location, zone]);
  const [adding, setAdding] = useState(startAdding || Boolean(prefill));
  const [newName, setNewName] = useState(prefill?.name ?? '');
  const [newPhone, setNewPhone] = useState(prefill?.digits ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(prefill?.nameRefused && numberAloneSaves ? t('onlyTheNumber') : (prefill?.error ?? null));
  const [hasPicker, setHasPicker] = useState(false);
  /** Set the first time either field is edited by hand: after that the search box stops writing into them. */
  const ownFields = useRef(Boolean(prefill));

  /*
   * The search box takes focus, because tapping a search bar IS asking for the keyboard.
   *
   * The + is not: it asks to add somebody, and a phone that answered by throwing its keyboard over the sheet
   * is the defect the whole `soft-keyboard` helper exists to stop. On a desk, where focus costs nothing, the
   * number field still takes it.
   */
  useEffect(() => {
    if (prefill) return;
    if (!startAdding) box.current?.focus({ preventScroll: true });
    else if (!opensSoftKeyboard()) focusPhone();
  }, [startAdding]);

  /*
   * The field being typed in stays above Save client (owner's bug report, 2026-10-10).
   *
   * Save sits in a bar stuck to the bottom of this sheet (`.pf-client-links`), so it is on screen while the keyboard
   * is up. But a browser scrolling a focused field into view only keeps it inside the sheet — it does not know the
   * bar is covering the sheet's bottom — so the phone box landed half under Save, with its countdown and any error
   * under the box hidden completely.
   *
   * Two halves: the bar's height is written to `--pf-bar-h`, which the sheet's `scroll-padding-bottom` reads, so
   * every scroll into view stops above the bar; and the focused field is scrolled into view again when it takes
   * focus and whenever the sheet changes size — the keyboard opening after the tap is the case that hid it, because
   * the sheet shrinks AFTER the browser has already placed the field.
   */
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet) return;
    const measure = () => {
      const bar = sheet.querySelector<HTMLElement>('.pf-client-links');
      sheet.style.setProperty('--pf-bar-h', `${bar?.offsetHeight ?? 0}px`);
    };
    const reveal = () => {
      measure();
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || !sheet.contains(el) || el === sheet || el.closest('.pf-client-links')) return;
      // The whole field — label, box and the line under it — not only the input.
      (el.closest<HTMLElement>('.field') ?? el).scrollIntoView({ block: 'nearest' });
    };
    // After the browser's own focus scroll, not instead of it. A timer rather than an animation frame: frames are
    // paused in a background tab, and the keyboard can finish opening while the page is still settling.
    const onFocus = () => setTimeout(reveal, 0);
    measure();
    sheet.addEventListener('focusin', onFocus);
    window.visualViewport?.addEventListener('resize', onFocus);
    // A resize callback already runs after layout, so it reveals at once.
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    watch?.observe(sheet);
    const bar = sheet.querySelector('.pf-client-links');
    if (bar) watch?.observe(bar);
    return () => {
      sheet.removeEventListener('focusin', onFocus);
      window.visualViewport?.removeEventListener('resize', onFocus);
      watch?.disconnect();
    };
  }, [adding]);

  useEffect(() => {
    setHasPicker(hasPhoneBook());
  }, []);

  const typed = term.trim();
  const enough = typed.length >= 2;
  const typedIsNumber = /^[\d\s()+-]+$/.test(typed);

  // Matches as the name or number goes in; a short term shows nothing rather than everybody.
  useEffect(() => {
    if (!enough || cut) {
      setMatches(null);
      return;
    }
    let gone = false;
    const id = setTimeout(() => {
      void api
        .customers({ search: typed, location, limit: 6 })
        .then((page) => {
          if (!gone) setMatches(page.rows);
        })
        .catch(() => {
          if (!gone) setMatches([]);
        });
    }, 150);
    return () => {
      gone = true;
      clearTimeout(id);
    };
  }, [typed, enough, location, cut]);
  const digits = typed.replace(/\D/g, '');
  const lower = typed.toLowerCase();
  // Owner decision D3 — the till keeps today's customers by name only: a number typed with no internet finds nobody, and says why.
  const todayShown = !cut ? [] : today.filter((c) => !typed || c.name.toLowerCase().includes(lower));
  const byNumberOffline = cut && digits.length > 0 && typedIsNumber;

  const nobody = enough && (cut ? todayShown.length === 0 : matches !== null && matches.length === 0);

  /*
   * What was typed to look for somebody becomes what is typed to add them (owner, 2026-10-10).
   *
   * Opened from the +, the add row is already showing and the search box is still above it. Somebody who types a
   * number up there, finds nobody, and then has to type the same ten digits again into Phone number has been made
   * to do the work twice — and is the likeliest person to give up and leave the sale anonymous. So once the search
   * has come back empty, what they typed drops into whichever field it belongs in.
   *
   * It stops the moment they touch either field by hand: from then on the fields are theirs, not an echo.
   */
  useEffect(() => {
    if (!adding || !nobody || ownFields.current || !typed) return;
    if (typedIsNumber) setNewPhone(toNationalDigits(typed));
    else setNewName(typed);
  }, [adding, nobody, typed, typedIsNumber]);

  /** Open the two fields with what was typed already in the right one — digits to the number, anything else to the name. */
  const openAdd = () => {
    if (typedIsNumber && typed) setNewPhone(toNationalDigits(typed));
    else if (typed) setNewName(typed);
    setError(null);
    setAdding(true);
    // The number is what a client is, so that is where the hands land — but only where no keyboard follows them.
    if (!opensSoftKeyboard()) setTimeout(focusPhone, 0);
  };

  /*
   * Picked out of the phone's own contacts (owner, 2026-12-12). Somebody already on the list is chosen, not added a
   * second time — Save used to refuse them with "That number is already saved for …". Anything that needs a look
   * lands in the two fields, as deliberate as typing it, so the search box stops writing there.
   */
  const [fromBook, setFromBook] = useState(false);
  const fromContacts = async () => {
    const out = await guestFromPhoneBook(location, () => setFromBook(true));
    setFromBook(false);
    if (!out) return;
    if ('picked' in out) return onPick(out.picked);
    ownFields.current = true;
    setNewName(out.check.name ?? '');
    setNewPhone(out.check.digits);
    setError(out.check.nameRefused && numberAloneSaves ? t('onlyTheNumber') : out.check.error);
    setAdding(true);
  };

  /*
   * The name is what is required; the number is what is worth having (owner, 2026-10-10).
   *
   * This was the other way round — a number was compulsory and the name was marked optional — because a number
   * is the only thing that can identify one person across visits. The owner's decision is that no sale may be
   * recorded against nobody, and a counter cannot always get a number out of somebody who is already leaving.
   * So: a name alone saves, a number alone does not, and a number given alongside is still what dedupes them.
   */
  // QA, 2026-12-29 — "No name" and "Walk-in" are not a name: they were saved as one, and printed on the bill.
  const problem = checkPhone(newPhone, { required: false });
  // Jira GRW-747 (FR-03) — where a bill needs no guest, a number on its own is a guest: "with or without a name".
  // Owner, 2026-12-29 — and on a shop's bill of products (`numberAloneSaves`). A salon still needs the name.
  const adds = whoIsAdded({ name: newName, stored: newPhone.length > 0 ? toStoredPhone(newPhone) : null, numberAloneSaves, nobodyAllowed: Boolean(onNobody) });
  const enoughToSave = adds !== null;
  /** The deleted customer whose number was refused just now, for a login that may restore them. */
  const [refused, setRefused] = useState<RefusedNumber | null>(null);
  /** They are back: on this branch's list the bill goes on them; else the sale finds or makes them by the number. */
  const pickRestored = async (stored: string) => {
    const page = await api.customers({ search: toNationalDigits(stored), location, limit: 6 }).catch(() => null);
    const back = page?.rows.find((c) => c.waPhone === stored && c.name?.trim());
    onPick(back ? { id: back.id, name: back.name, waPhone: stored } : { id: null, name: realName(newName) || null, waPhone: stored });
  };
  const save = async () => {
    if (!enoughToSave || problem !== null || saving) return;
    const stored = toStoredPhone(newPhone);
    // A number with no name: the sale finds or makes them by the number (`customerPhone`), as an offline order does.
    if (adds === 'nobody') return onNobody?.();
    if (adds === 'number' && stored) return onPick({ id: null, name: null, waPhone: stored });
    /*
     * No number, no request. A name on its own is not a row this screen can create — `POST /customers` is keyed
     * on the phone — and it does not need to be: the counter-sale route takes `customerName` and writes the
     * client as part of the sale. Returning it unsaved also means an abandoned sale leaves no stray client.
     */
    if (!stored) return onPick({ id: null, name: realName(newName), waPhone: null });
    // FR-8 — no internet: the name and number go on the bill as typed, and the server matches them when it is sent (BR-3, BR-4).
    if (cut) return onPick({ id: null, name: realName(newName), waPhone: stored });
    setSaving(true);
    setError(null);
    try {
      const made = await api.createCustomer({ phone: stored, name: realName(newName), ...(location ? { locationId: location } : {}) });
      onPick({ id: made.id, name: made.name, waPhone: made.waPhone });
    } catch (e) {
      // Jira GRW-716 — no internet: the guest goes on the order by name and number, and the server finds or makes them
      // by that number when the order is sent. A refusal from the server (a bad number, say) is still said.
      if (neverArrived(e)) return onPick({ id: null, name: realName(newName), waPhone: stored });
      setRefused(deletedCustomer(e, () => void pickRestored(stored)));
      // QA, 2026-12-29 — a login that may not open Customers saves a number, not a name: "Your role does not let you do this." did not say so.
      setError(numberAloneSaves && e instanceof ApiError && e.code === 'capability_denied' ? t('onlyTheNumber') : e instanceof ApiError ? e.message : nv.saveUnknown);
      setSaving(false);
    }
  };

  /*
   * The countdown runs from the first digit (owner, 2026-10-10).
   *
   * This used to wait for ten digits before saying anything, which silenced the one message written to help:
   * "4 more digits to go". Nine digits left Save grey with no reason given, and a counter that cannot read the
   * button's state has no way to find out. A number counting down is the one piece of feedback everybody reads.
   *
   * An empty box still says nothing — the person has not started, and "Enter a mobile number" under an untouched
   * field is a telling-off, not help. Save stays disabled until the number is real either way.
   */
  const shownProblem = newPhone.length > 0 ? problem : null;

  // A tap on the dimmed area closes it, as every other sheet in the app does (`sheet-backdrop`).
  // A tap beside the card closes it and presses nothing underneath (owner, 2026-10-28).
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pf-client" role="dialog" aria-modal="true" aria-label={t('whoPays')} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('whoPays')}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {nv.close}
          </button>
        </div>

        <div className="pf-client-box">
          <IconSearch />
          <input ref={box} type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('nameOrNumber')} aria-label={t('nameOrNumber')} autoComplete="off" autoCorrect="off" spellCheck={false} /> <SearchClear value={term} onClear={() => { setTerm(''); }} />
        </div>

        {matches && matches.length > 0 ? (
          <ul className="pf-client-matches">
            {matches.map((c) => (
              <li key={c.id}>
                <button type="button" className="pf-client-match" onClick={() => onPick({ id: c.id, name: c.name, waPhone: c.waPhone })}>
                  <span className="pf-face" aria-hidden="true">
                    {(c.name ?? '').trim().charAt(0).toUpperCase() || '?'}
                  </span>
                  {/* Owner, 2026-12-29 — a customer who is a number alone is shown by the number, once. */}
                  <span className="pf-client-match-name">{nameOrNumber(c.name, c.waPhone, nv.noName)}</span>
                  <span className="pf-client-match-sub">{[c.waPhone && c.name?.trim() ? displayPhone(c.waPhone) : null, bookingsOn && c.totalBookings > 0 ? nv.visits(c.totalBookings) : null].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {cut ? <p className="pf-client-note">{t2('noInternetCustomer')}</p> : null}
        {byNumberOffline ? <p className="pf-client-note" role="status">{t2('searchByNameOffline')}</p> : null}
        {todayShown.length > 0 ? (
          <ul className="pf-client-matches" aria-label={t2('todayCustomers')}>
            {todayShown.map((c, i) => (
              <li key={c.id ?? `${c.name}-${i}`}>
                <button type="button" className="pf-client-match" onClick={() => onPick({ id: c.id ?? null, name: c.name, waPhone: null })}>
                  <span className="pf-face" aria-hidden="true">
                    {c.name.charAt(0).toUpperCase() || '?'}
                  </span>
                  <span className="pf-client-match-name">{c.name}</span>
                  <span className="pf-client-match-sub">{t2('todayCustomers')}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {enough && matches === null && !cut ? <p className="pf-client-note">{t('looking')}</p> : null}
        {nobody && !adding ? <p className="pf-client-note">{t('noMatch', { client: clientNoun })}</p> : null}

        {adding ? (
          /* The add row, opened in place under the matches: two small fields and Save. Not a second screen. */
          <div className="pf-client-add-row">
            {/* The app's own field markup, so this label and the number's below it are the same label. */}
            <div className="field">
              <label htmlFor={NAME_ID}>
                {t('nameOptional')}
                {/* Seen, not read out: the box is not `required`, and its name stays "Name" (the e2e suite finds it by that). */}
                {numberAloneSaves ? <span className="field-optional" aria-hidden="true">{tc('optional')}</span> : null}
              </label>
              <input
                id={NAME_ID}
                type="text"
                value={newName}
                onChange={(e) => {
                  ownFields.current = true;
                  setNewName(e.target.value);
                }}
                // Jira GRW-747 — a name kept on the bill alone is printed on the token card and the slip: 60, as the API keeps it.
                maxLength={nameStaysOnBill ? 60 : 80}
                autoComplete="off"
              />
              {isNoNameWord(newName) ? <p className="field-hint" role="status">{t(numberAloneSaves && (onNobody || newPhone.length > 0) ? 'wordIsNoName' : 'wordNeedsName', { word: newName.trim(), client: clientNoun })}</p> : null}
            </div>
            {/*
              The app's own phone field, not a bare `<input type="tel">` (owner, 2026-10-10).
              The one here used `digits.slice(0, 10)`, which turned a pasted or autofilled "+91 98765 43210" into
              9198765432 — ten digits, a valid first digit, saved without a murmur as somebody else's number.
              `PhoneField` shows the +91 as chrome so there is nothing to type twice, and `toNationalDigits` takes
              the prefixes off instead of eating the number. It is also where the countdown under the box comes
              from, which is the whole of "is this long enough yet" said as a number.
            */}
            <div onKeyDown={(e) => e.key === 'Enter' && void save()}>
              <PhoneField
                id={PHONE_ID}
                label={t('phoneNumber')}
                // QA 2026-10-23 — a number is not needed to take a payment, and the field said "(optional)" beside a required star.
                optionalLabel={tc('optional')}
                value={newPhone}
                onChange={(digits) => {
                  ownFields.current = true;
                  setNewPhone(digits);
                  setRefused(null);
                }}
                error={shownProblem}
              />
            </div>
            {/* Jira GRW-747 — said once, where the choice is made: a name alone is for this bill, a number keeps them. */}
            {nameStaysOnBill ? <p className="field-hint pf-client-keep">{t('keepInList', { list: listName })}</p> : null}
            {/* The field says what is wrong with the number; this says what the server said about saving it. */}
            {error ? (
              <div role="alert" className="pf-error">
                {error}
                <RestoreCustomer refused={refused} shown={error} />
              </div>
            ) : null}
            <div className="pf-client-links">
              {hasPicker ? (
                <button type="button" className="pf-mistake" onClick={() => void fromContacts()} disabled={fromBook}>
                  {t('fromContacts')}
                </button>
              ) : null}
              <button type="button" className="btn pf-go pf-client-save" onClick={() => void save()} disabled={saving || !enoughToSave || problem !== null}>
                {saving ? t('saving') : t('saveClient', { client: clientNoun })}
              </button>
            </div>
          </div>
        ) : (
          <>
            <button type="button" className={nobody ? 'btn pf-go pf-client-add' : 'pf-mistake pf-client-add'} onClick={openAdd}>
              <IconUserPlus />
              {nobody && typed ? t('addTyped', { what: typed }) : t('addClient', { client: clientNoun })}
            </button>
            {hasPicker ? (
              <button type="button" className="pf-mistake pf-client-add" onClick={() => void fromContacts()} disabled={fromBook}>
                <IconContacts />
                {t('fromContacts')}
              </button>
            ) : null}
          </>
        )}
        {onSkip && !adding ? (
          <button type="button" className="btn btn-ghost pf-client-skip" onClick={onSkip}>
            {t('skipGuest')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
