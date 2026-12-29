'use client';

import type { ReactNode } from 'react';

import Link from '../../shared/AppLink';
import { DocumentAction } from './DocumentAction';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useLabel } from './LabelsProvider';
import { nounInSentence, pickNoun } from '../lib/nouns';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import type { PaymentMode, VisitRewards } from '../lib/api-types';
import type { ReceiptRow } from '../lib/receipt-text';
import { BUZZ, buzz, chime, setSoundOn, SOUND_EVENT, soundIsOn } from '../lib/pay-feedback';
import { useNewVisitCopy } from '../lib/use-copy';
import { IconCheck } from './icons';
import { ReceiptShare } from './ReceiptShare';

/**
 * The words a payment is spoken as: whole rupees bare, anything else with its paise.
 *
 * Owner-app QA, 2026-10-10 — it was `Math.round(totalMinor / 100)`, so ₹649.50 was said as "650" while the screen
 * above it read ₹649.50.
 */
export function spokenAmount(totalMinor: number, locale: string): string {
  const whole = totalMinor % 100 === 0;
  return (totalMinor / 100).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/**
 * The screen after a payment is recorded — one screen, whichever form recorded it (owner, 2026-10-10).
 *
 * Record payment has two forms: the three-tap flow on a phone (`PayFlow`) and the one-page form (`NewVisitSheet`,
 * `?full=1` on a phone and every desk). They ended differently: the three-tap one said the amount out loud, chimed,
 * buzzed, offered Next customer and kept the client's number; the one-page form said "Paid" and offered Done. The
 * owner's rule is that there is no difference, so this is the three-tap flow's done screen, lifted out whole, and
 * both forms render it.
 *
 * The sound is the phone's own (Web Audio for the chime, the browser's speech for the words): free, nothing sent
 * anywhere, and only when the phone's setting is on — the same setting from either form.
 */
export function PaymentDone({
  appointmentId,
  totalMinor,
  mode,
  modeLabel,
  summary,
  bill,
  billWith,
  phone: givenPhone,
  guestOnFile = false,
  onNextCustomer,
  onDone,
  fixHref = '/appointments',
  sound: soundProp,
  onToggleSound,
  title,
  nextLabel,
  printSlot,
}: {
  /** Jira GRW-713 — Print KOT and Print bill on the thermal roll, under the invoice action. A till that prints passes it. */
  printSlot?: ReactNode;
  /** Owner, 2026-10-24 — said instead of "₹300 received" when no money was taken here (a delivery app's order). */
  title?: string;
  /** Optional custom label for the primary return button (e.g. "Back to queue" when settling a token in Queue). */
  nextLabel?: string;
  /** The sale, so a number typed on this screen can be kept as its client. */
  appointmentId: string;
  /**
   * Where "Fix a mistake" goes — the booking that was just settled, open (`/appointments?open=<id>`).
   *
   * Defaulted to the bare list so a caller that cannot name the visit still has a way back, which is what
   * every caller used to get: twenty-five rows and a hunt for the one that went in wrong.
   */
  /** Null where there is no booking to fix (a product-only sale has no appointment to open). */
  fixHref?: string | null;
  totalMinor: number;
  mode: PaymentMode;
  /** How `mode` reads in the current language ("Cash", "UPI"). */
  modeLabel: string;
  /** The line under the amount: token · mode · services · stylist. */
  summary: string;
  bill: ReceiptRow[];
  /**
   * QA 2026-12-12 — the same bill again with points on it. A number typed here after payment earns the bill's points
   * (owner, 2026-11-23), and the bill and the WhatsApp text have to say so. Absent where a till cannot rebuild its bill.
   */
  billWith?: (rewards: VisitRewards) => ReceiptRow[];
  /** The client's number, when the sale has one. With none, the screen asks for it. */
  phone: string | null;
  /**
   * Review, 2026-12-29 — the bill has a customer on it, and this login is not sent their number. The box is empty, so the
   * screen says so: a number typed here gets the bill and is not saved. It was offered as the customer's, and refused with
   * "Only the owner or a manager can save a number after payment".
   */
  guestOnFile?: boolean;
  onNextCustomer: () => void;
  onDone: () => void;
  /** Controlled by a form that also uses the setting itself (PayFlow's taps); otherwise this screen keeps it. */
  sound?: boolean;
  onToggleSound?: () => void;
}) {
  const t = useTranslations('payFlow');
  const tn = useTranslations('nouns');
  const nv = useNewVisitCopy();
  const locale = useLocale();
  // "Next customer" is the salon's word; a restaurant seats a guest and a shop serves a customer.
  const clientNoun = pickNoun(locale, useLabel('customer', 'Client'), tn('customer'));
  // The SCREEN they are added on, named as this vertical names it: Guests, Customers, Clients.
  const clientsNoun = useLabel('customers', 'Clients');
  const router = useRouter();

  const [ownSound, setOwnSound] = useState(true);
  useEffect(() => {
    if (soundProp === undefined) setOwnSound(soundIsOn());
  }, [soundProp]);
  useEffect(() => {
    const follow = (e: Event) => setOwnSound((e as CustomEvent<boolean>).detail !== false);
    window.addEventListener(SOUND_EVENT, follow);
    return () => window.removeEventListener(SOUND_EVENT, follow);
  }, []);
  const sound = soundProp ?? ownSound;
  const toggleSound =
    onToggleSound ??
    // Code review, 25 Dec 2026 — through the shared switch, so the till's Sound button and ⋮ follow at once.
    (() => setSoundOn(!ownSound));

  // Said, chimed and felt, once, as the screen arrives. The sound box owners trust says the amount; so does this.
  // Read from storage here rather than from `sound`, which is still its default on the first render.
  // Once per sale, however often React mounts the screen (dev mode mounts it twice on purpose) — and one screen is one sale: a
  // bill kept on this device changes its id here when it is sent (QA 2026-12-29).
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    said.current = true;
    if (!(soundProp ?? soundIsOn())) return;
    buzz(BUZZ.done);
    chime();
    try {
      const u = new SpeechSynthesisUtterance(title ?? t('spoken', { amount: spokenAmount(totalMinor, locale), mode: modeLabel }));
      u.lang = locale === 'hi' ? 'hi-IN' : 'en-IN';
      window.speechSynthesis?.cancel();
      window.speechSynthesis?.speak(u);
    } catch {
      /* no voices: the screen still says it */
    }
    // Once per sale: a re-render (a number kept, the sound toggled) must not say it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointmentId]);

  /*
   * The sale keeps the person, not just the number (owner, 2026-10-10).
   *
   * A sale recorded with no number: the client has just asked for their bill on one, the one moment they WANT to
   * give it. Never in the bill's way — the `wa.me` tab is already opening when this runs, and a failure says so
   * quietly rather than taking the screen.
   */
  const guestHidden = guestOnFile && !givenPhone;
  const [phone, setPhone] = useState(givenPhone);
  const [kept, setKept] = useState<'saving' | 'done' | 'failed' | 'notAllowed' | 'otherBranch' | null>(null);
  /*
   * QA 2026-12-13 — Undo is offered only when the server says the number can be taken back. A salon visit's number
   * never can (undo is for a paid sale), and the screen offered Undo there anyway: every tap said "Could not undo".
   * An older API sends nothing, read as "yes", which is how this screen behaved before.
   */
  const [undoable, setUndoable] = useState(false);
  /*
   * QA 2026-12-12 — the bill as it stands, which a number typed here can change: the guest named now earns the bill's
   * points, and the bill they are sent says how many and what they have. The answer comes back to the Send tap, which
   * waits a moment for it before WhatsApp opens (ReceiptShare), so the message carries the points too.
   */
  const [billNow, setBillNow] = useState(bill);
  const [earnedLate, setEarnedLate] = useState(0);
  // QA 2026-12-29 — another bill from the till is the same sale sent since: its number is on it, and a client can be kept on it now.
  useEffect(() => {
    setBillNow(bill);
    setKept(null);
  }, [bill]);
  const keepClient = async (typed: string): Promise<ReceiptRow[] | null> => {
    if (kept) return null;
    setKept('saving');
    try {
      const res = await api.assignClientToSale(appointmentId, { phone: typed });
      setUndoable(res.undoable !== false);
      setKept('done');
      setPhone(typed);
      router.refresh();
      if (!res.rewards || !billWith) return null;
      const next = billWith(res.rewards);
      setBillNow(next);
      setEarnedLate(res.rewards.earnedPoints);
      return next;
    } catch (e) {
      // Owner, 2026-12-12 (loophole L1) — after payment only the owner or a manager may name the bill's client: a
      // cashier typing their own number on every unnamed bill collected its points. The bill itself still went.
      // Owner, 2026-12-12 (loophole L2) — and a manager with a home branch only at that branch.
      setKept(e instanceof ApiError && e.code === 'owner_only_after_payment' ? 'notAllowed' : e instanceof ApiError && e.code === 'other_branch_after_payment' ? 'otherBranch' : 'failed');
      return null;
    }
  };

  /*
   * Owner, 2026-12-12 (loophole L2) — a wrong number typed and sent could not be taken back, and the stranger kept the
   * bill's points. Undo puts the bill back as it was and takes those points off that number. The server decides who
   * may: whoever added it, for 10 minutes; the owner or a manager, the same day.
   */
  const [undo, setUndo] = useState<'busy' | 'done' | 'tooLate' | 'otherBranch' | 'failed' | null>(null);
  const [takenBack, setTakenBack] = useState(0);
  const [round, setRound] = useState(0);
  const undoClient = async () => {
    if (undo === 'busy') return;
    setUndo('busy');
    try {
      const res = await api.unassignClientFromSale(appointmentId);
      setPhone(givenPhone);
      setBillNow(bill);
      setEarnedLate(0);
      setKept(null);
      setTakenBack(res.pointsTakenBack);
      setUndo('done');
      setRound((n) => n + 1);
      router.refresh();
    } catch (e) {
      setUndo(e instanceof ApiError && e.code === 'undo_not_allowed' ? 'tooLate' : e instanceof ApiError && e.code === 'other_branch_after_payment' ? 'otherBranch' : 'failed');
    }
  };

  return (
    <div className={`pf pf-done-page${printSlot ? ' is-till' : ''}`}>
      <div className="pf-done">
        <span className="pf-done-check" aria-hidden="true">
          <IconCheck />
        </span>
        <h1 className="pf-done-title" aria-live="assertive">
          {title ?? t('doneTitle', { amount: formatMoney(String(totalMinor)) })}
        </h1>
        <p className="pf-done-sub">{earnedLate > 0 ? `${summary} · ${t('rewards.earnedDone', { points: earnedLate })}` : summary}</p>
      </div>
      {/*
        Owner, 2026-11-16 — a till that prints (a shop's, a restaurant's) puts its print row first, right under the
        amount: Print bill, Print kitchen slip, the printer. One row, and the receipt's own "Print" is not drawn beside it.
      */}
      {printSlot ? <div className="pf-done-print">{printSlot}</div> : null}
      {/*
        Jira GRW-582 — the customer's receipt or GST invoice, directly under Send on WhatsApp and above Print: it is
        one more thing handed to the customer, so it sits with the others, above the fold. It was first drawn in the
        grid below Next customer, where it was half a button wide and under the fold on a phone — present, and not
        findable. It draws nothing at all until the server has said what this bill's document would be, so a business
        that has never touched GST sees no change.
      */}
      <ReceiptShare
        // A new round after Undo: the number box opens empty again, as it was before anything was typed.
        key={round}
        bill={billNow}
        phone={phone}
        compactPreview
        till={Boolean(printSlot)}
        onNumberGiven={givenPhone || guestHidden ? undefined : keepClient}
        numberHidden={guestHidden}
        onSentElsewhere={(to) => void api.billSentElsewhere(appointmentId, to).catch(() => undefined)}
        // Owner, 2026-11-16 — "remove make receipt": on a till that prints, Print bill IS the receipt (it issues the
        // invoice itself), so a second way to make one is not drawn. The salon keeps its button.
        afterSend={printSlot ? null : <DocumentAction visitKey={appointmentId} />}
        // Design review 2026-12-13 — under Send, beside the number it is about; it was drawn under Print.
        notice={
          <>
            {kept ? (
              <p className={kept === 'failed' || kept === 'notAllowed' || kept === 'otherBranch' ? 'pf-error pf-kept' : 'pf-kept'} role="status">
                {kept === 'failed'
                  ? t('clientNotKept', { clients: pickNoun(locale, clientsNoun, tn('customersTitle')) })
                  : kept === 'notAllowed'
                    ? t('clientNotAllowed')
                    : kept === 'otherBranch'
                      ? t('clientOtherBranch')
                    : kept === 'saving'
                      ? t('keepingClient')
                      : t('clientKept', { client: nounInSentence(clientNoun) })}
                {kept === 'done' && undoable ? (
                  <button type="button" className="pf-kept-undo" onClick={() => void undoClient()} disabled={undo === 'busy'} aria-busy={undo === 'busy'}>
                    {undo === 'busy' ? t('undoingClient') : t('undoClient')}
                  </button>
                ) : null}
              </p>
            ) : null}
            {guestHidden ? <p className="pf-kept">{t('guestOnBill', { client: nounInSentence(clientNoun) })}</p> : null}
            {undo && undo !== 'busy' ? (
              <p className={undo === 'done' ? 'pf-kept' : 'pf-error pf-kept'} role="status">
                {undo === 'done'
                  ? takenBack > 0
                    ? t('clientUndonePoints', { points: takenBack })
                    : t('clientUndone')
                  : undo === 'tooLate'
                    ? t('undoTooLate')
                    : undo === 'otherBranch'
                      ? t('undoOtherBranch')
                    : t('undoFailed')}
              </p>
            ) : null}
          </>
        }
      />
      <div className="pf-done-actions">
        <button type="button" className="btn pf-go" onClick={onNextCustomer}>
          {nextLabel ?? t('nextCustomer', { client: nounInSentence(clientNoun) })}
        </button>
        {/*
          Next customer is the button of the three that gets pressed after every sale, so it keeps the width.
          The other two go side by side: finishing for now, and the way back to a sale that went in wrong.
        */}
        <div className="pf-done-minor">
          <button type="button" className="btn btn-ghost pf-go-alt" onClick={onDone}>
            {nv.done}
          </button>
          {/*
            Owner, 2026-10-10 — the booking that was just settled, open, not the list it is somewhere in.
            This was a bare link to `/appointments`, which on a busy day is twenty-five rows and a hunt for
            the one the desk has this second got wrong. `?open=` already opens a booking by id (Search uses
            it), and the day goes with it because the list shows today and a late visit may not be.
          */}
          {fixHref === null ? null : (
            <Link href={fixHref} className="btn btn-ghost pf-go-alt">
              {t('mistake')}
            </Link>
          )}
        </div>
        {/* Owner, 2026-11-23 — on a till the sound switch is a word in the POS ⋮ ("Sound when paid"), not an unnamed icon beside Next. */}
        {printSlot ? null : (
        <button type="button" className="pf-sound" aria-pressed={sound} onClick={toggleSound}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11 5 6 9H2v6h4l5 4z" />
            {sound ? <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14" /> : <path d="m23 9-6 6M17 9l6 6" />}
          </svg>
          {sound ? t('soundOn') : t('soundOff')}
        </button>
        )}
      </div>
    </div>
  );
}
