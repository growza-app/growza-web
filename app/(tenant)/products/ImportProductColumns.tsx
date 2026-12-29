'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useAreas } from '../components/SessionProvider';
import { samplesFor } from '../services/import-columns';
import { FIELDS, fieldAt, matchedAll, missingRequired, notOffered, withColumnAs, type ColumnMap, type Field } from './product-import';

/**
 * Match the columns of the owner's file to what a product needs.
 *
 * When the guess found the name and the price — what a conventionally named sheet gets — this is a short
 * confirmation, one line per column, and a Change button. Only when something required is missing, or the owner
 * presses Change, does it open into a card per column of THEIR file, in THEIR order, with a couple of the values
 * in it: they are thinking "what is my Qty column used for", not "where does Stock come from".
 */
export function ImportProductColumns({
  headers,
  rows,
  map,
  onMap,
  sizesOn = false,
  suppliersOn = false,
  without,
  remember = false,
  onRemember,
  remembered = false,
  onBack,
  onNext,
}: {
  headers: string[];
  rows: string[][];
  map: ColumnMap;
  onMap: (next: ColumnMap) => void;
  /** Jira GRW-770 — a Colour column is offered only where products can have sizes. */
  sizesOn?: boolean;
  /** Jira GRW-775 — a Supplier column is offered only where the supplier list can be opened (a shop's Stock › Suppliers). */
  suppliersOn?: boolean;
  /**
   * Retail QA 2026-12-29 — the fields a column cannot become here: the same list the match was made without (`notOffered`), so
   * the short list and the choices under Change always agree. Left out, it is made from the two switches above, for one who is
   * sent what things cost.
   */
  without?: readonly Field[];
  /** Jira GRW-770 — keep this match for the business's next file with the same columns. */
  remember?: boolean;
  onRemember?: (on: boolean) => void;
  /** The match came from the one kept last time. */
  remembered?: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const t = useTranslations('products.import');
  const counted = useAreas().stock;
  const [changing, setChanging] = useState(() => !matchedAll(map));
  const missing = missingRequired(map);
  const label = (f: Field) => (!counted && f === 'name' ? t('fields.nameUncounted') : t(`fields.${f}`));
  // Code review 2026-12-29, sixth pass #2 — ONE list (`notOffered`). This step had a second one for a business that keeps no count,
  // so the short list said a column was read that Change could not give back.
  const notHere = without ?? notOffered({ sizesOn, suppliersOn, expiryOn: true, counted, seesCost: true });
  const availableFields = FIELDS.filter((f) => !notHere.includes(f.key));
  const headerOf = (i: number) => headers[i] || t('column', { n: i + 1 });
  const unused = headers.map((_, i) => i).filter((i) => fieldAt(map, i) === null);

  return (
    <>
      <p className="confirm-body">{t.rich(changing ? 'mapBody' : 'mapDone', { count: rows.length, b: (chunks) => <strong>{chunks}</strong> })}</p>
      {remembered && !changing && <p className="import-unused">{t('remembered')}</p>}

      {!changing ? (
        <>
          <ul className="import-matched">
            {headers.map((_, i) => {
              const field = fieldAt(map, i);
              if (!field) return null;
              return (
                <li key={i}>
                  <span className="import-matched-col">{headerOf(i)}</span>
                  <span className="import-matched-becomes">{label(field)}</span>
                </li>
              );
            })}
          </ul>
          {unused.length > 0 && <p className="import-unused">{t('notUsed', { names: unused.map(headerOf).join(', ') })}</p>}
          <button type="button" className="btn btn-ghost import-change" onClick={() => setChanging(true)}>
            {t('change')}
          </button>
        </>
      ) : (
        <>
          {missing.length > 0 && (
            <div role="alert" className="import-need">
              {missing.map((f) => (
                <p key={f}>{t(f === 'name' ? 'missingName' : 'missingPrice')}</p>
              ))}
            </div>
          )}
          <ul className="import-cols is-roomy">
            {headers.map((_, i) => {
              const samples = samplesFor(rows, i);
              return (
                <li key={i} className="import-col">
                  <div className="import-col-head">
                    <span className="import-col-name">{headerOf(i)}</span>
                    <span className="import-col-sample">{samples.length > 0 ? samples.join(' · ') : t('sampleEmpty')}</span>
                  </div>
                  <label className="import-col-pick">
                    <span className="field-label">{t('becomes')}</span>
                    <select value={fieldAt(map, i) ?? 'skip'} onChange={(e) => onMap(withColumnAs(map, i, e.target.value === 'skip' ? null : (e.target.value as Field)))}>
                      <option value="skip">{t('skipColumn')}</option>
                      {availableFields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {label(f.key)}
                          {f.required ? ` (${t('needed')})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {onRemember && (
        <label className="import-remember">
          <input type="checkbox" checked={remember} onChange={(e) => onRemember(e.target.checked)} />
          <span>{t('remember')}</span>
        </label>
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          {t('back')}
        </button>
        <button type="button" className="btn" disabled={missing.length > 0} onClick={onNext}>
          {t('check', { count: rows.length })}
        </button>
      </div>
    </>
  );
}
