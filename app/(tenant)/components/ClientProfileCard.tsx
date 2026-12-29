'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';

import { api, ApiError, formatMoney, type ClientProfile, type ClientProfileRow, type CustomerRewards } from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { useClientCardCopy } from '../lib/use-copy';
import { formatPhone, intlLocale } from '../lib/format';
import { IconClose, IconPhone, IconWhatsApp } from './icons';
import { isNumberAlone } from '../lib/name-or-number';
import { waDigits } from './BookingSheet';
import { useDialog } from '../../shared/a11y/useDialog';
import { useAreas, useMayOpen, useMayUse, useSeesCost } from './SessionProvider';
import { cardRowShown, spentWords } from '../lib/customer-spend';
import { clientHistoryOf } from '../lib/areas';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import { ClientCartoon } from './ClientCartoon';

/**
 * One client's whole story, in a card that opens over the list.
 *
 * Opens from a row on the Clients page and from two places in Reports, and
 * is one component for all three: an owner who taps the same name in two
 * places must not get two different accounts of that person. The figures are
 * derived server-side (`/api/v1/reports/client/:id`) rather than stored, so
 * there is nothing here that can drift out of step with the bookings.
 *
 * It is read-only, deliberately. There is no "Message" button: every
 * proactive send has to go through the compliance funnel with opt-in and an
 * approved template, and a second path to the adapter is lint-forbidden
 * (05-messaging-compliance.md, ADR-11). Call is a `tel:` link, which is the
 * owner's own phone doing the work.
 */
