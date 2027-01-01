'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api, ApiError, formatMoney } from '../lib/api';
import { tableOnce } from '../lib/sent-again';
import { IconMinus, IconPlus } from '../components/icons';
import type { PosDailyToken, PosTokenItem } from './pos-helpers';

const keyOf = (i: PosTokenItem) => `${i.productId ?? ''}|${i.variantId ?? ''}|${i.name}`;
/** A dish on the card can be edited when it is a product line we know (a service leg, or a row from an older API, cannot). */
const editable = (i: PosTokenItem) => Boolean(i.productId) && (i.lines?.length ?? 0) > 0;

/**
 * Jira GRW-747 — owner, 2026-11-23: "keep it simple, should be able to edit in same card". An unpaid takeaway's dishes get − and + right on
 * its Pickup card; Save makes the order what the card shows. Fewer comes off the bill (the server's take-off: charged nothing, the kitchen
 * told, its stock given back); more adds the same dish (the server's Add items). No reason is asked: it is recorded as changed at the counter.
 * Asked only when the server must know: was a dish the kitchen got, and never ticked Done, already cooked?
 *
 * What the person wants is kept as the COUNT per dish, not as a difference: when a save stops part way (the cooked question, or another till
 * changed the order), the card reads the order again and the next Save works out what is still to do from what is there now.
 */
