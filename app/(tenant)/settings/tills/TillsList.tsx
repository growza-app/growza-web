'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney, intlLocale } from '../../lib/format';
import { LOW_SPACE_BYTES } from '../../lib/offline-bills';
import { isMute, seenAt, type TillRow, type TokenGap } from '../../lib/tills';

export const NAME_MAX = 30;
/** Empty takes the name off. */
export const nameOk = (name: string): boolean => name.trim().length <= NAME_MAX;

export function useTillName(): (till: Pick<TillRow, 'letter' | 'name'>) => string {
  const t = useTranslations('tills');
  return ({ letter, name }) => (name ? t('named', { name, letter }) : t('till', { letter }));
}

/** Jira GRW-799 (FR-3) — one card per till. "No bills waiting" is said only of one that is online now: of another nobody knows. */
export function TillsList({
  tills,
  several,
  owner,
  onRename,
  onLost,
  onFound,
  onReset,
}: {
  tills: TillRow[];
  /** More than one branch: each card names its own. */
  several: boolean;
  /** Only the owner says that a till is lost, or found. */
  owner: boolean;
  onRename: (till: TillRow) => void;
  onLost: (till: TillRow) => void;
  onFound: (till: TillRow) => void;
  /** Re-review 2 (C2, GRW-807) — the owner or a manager (the only ones on this page) starts a till's check again. */
  onReset?: (till: TillRow) => void;
}) {
  const t = useTranslations('tills');
  const locale = useLocale();
  const called = useTillName();
  // A calendar day, with no clock to shift it.
  const dayName = (day: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const dayOf = (iso: string, timeZone: string) => new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone }).format(new Date(iso));
  const which = (g: TokenGap) => {
    if (g.held > 0) return t('gapHeld', { held: g.held, missing: g.missing });
    if (g.tokens.length === 0) return '';
    const tokens = g.tokens.join(', ');
    return t('gapWhich', { tokens: g.missing > g.tokens.length ? t('gapMore', { tokens, n: g.missing - g.tokens.length }) : tokens });
  };

  if (tills.length === 0) {
    return (
      <div className="srp-empty" role="status">
        <p className="srp-empty-title">{t('none')}</p>
        <p className="srp-hint">{t('noneHint')}</p>
      </div>
    );
  }
  return (
    <ul className="srp-list">
      {tills.map((x) => {
        const mute = isMute(x);
        const { time, day } = seenAt(mute ? x.saidAt! : x.lastSeenAt, x.timezone, locale);
        const oldest = x.waiting?.oldestAt ? seenAt(x.waiting.oldestAt, x.timezone, locale) : null;
        const holds = x.waiting !== null && x.waiting.count > 0;
        const help = [x.refused > 0 && t('refused', { n: x.refused }), x.damaged > 0 && t('damaged', { n: x.damaged })].filter(Boolean);
        const about = [several && x.branch, x.lastUsedBy && t('usedBy', { name: x.lastUsedBy }), x.appVersion && t('app', { version: x.appVersion })].filter(Boolean);
        return (
          <li key={x.id} className="srp-card nc-card">
            <div className="srp-head">
              <h2 className="srp-name">{called(x)}</h2>
              <p className={`tl-seen${x.online ? ' is-online' : ''}`}>{x.online ? t('online') : day ? t(mute ? 'muteDay' : 'lastSeenDay', { time, day }) : t(mute ? 'mute' : 'lastSeen', { time })}</p>
            </div>
            {holds ? (
              <p className="nc-what tl-holds">{t('holds', { n: x.waiting!.count, amount: formatMoney(x.waiting!.amountMinor, 'INR', locale) })}</p>
            ) : x.waiting === null ? (
              <p className="srp-hint">{t('neverSaid')}</p>
            ) : x.online ? (
              <p className="srp-hint">{t('holdsNone')}</p>
            ) : null}
            {holds && oldest ? <p className="srp-hint">{t('oldest', { when: oldest.day ? `${oldest.day}, ${oldest.time}` : oldest.time })}</p> : null}
            {x.online || x.waiting === null ? null : <p className="srp-hint">{t('mayHold')}</p>}
            {help.length > 0 ? <p className="srp-hint">{help.join(' · ')}</p> : null}
            {x.gaps.length > 0 ? (
              <div className="nc-flag">
                {x.gaps.map((g) => (
                  <p key={g.day} className="nc-what">
                    {[t('gap', { day: dayName(g.day), till: called(x), given: g.given, arrived: g.arrived }), which(g)].filter(Boolean).join(' ')}
                  </p>
                ))}
                <p className="srp-hint">{t('gapHint')}</p>
              </div>
            ) : null}
            {x.freeBytes !== null && x.freeBytes < LOW_SPACE_BYTES ? <p className="srp-hint">{t('full')}</p> : null}
            {x.lost ? (
              <div className="nc-flag is-checked">
                <p className="nc-what">{x.lost.by ? t('lostBy', { name: x.lost.by, day: dayOf(x.lost.at, x.timezone) }) : t('lost', { day: dayOf(x.lost.at, x.timezone) })}</p>
                {x.lost.note ? <p className="nc-what">{x.lost.note}</p> : null}
              </div>
            ) : null}
            {/* Blind QA re-test (Q2) — the reset took: the card says so, and until when the till may take its new check. */}
            {x.checkOpenUntil ? (
              <p className="nc-flag nc-what" role="status">
                {(() => {
                  const by = seenAt(x.checkOpenUntil, x.timezone, locale);
                  return t('resetDone', { when: by.day ? `${by.time}, ${by.day}` : by.time });
                })()}
              </p>
            ) : null}
            {about.length > 0 ? <p className="srp-hint">{about.join(' · ')}</p> : null}
            <div className="nc-actions">
              <button type="button" className="btn btn-ghost nc-btn" onClick={() => onRename(x)}>
                {t('rename')}
              </button>
              {owner ? (
                <button type="button" className="btn btn-ghost nc-btn" onClick={() => (x.lost ? onFound(x) : onLost(x))}>
                  {t(x.lost ? 'found' : 'markLost')}
                </button>
              ) : null}
              {onReset && !x.lost ? (
                <button type="button" className="btn btn-ghost nc-btn" onClick={() => onReset(x)}>
                  {t('resetCheck')}
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
