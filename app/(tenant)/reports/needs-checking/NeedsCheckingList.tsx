'use client';

import { useLocale, useTranslations } from 'next-intl';
import { reasonWords } from '../../lib/built-in-words';
import type { BillToCheck, FlagToCheck, NeedsChecking } from '../../lib/api-types';
import { formatMoney, intlLocale } from '../../lib/format';
import AppLink from '../../../shared/AppLink';
import { billKeyOf, flagWords, notSavedWords, type FlagWords } from './flag-words';

/** Jira GRW-809 — an order taken online has a number alone: shown "#03", as the queue says it. A till's own token is as it is. */
const tokenSays = (token: string | number | null | undefined) => (token != null && /^\d+$/.test(String(token)) ? `#${token}` : token);

/**
 * Jira GRW-798 (FR-5) — one card per bill: the amount and what does not fit first, then who, when and which till. Every flag has its own
 * mark; a count is offered only where the shelf was counted without this sale. None of it is red: the money is taken.
 */
export function NeedsCheckingList({
  data,
  timezone,
  several,
  shop,
  busy,
  onMark,
  onSeen,
  loadingMore,
  onMore,
  onRemove,
  isOwner = false,
  onDecide,
}: {
  data: NeedsChecking;
  timezone: string;
  /** More than one branch is shown: each card names its own. */
  several: boolean;
  /** The bill opens on its order page, and the shelf at Stock; elsewhere in the register and at Products. */
  shop: boolean;
  /** Flags, and bills saved differently, being marked now. */
  busy: ReadonlySet<string>;
  /** `today`: Jira GRW-802 — a bill of an ended year that waits is dated today, not with its sale's time. */
  onMark: (flag: FlagToCheck, date?: 'today') => void;
  /** A bill saved differently is looked at. */
  onSeen: (bill: NeedsChecking['notSaved'][number]) => void;
  /** The list whose next page is being read. */
  loadingMore: keyof NeedsChecking['more'] | null;
  onMore: (list: keyof NeedsChecking['more']) => void;
  onRemove: (bill: NeedsChecking['notSaved'][number]) => void;
  /** Jira GRW-806 — the owner alone says what becomes of a second payment. */
  isOwner?: boolean;
  onDecide?: (paymentId: string, decision: 'refund' | 'advance') => void;
}) {
  const t = useTranslations('needsChecking');
  // Jira GRW-807 (blind QA) — a dish's reason from the chips, in the reader's words.
  const tables = useTranslations('posTables');
  const locale = useLocale();
  const money = (minor: number) => formatMoney(minor, 'INR', locale);
  const clock = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: timezone });
  const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? clock.format(new Date(iso)) : '');
  // Jira GRW-802 — a month and a day as the flag keeps them, read as dates of the calendar (noon UTC: the same day everywhere).
  const calendar = (iso: string, o: Intl.DateTimeFormatOptions) => (/^\d{4}-\d{2}(-\d{2})?$/.test(iso) ? new Intl.DateTimeFormat(intlLocale(locale), { ...o, timeZone: 'UTC' }).format(new Date(`${iso.length === 7 ? `${iso}-15` : iso}T12:00:00Z`)) : iso);
  const month = (ym: string) => calendar(ym, { month: 'long', year: 'numeric' });
  const day = (d: string) => calendar(d, { day: 'numeric', month: 'short', year: 'numeric' });
  const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(iso));
  const about = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ');
  const people = (b: { takenBy: string | null; sentBy: string | null }) => [b.takenBy && t('takenBy', { name: b.takenBy }), b.sentBy && t('sentBy', { name: b.sentBy })];
  const more = (list: keyof NeedsChecking['more']) =>
    data.more[list] ? (
      <button type="button" className="btn btn-ghost nc-btn" disabled={loadingMore !== null} onClick={() => onMore(list)}>
        {t(loadingMore === list ? 'loadingMore' : 'more')}
      </button>
    ) : null;
  const returnHref = (b: BillToCheck) => (shop ? `/orders/${b.saleId}?return=1` : `/sales?filter=products&date=${dayOf(b.soldAt)}&to=${dayOf(b.soldAt)}`);
  const countHref = (b: BillToCheck, name: string) => `${shop ? '/stock' : '/products'}?branch=${encodeURIComponent(b.locationId)}&find=${encodeURIComponent(name)}`;

  const markedBy = (name: string | null, at: string) => (name ? t('checkedBy', { name, when: when(at) }) : t('checked', { when: when(at) }));
  const soldOn = (lines: Array<{ name: string; qty: number }>) => lines.map((l) => (l.qty > 1 ? `${l.name} × ${l.qty}` : l.name)).join(', ');
  const differsBy = (saved: number, till: number | null) => t(`savedAs.${till === null ? 'unknown' : till === saved ? 'items' : 'total'}`, { saved: money(saved), till: money(till ?? 0) });
  const flagSays = (words: FlagWords) => (
    <>
      {words.names.length > 0 ? <strong>{words.names.join(', ')}. </strong> : null}
      {t(`flag.${words.key}`, words.values)}
      {(words.also ?? []).map((k) => ` ${t(`flag.${k}`, words.values)}`).join('')}
      {(words.credited ?? []).map((c) => ` ${t('flag.booking_credited', c)}`).join('')}
    </>
  );
  // Jira GRW-806 — "Neha's visit may be paid twice: ₹1,200 UPI and ₹1,200 cash": the guest, read now, and each way in plain words.
  const way = (mode: unknown) => (mode === 'cash' || mode === 'card' || mode === 'upi' || mode === 'other' ? t(`way.${mode}`) : '');
  const wordsOf = (guest: string | null | undefined, f: Parameters<typeof flagWords>[0]): FlagWords => {
    const words = flagWords(f, { money, when, month, day, reason: (r) => reasonWords(r, tables) });
    // Review R1-PII — a booking moved to a later day names the guest as read now, never from the flag.
    if (words.key === 'booking_moved_later_nameless' || words.key === 'booking_moved_later_part_nameless') {
      return guest ? { ...words, key: words.key === 'booking_moved_later_nameless' ? 'booking_moved_later' : 'booking_moved_later_part', values: { ...words.values, guest } } : words;
    }
    if (words.key === 'paid_twice_elsewhere') {
      return { ...words, key: guest ? 'paid_twice_elsewhere' : 'paid_twice_elsewhere_nameless', values: { ...words.values, guest: guest ?? '', againWay: way(words.values?.againWay) } };
    }
    if (words.key !== 'paid_twice') return words;
    return { ...words, key: guest ? 'paid_twice' : 'paid_twice_nameless', values: { ...words.values, guest: guest ?? '', firstWay: way(words.values?.firstWay), againWay: way(words.values?.againWay) } };
  };
  /** The second payments of a visit, each with the owner's two ways on, or what the owner chose. */
  // Money kept beside the sale: its flag is closed by the owner's choice of each payment, never by "Looks right".
  const isTwice = (f: FlagToCheck) => f.code === 'paid_twice' || f.code === 'paid_when_cancelled';
  const paidTwice = (b: BillToCheck) =>
    (b.paidTwice ?? []).map((p) =>
      p.decision ? (
        <p key={p.id} className="srp-hint">{t(p.decision === 'refund' ? 'twice.refunded' : 'twice.advanced', { amount: money(p.amountMinor) })}</p>
      ) : isOwner && onDecide ? (
        <div key={p.id} className="nc-actions">
          <button type="button" className="btn nc-btn" disabled={busy.has(p.id)} onClick={() => onDecide(p.id, 'refund')}>
            {t('twice.refund', { amount: money(p.amountMinor) })}
          </button>
          <button type="button" className="btn btn-ghost nc-btn" disabled={busy.has(p.id)} onClick={() => onDecide(p.id, 'advance')}>
            {t('twice.advance')}
          </button>
        </div>
      ) : (
        <p key={p.id} className="srp-hint">{t('twice.owner')}</p>
      ),
    );
  const notSaved = data.notSaved.filter((b) => !b.saved);
  const differs = data.notSaved.flatMap((b) => (b.saved ? [{ ...b, saved: b.saved }] : []));
  // Nothing to do here, so it is closed until the owner wants it.
  const removed = data.removed?.length ? (
    <details className="nc-removed">
      <summary>{t('removedTitle')}</summary>
      <ul className="srp-list">
        {data.removed.map((b) => (
          <li key={b.id} className="srp-card nc-card">
            <div className="srp-head">
              <p className="nc-amount">{b.totalMinor === null ? t('amountUnknown') : money(b.totalMinor)}</p>
              {b.token ? <p className="nc-token">{tokenSays(b.token)}</p> : null}
            </div>
            <p className="nc-what">{b.reason}</p>
            {b.lines.length > 0 ? <p className="srp-hint">{soldOn(b.lines)}</p> : null}
            <p className="srp-hint">
              {about([b.removedBy ? t('removedBy', { name: b.removedBy, when: when(b.removedAt) }) : t('removedOn', { when: when(b.removedAt) }), b.takenBy && t('takenBy', { name: b.takenBy }), several && b.branch])}
            </p>
          </li>
        ))}
      </ul>
      {more('removed')}
    </details>
  ) : null;

  const checked = data.checked?.length ? (
    <details className="nc-removed">
      <summary>{t('checkedTitle')}</summary>
      <ul className="srp-list">
        {data.checked.map((b) => (
          <li key={b.id} className="srp-card nc-card">
            <div className="srp-head">
              <p className="nc-amount">{money(b.totalMinor)}</p>
              {b.token ? <p className="nc-token">{tokenSays(b.token)}</p> : null}
            </div>
            <p className="nc-what">
              {b.code === 'saved_differently' ? differsBy(b.totalMinor, typeof b.detail.totalMinor === 'number' ? b.detail.totalMinor : null) : flagSays(wordsOf(null, b))}
            </p>
            <p className="srp-hint">{about([markedBy(b.checkedBy, b.checkedAt), b.cancelledBy && t('cancelledBy', { name: b.cancelledBy }), b.takenBy && t('takenBy', { name: b.takenBy }), several && b.branch])}</p>
          </li>
        ))}
      </ul>
      {more('checked')}
    </details>
  ) : null;

  /*
   * Jira GRW-804 (loophole) — "Is the piece in your hand?" can always be answered yes: how often each person did, in the last 30 days, so a
   * cashier who always says yes is seen. The owner's alone; closed until wanted, as the lists above.
   */
  const byHand = data.byHand?.length ? (
    <details className="nc-removed" open>
      <summary>{t('byHandTitle')}</summary>
      <ul className="nc-by-hand">
        {data.byHand.map((h) => (
          <li key={h.takenBy ?? ''}>
            {t('byHandRow', { name: h.takenBy ?? t('byHandNobody'), pieces: h.pieces, bills: h.bills })}
            {/* Review S6 — past the count on a bill that never asked, and quick items, beside it. */}
            {h.unaskedPieces ? <span className="nc-by-hand-more">{t('byHandUnasked', { pieces: h.unaskedPieces, bills: h.unaskedBills ?? 0 })}</span> : null}
            {h.quickPieces ? <span className="nc-by-hand-more">{t('byHandQuick', { pieces: h.quickPieces, bills: h.quickBills ?? 0 })}</span> : null}
          </li>
        ))}
      </ul>
      <p className="srp-hint">{t('byHandHint')}</p>
    </details>
  ) : null;

  // Jira GRW-809 (FR-8) — orders of earlier days still to be paid: each opens on its order page.
  const notPaid = data.notPaid?.length ? (
    <section aria-labelledby="nc-not-paid">
      <h2 id="nc-not-paid" className="nc-title">{t('notPaidTitle')}</h2>
      <ul className="srp-list">
        {data.notPaid.map((o) => (
          <li key={o.saleId} className="srp-card nc-card">
            <p className="nc-amount">{money(o.totalMinor)}</p>
            <p className="nc-what">{[tokenSays(o.token), when(o.soldAt), o.branch].filter(Boolean).join(' · ')}</p>
            <div className="nc-actions">
              <AppLink className="btn nc-btn" href={`/orders/${o.saleId}`}>
                {t('openOrder')}
              </AppLink>
            </div>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  if (data.bills.length === 0 && data.notSaved.length === 0 && !notPaid) {
    return (
      <>
        <div className="srp-empty" role="status">
          <p className="srp-empty-title">{t('none')}</p>
          <p className="srp-hint">{t('noneHint')}</p>
        </div>
        {byHand}
        {checked}
        {removed}
      </>
    );
  }
  return (
    <>
      {notPaid}
      {notSaved.length > 0 ? (
        <section aria-labelledby="nc-not-saved">
          <h2 id="nc-not-saved" className="nc-title">{t('notSavedTitle')}</h2>
          <p className="srp-hint">{t('notSavedIntro')}</p>
          <ul className="srp-list">
            {notSaved.map((b) => (
              <li key={b.id} className="srp-card nc-card">
                <div className="srp-head">
                  <p className="nc-amount">{b.totalMinor === null ? t('amountUnknown') : money(b.totalMinor)}</p>
                  {b.token ? <p className="nc-token">{tokenSays(b.token)}</p> : null}
                </div>
                {/* Blind QA re-test (Q1, AC-6) — a stopped table says which table, and shows every dish on its bill with the dishes' total. */}
                {b.table ? <p className="nc-table">{t('tableName', { table: b.table.name })}</p> : null}
                <p className="nc-what">{t(`notSaved.${notSavedWords(b.reason)}`)}</p>
                {/* Security re-probe N3 (GRW-807) — a stopped table whose payment the till took: money was taken, so never charge again. */}
                {/* Re-review 4 (E3) — the till says it took more than the server can show (paid or closed elsewhere): said, with no amount. */}
                {b.takenClaimedMore ? (
                  <p className="nc-what nc-taken">{t('moneyTakenUnsure')}</p>
                ) : b.taken && b.taken.length > 0 ? (
                  <p className="nc-what nc-taken">{t('moneyTaken', { paid: b.taken.map((p) => `${money(p.amountMinor)} ${way(p.mode)}`.trim()).join(' + ') })}</p>
                ) : null}
                {b.table ? (
                  <>
                    {b.table.lines.length > 0 ? (
                      <ul className="nc-dishes" aria-label={t('tableDishes')}>
                        {b.table.lines.map((l, i) => (
                          <li key={i}>
                            <span>{t('tableDish', { name: l.name, qty: l.qty })}</span>
                            <span className="nc-dish-amount">{money(l.amountMinor)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="srp-hint">{t('tableNoDishes')}</p>
                    )}
                    <p className="nc-what nc-dish-total">{t('tableTotal', { total: money(b.table.totalMinor) })}</p>
                  </>
                ) : b.lines.length > 0 ? (
                  <p className="srp-hint">{soldOn(b.lines)}</p>
                ) : null}
                {b.own ? <p className="srp-hint">{t(b.takenBy ? 'own' : 'ownUnknown')}</p> : null}
                <div className="nc-foot">
                  <p className="srp-hint">{about([when(b.takenAt ?? b.receivedAt), ...people(b), several && b.branch])}</p>
                  {b.own ? null : (
                    <button type="button" className="btn btn-ghost nc-btn" onClick={() => onRemove(b)}>
                      {t('remove.open')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {differs.length > 0 ? (
        <section aria-labelledby="nc-saved-as">
          <h2 id="nc-saved-as" className="nc-title">{t('savedAsTitle')}</h2>
          <p className="srp-hint">{t('savedAsIntro')}</p>
          <ul className="srp-list">
            {differs.map((b) => (
              <li key={b.id} className="srp-card nc-card">
                <div className="srp-head">
                  <p className="nc-amount">{money(b.saved.totalMinor)}</p>
                  {b.token ? <p className="nc-token">{tokenSays(b.token)}</p> : null}
                </div>
                <p className="nc-what">{differsBy(b.saved.totalMinor, b.totalMinor)}</p>
                {b.saved.lines.length > 0 ? <p className="srp-hint">{t('savedAs.savedItems', { items: soldOn(b.saved.lines) })}</p> : null}
                {b.lines.length > 0 ? <p className="srp-hint">{t('savedAs.tillItems', { items: soldOn(b.lines) })}</p> : null}
                <div className="nc-foot">
                  <p className="srp-hint">{about([when(b.takenAt ?? b.receivedAt), ...people(b), several && b.branch])}</p>
                  <button type="button" className="btn nc-btn" disabled={busy.has(b.id)} onClick={() => onSeen(b)}>
                    {t('looksRight')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {more('notSaved')}
      {data.bills.length > 0 ? (
        <section aria-labelledby="nc-flagged">
          <h2 id="nc-flagged" className="nc-title">{t('flaggedTitle')}</h2>
          <p className="srp-hint">{t('intro')}</p>
          <ul className="srp-list">
            {data.bills.map((b) => {
              // Each flag has its own people (Jira GRW-809). An older API says it of the bill only.
              const ownFlag = (f: FlagToCheck) => f.own ?? b.own;
              const open = b.flags.filter((f) => !f.checkedAt && !isTwice(f));
              const allOwn = open.length > 0 ? open.every(ownFlag) : b.own;
              return (
              <li key={billKeyOf(b)} className="srp-card nc-card">
                <div className="srp-head">
                  <p className="nc-amount">{money(b.totalMinor)}</p>
                  <p className="nc-token">{b.token ? tokenSays(b.token) : b.till ? t('till', { letter: b.till }) : ''}</p>
                </div>
                {b.guest ? <p className="nc-guest">{b.guest}</p> : null}
                <ul className="nc-flags">
                  {b.flags.map((f) => {
                    const words = wordsOf(b.guest, f);
                    const twice = isTwice(f);
                    const own = ownFlag(f);
                    return (
                      <li key={f.id} className={`nc-flag${f.checkedAt ? ' is-checked' : ''}`}>
                        <p className="nc-what">{flagSays(words)}</p>
                        {f.cancelledBy ? <p className="srp-hint">{t('cancelledBy', { name: f.cancelledBy })}</p> : null}
                        {/* One list of payments a card, under the first flag that has money waiting. */}
                        {f === b.flags.find(isTwice) ? paidTwice(b) : null}
                        {twice && !f.checkedAt ? null : f.checkedAt ? (
                          <p className="srp-hint">{markedBy(f.checkedBy, f.checkedAt)}</p>
                        ) : own && !words.count ? null : (
                          <div className="nc-actions">
                            {words.count ? (
                              <AppLink className="btn nc-btn" href={countHref(b, words.count.name)}>
                                {t('count')}
                              </AppLink>
                            ) : null}
                            {own ? null : (
                              <button type="button" className={`btn${words.count ? ' btn-ghost' : ''} nc-btn`} disabled={busy.has(f.id)} onClick={() => onMark(f)}>
                                {t(words.key === 'month_closed_held' ? 'keepDate' : 'looksRight')}
                              </button>
                            )}
                            {/* Jira GRW-802 (re-review #1) — or its GST bill is dated today, in this year's series. */}
                            {!own && words.key === 'month_closed_held' ? (
                              <button type="button" className="btn btn-ghost nc-btn" disabled={busy.has(f.id)} onClick={() => onMark(f, 'today')}>
                                {t('dateToday')}
                              </button>
                            ) : null}
                          </div>
                        )}
                        {own && !allOwn && !twice && !f.checkedAt ? <p className="srp-hint">{t('ownFlag')}</p> : null}
                      </li>
                    );
                  })}
                </ul>
                {allOwn ? <p className="srp-hint">{t(b.takenBy ? 'own' : 'ownUnknown')}</p> : null}
                <div className="nc-foot">
                  <p className="srp-hint">{about([when(b.soldAt), b.till && t('till', { letter: b.till }), ...people(b), several && b.branch])}</p>
                  {b.returnable === false ? null : (
                    <AppLink className="btn btn-ghost nc-btn" href={returnHref(b)}>
                      {t('return')}
                    </AppLink>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
          {more('bills')}
        </section>
      ) : null}
      {byHand}
      {checked}
      {removed}
    </>
  );
}
