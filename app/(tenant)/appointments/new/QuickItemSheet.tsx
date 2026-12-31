'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useNewVisitCopy } from '../../lib/use-copy';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';
import { GST_SLABS_BP } from '../../components/TaxFields';

/**
 * Jira GRW-804 (FR-5) — a barcode this phone does not know, with no internet to ask: sold as a quick item, by a name, a price, a GST rate
 * from the shop's rates and how many pieces. The bill goes with it and the code; the server saves it with no stock and puts it on the
 * owner's Needs checking list, with the name, so a ₹1,200 bat sold as a ₹10 "quick item" is seen.
 *
 * Validations (card): name 1 to 80 letters, price over ₹0, 1 to 999 pieces, a rate from the list.
 */
export interface QuickItemTyped {
  name: string;
  priceMinor: number;
  gstRateBp: number;
  pieces: number;
  barcode: string;
}

const NAME_MAX = 80;
const PIECES_MAX = 999;
/** ₹ with up to two places: "120", "120.5", "120.50". */
const RUPEES = /^\d{1,7}(?:\.\d{1,2})?$/;

/** What the sheet's three boxes say, and which are wrong. Plain, so it is tested without a screen. */
export function readQuickItem(name: string, rupees: string, pieces: string, maxPieces = PIECES_MAX) {
  const trimmed = name.trim();
  const priceMinor = RUPEES.test(rupees.trim()) ? Math.round(Number(rupees.trim()) * 100) : 0;
  const count = /^\d{1,3}$/.test(pieces.trim()) ? Number(pieces.trim()) : 0;
  const most = Math.max(1, Math.min(PIECES_MAX, maxPieces));
  return { trimmed, priceMinor, count, most, nameWrong: trimmed.length < 1 || trimmed.length > NAME_MAX, priceWrong: priceMinor <= 0, piecesWrong: count < 1 || count > most };
}

/** `maxPieces`: what the bill has room for (a bill holds 30 pieces), and never more than 999. */
export function QuickItemSheet({ barcode, rateBp, maxPieces = PIECES_MAX, onDone, onClose }: { barcode: string; rateBp: number; maxPieces?: number; onDone: (item: QuickItemTyped) => void; onClose: () => void }) {
  const t = useTranslations('payFlow.quickItem');
  const nv = useNewVisitCopy();
  const ref = useRef<HTMLDivElement>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  useDialog(ref, { onClose, initialFocus: 'container' });
  // The cashier tapped "Add as a quick item": the name is what they type first.
  useEffect(() => {
    nameBox.current?.focus({ preventScroll: true });
  }, []);
  const [name, setName] = useState('');
  const [rupees, setRupees] = useState('');
  const [rate, setRate] = useState<number>(GST_SLABS_BP.includes(rateBp as (typeof GST_SLABS_BP)[number]) ? rateBp : 1800);
  const [pieces, setPieces] = useState('1');
  const [tried, setTried] = useState(false);

  const { trimmed, priceMinor, count, nameWrong, priceWrong, piecesWrong, most } = readQuickItem(name, rupees, pieces, maxPieces);
  const save = () => {
    setTried(true);
    if (nameWrong || priceWrong || piecesWrong) return;
    onDone({ name: trimmed, priceMinor, gstRateBp: rate, pieces: count, barcode });
  };

  // A tap beside the card closes it and presses nothing underneath (owner, 2026-10-28).
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pf-client pf-quick" role="dialog" aria-modal="true" aria-label={t('title')} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('title')}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {nv.close}
          </button>
        </div>
        <p className="pf-quick-code">{t('code', { code: barcode })}</p>
        <form
          className="pf-client-add-row"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="field">
            <label htmlFor="pf-quick-name">{t('name')}</label>
            <input
              id="pf-quick-name"
              ref={nameBox}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={NAME_MAX}
              autoComplete="off"
              aria-invalid={tried && nameWrong ? true : undefined}
              aria-describedby={tried && nameWrong ? 'pf-quick-name-err' : undefined}
            />
            {tried && nameWrong ? (
              <p id="pf-quick-name-err" className="field-error">
                {t('nameNeeded')}
              </p>
            ) : null}
          </div>
          <div className="pf-quick-pair">
            <div className="field">
              <label htmlFor="pf-quick-price">{t('price')}</label>
              <input
                id="pf-quick-price"
                type="text"
                inputMode="decimal"
                value={rupees}
                onChange={(e) => setRupees(e.target.value.replace(/[^\d.]/g, ''))}
                autoComplete="off"
                aria-invalid={tried && priceWrong ? true : undefined}
                aria-describedby={tried && priceWrong ? 'pf-quick-price-err' : undefined}
              />
            </div>
            <div className="field">
              <label htmlFor="pf-quick-pieces">{t('pieces')}</label>
              <input
                id="pf-quick-pieces"
                type="text"
                inputMode="numeric"
                value={pieces}
                onChange={(e) => setPieces(e.target.value.replace(/\D/g, '').slice(0, 3))}
                autoComplete="off"
                aria-invalid={tried && piecesWrong ? true : undefined}
                aria-describedby={tried && piecesWrong ? 'pf-quick-pieces-err' : undefined}
              />
            </div>
          </div>
          {tried && priceWrong ? (
            <p id="pf-quick-price-err" className="field-error">
              {t('priceNeeded')}
            </p>
          ) : null}
          {tried && piecesWrong ? (
            <p id="pf-quick-pieces-err" className="field-error">
              {t('piecesNeeded', { max: most })}
            </p>
          ) : null}
          <div className="pf-quick-rates" role="radiogroup" aria-label={t('gst')}>
            <span className="pf-quick-rates-label">{t('gst')}</span>
            <div className="pf-quick-rate-row">
              {GST_SLABS_BP.map((bp) => (
                <button key={bp} type="button" role="radio" aria-checked={rate === bp} className={`pf-chip ${rate === bp ? 'pf-chip-on' : ''}`} onClick={() => setRate(bp)}>
                  {t('rate', { pct: bp / 100 })}
                </button>
              ))}
            </div>
          </div>
          <p className="pf-quick-note">{t('note')}</p>
          <button type="submit" className="btn btn-primary">
            {t('add')}
          </button>
        </form>
      </div>
    </div>
  );
}