export function ClientProfileCard({
  clientId,
  onClose,
  inline = false,
}: {
  clientId: string;
  onClose: () => void;
  /**
   * Owner, 2026-10-14 — drawn in place in the Clients desk's right panel: no scrim, no focus trap, and the list
   * keeps the keyboard. The × clears the selection. Everything inside is the same card.
   */
  inline?: boolean;
}) {
  // Develop QA 2026-11-18 — dates were always 'en-IN', so a Hindi reader saw "Nov 2026" on the card (salon spec 15).
  const dateLocale = intlLocale(useLocale());
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [failed, setFailed] = useState(false);
  /*
   * Jira GRW-648 — what this client has in reward points.
   *
   * Its own request, and its own failure. The balance comes from the ledger rather than from the figures
   * above it, which are derived from bookings — a card that waited for both would show nothing at all when a
   * business has no reward scheme, which is most of them. Null means "no points here": either rewards are
   * off, or the read failed, and in both cases the right thing to draw is nothing.
   */
  const [rewards, setRewards] = useState<CustomerRewards | null>(null);
  /*
   * Jira GRW-218 — the card stops being read-only for the ONE thing the front
   * desk needs to fix: a mistyped name or number.
   *
   * Still no "Message" button and no price editing. The rule the note above
   * states holds — every proactive send goes through the compliance funnel —
   * and this is not a send. It is the identity, which somebody at a counter
   * gets wrong daily and could not correct anywhere in the product until now.
   *
   * The receptionist may correct and may not delete (the owner's rule); the
   * delete below is drawn only for a role the API serves it to (GRW-477).
   *
   * Jira GRW-409 — this said "no role gate: a stylist cannot reach the Clients
   * screen and never sees this card". The card is also opened from Reports,
   * which a salon may open to a stylist (GRW-197), so "Edit" is asked of the
   * shared rule: drawn only for a role `PATCH /customers/:id` serves.
   */
  const mayEdit = useMayUse('client.edit');
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /*
   * Jira GRW-477 — the owner's delete, which the API had and no screen offered, with its undo. The grace period
   * is the server's (`graceDays` in the answer); the undo is here while the card is open, as the moment somebody
   * notices a wrong tap is the moment right after it.
   */
  const mayDelete = useMayUse('client.delete');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletedFor, setDeletedFor] = useState<number | null>(null);
  /*
   * Owner, 2026-11-27 — "Don't message": a guest who asks not to be sent anything is switched off here, by anyone
   * who may correct this card. The server sets it on every record with their number, at every branch, and writes a
   * consent record for each; every Guests list with a WhatsApp button then leaves them out.
   */
  const [quietSaving, setQuietSaving] = useState(false);
  const [quietError, setQuietError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const c = useClientCardCopy();
  /**
   * What this client could actually spend at the till right now.
   *
   * The balance is what they HAVE; the hold is the part of it the business has not released yet. The till
   * subtracts the hold before it offers anything, so a card drawn off the balance alone promises money the
   * till will refuse (QA 2026-10-28).
   */
  const spendable = rewards ? Math.max(0, rewards.balance - rewards.heldPoints) : 0;
  // Where this business keeps a client's past, and so what the one button at the foot of this card says and opens.
  const areas = useAreas();
  // Owner, 29 Dec 2026 — what this customer has spent in all is shown to whoever is sent the sales (lib/customer-spend.ts).
  const seesSpend = useSeesCost();
  const place = clientHistoryOf(areas);
  // Jira GRW-709 — and only where this person may open it: a shop's front desk without Orders has no button, not one that lands on Home.
  const mayOpen = useMayOpen();
  const history = place && mayOpen(place.href.split('?')[0]!) ? { href: place.href, label: place.kind === 'orders' ? c.viewOrders : c.viewBookings } : null;
  const router = useRouter();

  useEffect(() => {
    let live = true;
    setProfile(null);
    setFailed(false);
    // A card reopened on a different client must not inherit the last one's
    // half-typed correction.
    setEditing(false);
    setSaveError(null);
    setDeletedFor(null);
    setConfirmDelete(false);
    setRewards(null);
    setQuietError(null);
    api
      .clientProfile(clientId)
      .then((p) => live && setProfile(p))
      .catch(() => live && setFailed(true));
    // Silent on failure: a business with points switched off answers `enabled: false`, and a card that
    // announced a reward error would be announcing a feature most businesses do not have.
    api
      .customerRewards(clientId)
      .then((r) => live && r.enabled && setRewards(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [clientId]);

  // Escape closes, Tab stays inside, and focus goes back to the row it came from (Jira GRW-342). It lands on the
  // panel itself, which announces its name, rather than on the first field of an edit form.
  useDialog(panel, { onClose: inline ? undefined : onClose, initialFocus: 'container', active: !inline });

  /** Resolve a row to the words an owner reads. Money and dates go through the shared formatters. */
  function render(row: ClientProfileRow): string {
    if (row.value === null || row.value === '') {
      return row.label === 'lastVisit' ? c.neverIn : row.label === 'interval' || row.label === 'nextVisit' ? c.notEnough : '—';
    }
    if (row.kind === 'money') return formatMoney(String(row.value));
    if (row.kind === 'percent') return `${row.value}%`;
    if (row.kind === 'days') {
      const n = Number(row.value);
      if (row.label === 'lastVisit') return c.daysAgo(n);
      // "Due back" is the one row that reads as a direction rather than a
      // duration: the number is how far past their own rhythm they are.
      if (row.label === 'nextVisit') return n > 0 ? c.overdue(n) : n === 0 ? c.dueNow : c.dueIn(-n);
      return c.days(n);
    }
    if (row.label === 'since') {
      // Month and year is the useful grain here — the exact day a client
      // first booked two years ago is noise.
      const d = new Date(String(row.value));
      return Number.isNaN(d.getTime())
        ? String(row.value)
        : d.toLocaleDateString(dateLocale, { month: 'short', year: 'numeric' });
    }
    return String(row.value);
  }

  const tone = (row: ClientProfileRow) =>
    row.tone === 'bad' ? 'var(--rp-red)' : row.tone === 'warn' ? 'var(--rp-amber)' : undefined;

  const startEditing = () => {
    /*
     * QA 2026-11-14 (F13) — a client saved with no name comes back named by their number (the card's title has to
     * say something). Editing put that number into the Name box, so Save stored "+919000012346" as the name. The box
     * starts empty for a client with no name of their own; the title can keep the number.
     */
    setDraftName(profile?.name && profile.name !== profile.phone ? profile.name : '');
    /*
     * The stored value is E.164; the field shows the ten digits a person types
     * and the server's `toStoredPhone` puts it back. Showing "+919876543210"
     * and asking somebody to edit it invites them to break the country code —
     * the same reason `PhoneField` exists for every other number in the app.
     */
    setDraftPhone((profile?.phone ?? '').replace(/^\+91/, ''));
    setSaveError(null);
    setEditing(true);
  };

  const remove = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const done = await api.deleteCustomer(clientId);
      setConfirmDelete(false);
      setDeletedFor(done.graceDays);
      router.refresh();
    } catch (err) {
      // Refused for a reason the owner can act on (a booking still coming up, GRW-472) — said where they are looking.
      setDeleteError(err instanceof ApiError ? err.message : c.actionFailed);
    } finally {
      setDeleting(false);
    }
  };

  const undo = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.restoreCustomer(clientId);
      setDeletedFor(null);
      router.refresh();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : c.actionFailed);
    } finally {
      setDeleting(false);
    }
  };

  const setQuiet = async (on: boolean) => {
    setQuietSaving(true);
    setQuietError(null);
    try {
      const updated = await api.updateCustomer(clientId, { dontMessage: on });
      setProfile((prev) => (prev ? { ...prev, optedOut: updated.optedOut ?? on } : prev));
      router.refresh();
    } catch {
      setQuietError(c.dontMessageFailed);
    } finally {
      setQuietSaving(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      /*
       * Jira GRW-477 — the number goes only when it was changed. A person who cannot see it (or saw it masked)
       * and fixed a spelling sent back what the field held, and that blank or masked value replaced the client's
       * real number.
       */
      const phoneAsShown = (profile?.phone ?? '').replace(/^\+91/, '');
      const phoneChanged = draftPhone.trim() !== phoneAsShown.trim();
      const updated = await api.updateCustomer(clientId, {
        name: draftName.trim() || null,
        ...(phoneChanged ? { phone: draftPhone.trim() || null } : {}),
      });
      /*
       * Patched in place rather than refetched. The figures below — spend,
       * visits, the insight rows — cannot be changed by renaming somebody, so a
       * refetch would redraw the whole card to move two lines. `router.refresh`
       * updates the list underneath, which DOES show the name.
       */
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              /*
               * The server's own fallback, mirrored: `reports.customers.ts`
               * renders a nameless client as their phone number
               * (`r.name?.trim() || r.waPhone`). Applying the same rule here
               * keeps the card showing what a reload would show, instead of
               * going briefly blank until somebody refreshes. Neither one is
               * null, as there, and the card says "No name".
               */
              name: updated.name?.trim() || updated.waPhone || null,
              phone: updated.waPhone ?? null,
            }
          : prev,
      );
      setEditing(false);
      router.refresh();
    } catch (err) {
      /*
       * The server's own message, verbatim. It knows things this component
       * cannot — whose number that is, or that the holder is mid-erasure — and
       * a generic "could not save" would throw away the only part of the answer
       * the receptionist can act on.
       */
      setSaveError(err instanceof Error && err.message ? err.message : c.saveFailed);
    } finally {
      setSaving(false);
    }
  };


  return (
    <>
      {!inline && <button type="button" className="cpc-scrim" aria-label={c.close} onClick={onClose} />}
      <div className={inline ? 'cpc cpc-inline' : 'cpc'} role={inline ? 'region' : 'dialog'} aria-modal={inline ? undefined : 'true'} tabIndex={-1} ref={panel}>
        <header className="cpc-head">
          <div className="cpc-head-top">
            <span className="cpc-kicker">{c.kicker}</span>
            <button type="button" className="cpc-close" onClick={onClose} aria-label={c.close}>
              <IconClose />
            </button>
          </div>

          {failed ? (
            <p className="cpc-failed">{c.loadFailed}</p>
          ) : (
            <>
              <div className="cpc-identity">
                <ClientCartoon id={clientId} className="cpc-avatar" />
                {editing ? (
                  <div className="cpc-edit">
                    <input
                      className="cpc-edit-name"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder={c.namePlaceholder}
                      disabled={saving}
                      aria-label={c.namePlaceholder}
                      autoFocus={autoFocusField()}
                    />
                    <div className="cpc-edit-phone-row">
                      <span className="cpc-edit-cc">+91</span>
                      <input
                        className="cpc-edit-phone"
                        value={draftPhone}
                        onChange={(e) => setDraftPhone(e.target.value)}
                        placeholder={c.phonePlaceholder}
                        inputMode="numeric"
                        disabled={saving}
                        aria-label={c.phonePlaceholder}
                      />
                    </div>
                    {saveError && <p className="cpc-edit-error">{saveError}</p>}
                    <div className="cpc-edit-actions">
                      <button type="button" className="cpc-edit-save" onClick={save} disabled={saving}>
                        {saving ? c.saving : c.save}
                      </button>
                      <button type="button" className="cpc-edit-cancel" onClick={() => setEditing(false)} disabled={saving}>
                        {c.cancel}
                      </button>
                    </div>
                    {mayDelete && (
                      <button
                        type="button"
                        className="cpc-edit-delete"
                        onClick={() => {
                          setDeleteError(null);
                          setConfirmDelete(true);
                        }}
                        disabled={saving}
                      >
                        {c.delete}
                      </button>
                    )}
                  </div>
                ) : (
                  <div style={{ minWidth: 0 }}>
                    {/* QA, 2026-12-29 — a customer who is a number alone: the number as the list writes it, and once. */}
                    <div className="cpc-name">{profile ? (isNumberAlone(profile.name) ? formatPhone(profile.name) : profile.name || c.noName) : ' '}</div>
                    {profile && isNumberAlone(profile.name) ? null : <div className="cpc-phone">{profile ? formatPhone(profile.phone) : ' '}</div>}
                  </div>
                )}
                {profile && !editing && mayEdit && (
                  <button type="button" className="cpc-edit-open" onClick={startEditing}>
                    {c.edit}
                  </button>
                )}
              </div>
              {deletedFor !== null && (
                <div className="cpc-deleted" role="status">
                  <span>{c.deleted(deletedFor)}</span>
                  <button type="button" onClick={undo} disabled={deleting}>
                    {deleting ? c.undoing : c.undo}
                  </button>
                  {deleteError && <p className="cpc-edit-error">{deleteError}</p>}
                </div>
              )}
              <div className="cpc-summary">
                {/* Owner, 29 Dec 2026 — the lifetime total is the sales: drawn for whoever is sent them. Without it, Visits takes the line. */}
                {seesSpend ? (
                  <div>
                    <span>{c.totalSpent}</span>
                    <strong>{profile ? spentWords(profile.lifetimeSpendMinor, formatMoney) : '—'}</strong>
                  </div>
                ) : null}
                <div>
                  <span>{c.totalVisits}</span>
                  <strong>{profile ? profile.visits : '—'}</strong>
                </div>
              </div>
            </>
          )}
        </header>

        <div className="cpc-body">
          {profile && (
            <>
              {/*
                Jira GRW-648 — points, above the derived figures and below the money.
                A balance is a fact about what this person is owed, not an insight drawn from their history,
                and it is the one line on this card the desk reads out loud to them.
              */}
              {rewards && (
                <>
                  {/*
                    QA 2026-10-28 — what the TILL will take off, not what the balance adds up to.
                    This said "Worth ₹75 off a bill" for a client with 75 points, 45 of them still inside the
                    business's hold: the till would honour ₹30 and the desk had read the larger number out to
                    them. A card that promises more than the till pays is an argument at the counter.
                    Two rules decide it, and both are already in this answer: the hold, and the floor under
                    which nothing may be spent at all.
                  */}
                  <h3 className="cpc-section">{c.points}</h3>
                  <div className="cpc-row cpc-points">
                    <span>
                      {spendable >= rewards.minRedeemPoints
                        ? c.pointsWorth(formatMoney(String(spendable * rewards.pointValueMinor)))
                        : c.pointsNeedMore(rewards.minRedeemPoints - spendable)}
                      {rewards.heldPoints > 0 && <em>{c.pointsHeld(rewards.heldPoints)}</em>}
                      {rewards.expiring && (
                        <em>{c.pointsExpire(rewards.expiring.points, new Date(rewards.expiring.at).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }))}</em>
                      )}
                    </span>
                    <strong>{c.pointsCount(rewards.balance)}</strong>
                  </div>
                </>
              )}

              {profile.phone ? (
                <>
                  <h3 className="cpc-section">{c.messages}</h3>
                  <div className="cpc-row cpc-quiet">
                    <span>
                      <span id="cpc-quiet-label">{c.dontMessage}</span>
                      <em id="cpc-quiet-hint">{profile.optedOut ? c.dontMessageOn : c.dontMessageOff}</em>
                      {quietError && <em className="cpc-edit-error" role="alert">{quietError}</em>}
                    </span>
                    <label className="switch">
                      <input
                        type="checkbox"
                        aria-labelledby="cpc-quiet-label"
                        aria-describedby="cpc-quiet-hint"
                        checked={profile.optedOut === true}
                        disabled={quietSaving || !mayEdit}
                        onChange={(e) => setQuiet(e.target.checked)}
                      />
                      <span className="switch-track">
                        <span className="switch-thumb" />
                      </span>
                    </label>
                  </div>
                </>
              ) : null}

              <h3 className="cpc-section">{c.insight}</h3>
              {profile.rows
                .filter((row) => {
                  if (row.label === 'visits' || row.label === 'spent') return false;
                  // And the average made from it: hidden by who is looking, also when an older API still sends the row.
                  if (!cardRowShown(row.label, seesSpend)) return false;
                  if (row.label === 'favourite' && !areas.services) return false;
                  if ((row.label === 'topProvider' || row.label === 'cancelRate') && !areas.bookings) return false;
                  return true;
                })
                .map((row) => (
                  <div className="cpc-row" key={row.label}>
                    <span>{c.rows[row.label as keyof typeof c.rows] ?? row.label}</span>
                    <strong style={{ color: tone(row) }}>{render(row)}</strong>
                  </div>
                ))}

              {profile.recent.length > 0 && (
                <>
                  <h3 className="cpc-section">{c.recent}</h3>
                  {/* Two visits can carry one timestamp (two services rung up together), and the API sends no id for a
                      visit — so the place in the list finishes the key. The list is drawn once and never reordered. */}
                  {profile.recent.map((visit, i) => (
                    <div className="cpc-row" key={`${visit.whenISO}-${i}`}>
                      <span>
                        {visit.service}
                        <em>{new Date(visit.whenISO).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })}</em>
                      </span>
                      <strong>{formatMoney(String(visit.amountMinor))}</strong>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>

        <footer className="cpc-foot">
          {/* Disabled with a reason rather than a tel: link to nothing. */}
          <a
            className={`cpc-btn ${profile?.phone ? '' : 'cpc-btn-off'}`}
            href={profile?.phone ? `tel:${profile.phone}` : undefined}
            title={profile?.phone ? undefined : c.noPhone}
          >
            <span className="cpc-btn-icon"><IconPhone /></span>
            {c.call}
          </a>
          {/*
            Owner, 9 Nov 2026 — WhatsApp lives here, one deliberate tap away, and no longer on the number in the
            list, where a thumb scrolling past opened a chat. It is the owner's own WhatsApp opening a chat with the
            person (wa.me), not a send from the business — the same manual link the list carried, never gated.
          */}
          {profile?.phone ? (
            <a className="cpc-btn" href={`https://wa.me/${waDigits(profile.phone)}`} target="_blank" rel="noreferrer">
              <span className="cpc-btn-icon"><IconWhatsApp /></span>
              {c.whatsapp}
            </a>
          ) : null}
          {/* By id, not by name in the search box. The search-by-name link
              landed on the Bookings screen's default day — today — so a client
              whose last visit was in July showed nothing at all.

              Where that history LIVES is the business's own. This one card is
              drawn for a salon, a shop and a restaurant alike, and it offered
              every one of them the diary: a restaurant has no `/appointments`,
              so the guard sent the owner Home and the button read as broken
              (owner, 2026-10-28). A shop's history is its Orders; the word
              follows, because the button should name the screen it opens and
              that screen is called Orders in this business's own nav.

              Neither area is a case that can happen today — a business has one
              or the other — but it is the reason this bug existed, so it is
              answered rather than assumed: no destination, no button. */}
          {history && (
            <a className={`cpc-btn cpc-btn-primary ${profile ? '' : 'cpc-btn-off'}`} href={profile ? `${history.href}${profile.id}` : undefined}>
              {history.label}
            </a>
          )}
        </footer>
      </div>
      {confirmDelete && (
        <ConfirmDialog
          title={c.deleteTitle}
          body={c.deleteBody(7)}
          confirmLabel={deleting ? c.deleting : c.deleteConfirm}
          tone="danger"
          busy={deleting}
          error={deleteError}
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}