export default function PickupCardEdit({
  token,
  onClose,
  onSaved,
  onChanged,
}: {
  token: PosDailyToken;
  onClose: () => void;
  /** Saved: the board reads again and says so. */
  onSaved: (said: string) => void;
  /** Part of a save went through: read the order again, and stay open. */
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('pos');
  const tt = useTranslations('posTables');
  /*
   * QA 2026-11-23 (finding 1) — only the dishes this person touched are theirs to change. `want` holds a count for a dish once it is
   * tapped, and `base` what that dish was at that moment. A dish nobody touched here follows the order as Pickup reads it again (every
   * 20 seconds), so another till adding a naan is never taken back off by this Save; a touched dish that another till changed since is
   * refused and shown as it is now, rather than overwritten.
   */
  const [want, setWant] = useState<Record<string, number>>({});
  const [base, setBase] = useState<Record<string, number>>({});
  /*
   * QA 2026-11-23 (finding 4) — "already cooked?" is asked of ONE dish, by name, and answered for that dish alone: two dishes taken off in
   * one Save may be one cooked and one not, and a single unnamed answer sent the wrong one's ingredients back to (or out of) stock.
   */
  const [cookedOf, setCookedOf] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<{ key: string; name: string } | null>(null);
  const waitingForAnswer = asking !== null && cookedOf[asking.key] === undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * QA 2026-11-23 (finding 2) — a dish chosen with add-ons ("Veg Biryani + Hot") cannot be made one more of here: Add items sends no
   * choices, so the server refused a required one ("Pick one Spice") and made an optional one a plain dish at another price. Its +
   * says where one more is added instead — Add items, which asks the choices — rather than greying out with no reason.
   */
  const [needsChoices, setNeedsChoices] = useState<string | null>(null);

  /*
   * QA 2026-11-23 — only the dishes. A business that adds GST on top has a GST row on the card, with no − or +: counted here it kept
   * "nothing left" from ever being true (an order of only GST could be saved) and its old amount in "Now". The server works the GST
   * out again on Save, and the message after Save says the order's real total.
   */
  const rows = token.items.filter((i) => Boolean(i.productId));
  const unit = (i: PosTokenItem) => (i.qty > 0 ? i.paidMinor / i.qty : (i.priceMinor ?? 0));
  const countOf = (i: PosTokenItem) => (editable(i) ? (want[keyOf(i)] ?? i.qty) : i.qty);
  const touched = (i: PosTokenItem) => editable(i) && keyOf(i) in want;
  const amountOf = (i: PosTokenItem) => {
    const n = countOf(i);
    return n <= i.qty ? Math.round(unit(i) * n) : i.paidMinor + (i.priceMinor ?? 0) * (n - i.qty);
  };
  const nowMinor = rows.reduce((s, i) => s + amountOf(i), 0);
  const changed = rows.some((i) => touched(i) && countOf(i) !== i.qty);
  const nothingLeft = rows.every((i) => countOf(i) === 0);
  const set = (i: PosTokenItem, n: number) => {
    const k = keyOf(i);
    if (i.hasAddons && n > Math.max(i.qty, want[k] ?? i.qty)) {
      setNeedsChoices(i.name);
      return;
    }
    setNeedsChoices(null);
    if (!(k in base)) setBase((b) => ({ ...b, [k]: i.qty }));
    setWant((w) => ({ ...w, [k]: Math.max(0, Math.min(99, n)) }));
  };

  const save = async () => {
    if (!changed || nothingLeft || busy || waitingForAnswer) return;
    // A dish tapped here that another till changed since (or took off whole): nothing is saved; it shows what the order has now.
    const moved = Object.keys(want).filter((k) => {
      const now = rows.find((i) => keyOf(i) === k);
      return !now || now.qty !== base[k];
    });
    if (moved.length > 0) {
      const names = moved.map((k) => rows.find((i) => keyOf(i) === k)?.name ?? k.split('|')[2]).join(', ');
      const drop = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => !moved.includes(k)));
      setWant(drop);
      setBase(drop);
      setError(t('editChangedElsewhere', { names }));
      return;
    }
    setBusy(true);
    setError(null);
    let wrote = false;
    // What the order holds after each call that went through, so a Save stopped part way knows where it stands.
    const after = { ...base };
    /** The dish being taken off when the server asked: the question names it. */
    let doing: PosTokenItem | null = null;
    try {
      const reason = t('editReason');
      for (const i of rows) {
        if (!touched(i)) continue;
        let off = i.qty - countOf(i);
        doing = i;
        // Newest line first: what was added last comes off first.
        for (const line of [...(i.lines ?? [])].reverse()) {
          if (off <= 0) break;
          const take = Math.min(off, line.qty);
          await tableOnce(`off:${token.id}:${line.id}:${take}:${reason}`, token.id, (keys) => api.cancelBillItems(token.id, [line.id], reason, cookedOf[keyOf(i)], { qty: take, seenQty: line.qty }, keys));
          wrote = true;
          off -= take;
          after[keyOf(i)] = (after[keyOf(i)] ?? i.qty) - take;
        }
      }
      const more = rows
        .filter((i) => touched(i) && countOf(i) > i.qty)
        .map((i) => {
          const n = countOf(i) - i.qty;
          return { productId: i.productId!, ...(i.variantId ? { variantId: i.variantId } : {}), qty: n, paidMinor: (i.priceMinor ?? 0) * n };
        });
      let total = nowMinor;
      if (more.length > 0) {
        total = (await tableOnce(`add:${token.id}:${JSON.stringify(more)}`, token.id, (keys) => api.addToPendingCounterSale(token.id, more, keys))).totalMinor;
        for (const i of rows) if (touched(i) && countOf(i) > i.qty) after[keyOf(i)] = countOf(i);
      }
      onSaved(t('editSaved', { token: token.tokenLabel, amount: formatMoney(String(total)) }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'cooked_unknown' && doing) {
        setAsking({ key: keyOf(doing), name: doing.name });
      } else {
        setError(e instanceof ApiError ? e.message : t('editFailed'));
      }
      // Some of it may have gone through: show the order as it is now; the counts asked for stay, so Save finishes the rest.
      if (wrote || (e instanceof ApiError && e.code === 'line_changed')) await onChanged();
      setBase(after);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos-qedit">
      <ul className="pos-qcard-items pos-qedit-items">
        {rows.map((i, n) => (
          <li key={n} className={`pos-qcard-item pos-qedit-item${countOf(i) === 0 ? ' is-off' : ''}`}>
            {editable(i) ? (
              <span className="pos-qedit-step" role="group" aria-label={i.name}>
                <button type="button" className="pos-qedit-btn" aria-label={t('editLess', { name: i.name })} disabled={busy || countOf(i) <= 0} onClick={() => set(i, countOf(i) - 1)}>
                  <IconMinus />
                </button>
                <span className="pos-qedit-n" aria-live="polite">
                  {countOf(i)}
                </span>
                <button type="button" className="pos-qedit-btn" aria-label={t('editMore', { name: i.name })} disabled={busy} onClick={() => set(i, countOf(i) + 1)}>
                  <IconPlus />
                </button>
              </span>
            ) : (
              <span className="pos-qcard-item-qty">{i.qty}×</span>
            )}
            <span className="pos-qcard-item-name">{i.name}</span>
            <span className="pos-qcard-item-amt">{formatMoney(String(amountOf(i)))}</span>
          </li>
        ))}
      </ul>
      <p className="pos-qedit-now">
        <span>{t('editNow')}</span>
        <strong>{formatMoney(String(nowMinor))}</strong>
      </p>
      {needsChoices ? (
        <p className="field-hint pos-qedit-warn" role="status">
          {t('editMoreHasChoices', { name: needsChoices })}
        </p>
      ) : null}
      {nothingLeft ? (
        <p className="field-hint pos-qedit-warn" role="status">
          {t('editEverythingOff')}
        </p>
      ) : null}
      {asking ? (
        <fieldset className="tb-cooked">
          <legend className="field-hint">{t('editCookedQuestion', { name: asking.name })}</legend>
          <div className="tb-cooked-pair">
            <button type="button" className={`btn btn-ghost ${cookedOf[asking.key] === false ? 'is-on' : ''}`} aria-pressed={cookedOf[asking.key] === false} onClick={() => setCookedOf((c) => ({ ...c, [asking.key]: false }))}>
              {tt('cookedNo')}
            </button>
            <button type="button" className={`btn btn-ghost ${cookedOf[asking.key] === true ? 'is-on' : ''}`} aria-pressed={cookedOf[asking.key] === true} onClick={() => setCookedOf((c) => ({ ...c, [asking.key]: true }))}>
              {tt('cookedYes')}
            </button>
          </div>
          <span className="field-hint">{tt('cookedHint')}</span>
        </fieldset>
      ) : null}
      {error ? (
        <p className="al-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pos-qedit-bar">
        <button type="button" className="btn btn-primary" disabled={!changed || nothingLeft || busy || waitingForAnswer} onClick={() => void save()}>
          {t('editSave')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
          {tt('cancel')}
        </button>
      </div>
    </div>
  );
}
