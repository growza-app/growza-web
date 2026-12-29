'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createPortal } from 'react-dom';
import { useLabel } from './LabelsProvider';
import { useNewVisitCopy } from '../lib/use-copy';
import { usePhoneProblem } from '../lib/use-phone-problem';
import { displayPhone, fromStoredPhone, toStoredPhone } from '../lib/phone';
import {
  formatStructuredWhatsappText,
  parseReceiptCard,
  renderReceiptCardBlob,
  rowsToText,
  whatsappHref,
  withoutBalance,
  type ReceiptRow,
} from '../lib/receipt-text';
import { waDigits } from './BookingSheet';
import { PhoneField } from './PhoneField';
import type { ReactNode } from 'react';
import { IconPrint, IconShare, IconWhatsApp } from './icons';
import { useBusinessLogo } from '../lib/business-logo';

/** One row of the bill as WhatsApp will draw it: the same segments the text is written from. */
function Row({ row }: { row: ReceiptRow }) {
  if (row.length === 0) return <div className="wi-receipt-gap" />;
  return (
    <div>
      {row.map((seg, i) =>
        seg.bold ? (
          <strong key={i}>{seg.t}</strong>
        ) : seg.italic ? (
          <em key={i}>{seg.t}</em>
        ) : (
          <span key={i}>{seg.t}</span>
        ),
      )}
    </div>
  );
}

/**
 * The bill, after Mark done, and the ways to hand it to the client (owner, 2026-10-07 — the design's "Mobile · 2").
 *
 * Send on WhatsApp opens a `wa.me` link with the bill typed out, in the salon's own WhatsApp, and the desk presses
 * send: no WhatsApp API, nothing sent by Growza. The number starts as the client's own; Change sends this one bill
 * somewhere else (a parent's phone) without touching the client's record. Share hands the same text to any app on a
 * phone; Print prints the bill alone, which is also how it becomes a PDF (the print dialog's Save as PDF).
 */
/** How long Send waits for a typed number to be saved before WhatsApp opens anyway (QA 2026-12-12). */
export const SAVE_WAIT_MS = 3000;

export function ReceiptShare({
  bill,
  phone,
  kind = 'bill',
  onNumberGiven,
  onSentElsewhere,
  numberHidden = false,
  compactPreview = false,
  afterSend,
  notice,
  till = false,
}: {
  /**
   * Owner, 2026-11-16 — the paid screen of a till that prints (shop, restaurant): the number and Send on one row, no
   * hint under them, and no "Print" here — the screen's print row above prints the bill on the roll.
   */
  till?: boolean;
  bill: ReceiptRow[];
  phone: string | null;
  /**
   * Which message this is (owner, 2026-10-07). The same screen hands over a bill after a payment and a
   * confirmation after a booking; only the words around it change, because everything else — the number, the
   * `wa.me` link, Share, Print — is the same act.
   */
  kind?: 'bill' | 'confirm';
  /**
   * A number typed here, for a visit that had nobody on it (owner, 2026-10-10).
   *
   * Called with the stored number when Send is pressed, so the screen above can keep the person as a client. Only
   * ever passed when `phone` is null: a Change on a client's own bill sends THIS bill somewhere else — a parent's
   * phone — and must not touch their record, which is the rule this component already held.
   */
  onNumberGiven?: (storedPhone: string) => void | Promise<ReceiptRow[] | null>;
  /**
   * Owner, 2026-12-12 (loophole L3) — the bill went to a number that is not the client's own (Change). Told so the
   * sale can record it; the bill that goes there already leaves out the client's points balance.
   */
  onSentElsewhere?: (storedPhone: string) => void;
  /**
   * Review, 2026-12-29 — the bill has a customer whose number this login is not sent. A number typed here may be anybody's,
   * so the bill goes to it as it goes to somebody else's (`elsewhere`): without the balance, and recorded.
   */
  numberHidden?: boolean;
  /**
   * Cap the bill's height and let it scroll (owner, 2026-10-10).
   *
   * Full height everywhere it has always been full height. The three-tap done screen caps it: 284px of paper
   * pushed Next customer — the button pressed after every single sale — off the bottom of the screen. Capped,
   * the bill is still THERE, still read without a tap, and the rest of the screen fits above the fold.
   */
  compactPreview?: boolean;
  /**
   * Something that belongs with the receipt but is not the receipt — drawn directly under Send on WhatsApp and above
   * Print/Share (Jira GRW-582: the customer's tax invoice). A slot rather than a second component of its own, so the
   * desk's one column of "things you hand the customer" stays one column, in one order, above the fold.
   */
  afterSend?: ReactNode;
  /**
   * Design review 2026-12-13 — what happened to a number typed here ("Number saved … Undo", or why it was not), drawn
   * right under Send, beside the field it is about. It was drawn under Print, a screen away from the number.
   */
  notice?: ReactNode;
}) {
  const text = useMemo(() => (kind === 'bill' ? formatStructuredWhatsappText(bill) : rowsToText(bill)), [bill, kind]);
  const card = useMemo(() => (kind === 'bill' ? parseReceiptCard(bill) : null), [bill, kind]);
  const hasGraphicCard = Boolean(card && (card.items.length > 0 || card.totalAmount));
  // Jira GRW-728 — the business's logo on the bill image, in place of its first letter.
  const logo = useBusinessLogo(hasGraphicCard);
  const nv = useNewVisitCopy();
  const tv = useTranslations('newVisit');
  const tcm = useTranslations('common');
  // The vertical's own word for the person paying: Guest to a restaurant, Customer to a shop, Client to a salon.
  const clientNoun = useLabel('customer', 'Client');
  const words =
    kind === 'bill'
      ? { preview: nv.billPreview, send: nv.sendOnWhatsapp, hint: nv.sendHint, share: nv.shareBill }
      : { preview: nv.confirmPreview, send: nv.sendConfirm, hint: nv.confirmHint, share: nv.shareConfirm };
  /*
   * Only a bill prints (owner, 2026-10-07).
   *
   * Print is on the receipt because a salon is sometimes asked for one on paper, and because the print dialog's
   * "Save as PDF" is how that receipt becomes a file. A booking confirmation is neither: nobody hands a client a
   * printed sheet saying they are seventh in the queue, and the message is going to their phone anyway.
   */
  const canPrint = kind === 'bill' && !till;
  const checkPhone = usePhoneProblem();
  const [editing, setEditing] = useState(!phone);
  const [typed, setTyped] = useState(fromStoredPhone(phone));
  const [touched, setTouched] = useState(false);
  /*
   * Share is a phone's: a touch screen whose browser can hand text to another app. Desktop Safari and Edge have
   * `navigator.share` too, and there it opens an OS panel beside the Send on WhatsApp right above it. Asked after
   * mount, so the server's HTML matches; `mounted` also gates the print copy's portal (a portal is a child position
   * the server never wrote — see BottomNav's scrim).
   */
  const [mounted, setMounted] = useState(false);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setMounted(true);
    setCanShare(typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches);
  }, []);
  const backToTheirs = () => {
    setTyped(fromStoredPhone(phone));
    setTouched(false);
    setEditing(false);
  };

  const shareReceipt = async () => {
    if (hasGraphicCard && card) {
      try {
        const blob = await renderReceiptCardBlob(card, logo, nv.rcRewardSub);
        if (blob) {
          const file = new File([blob], 'receipt.png', { type: 'image/png' });
          if (!navigator.canShare || navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], text });
            return;
          }
        }
      } catch {
        /* fallback to text share */
      }
    }
    await navigator.share({ text }).catch(() => undefined);
  };

  /*
   * Owner, 2026-12-12 (loophole L5) — the save answered after WhatsApp had already opened (a weak signal), so the
   * message that went has no points in it. The points ARE saved; this says so and asks for one more Send.
   */
  const [lateSave, setLateSave] = useState(false);
  const sendWhenSaved = async (saving: Promise<ReceiptRow[] | null>, tab: Window | null, to: string) => {
    const safe = saving.catch(() => null);
    const late = Symbol('late');
    const first = await Promise.race([safe, new Promise<typeof late>((r) => setTimeout(() => r(late), SAVE_WAIT_MS))]);
    const rows = first === late ? null : first;
    if (first === late) void safe.then((r) => r && setLateSave(true));
    const href = whatsappHref(to, rows ? formatStructuredWhatsappText(rows) : text);
    if (tab) {
      tab.opener = null;
      tab.location.href = href;
    } else {
      window.location.href = href;
    }
  };

  const problem = checkPhone(typed, { required: true });
  const digits = problem ? '' : waDigits(toStoredPhone(typed));
  /*
   * Owner, 2026-12-12 (loophole L3) — Change sends the bill to somebody else's number. What this visit earned stays on
   * it; what the client HAS (their balance, when it runs out) is theirs and does not go to whoever was typed in.
   */
  const elsewhere = Boolean(digits && (phone ? digits !== waDigits(phone) : numberHidden));
  const sentText = useMemo(
    () => (elsewhere && kind === 'bill' ? formatStructuredWhatsappText(withoutBalance(bill)) : text),
    [elsewhere, kind, bill, text],
  );
  const shownProblem = touched ? problem : null;
  /*
   * Design review 2026-12-13 — once the number typed here is saved as the client's own (the screen above passes it
   * back as `phone`), the box closes to "Sending to +91 98450 33002 · Change". Left open, it showed the bare digits
   * and, under them, a "Use +91 98450 33002 again" button for the very number already in the box.
   */
  useEffect(() => {
    if (editing && phone && digits && waDigits(phone) === digits) setEditing(false);
    // Only when the client's own number changes: a Change typed afterwards must stay open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);
  /*
   * Design review 2026-12-13 — the short bill no longer scrolls inside the scrolling page (two scrolls, one inside the
   * other, the inner one catching the thumb). It is cut off with a fade, and one button shows the whole of it.
   */
  const shortBill = compactPreview && !till;
  const paperRef = useRef<HTMLDivElement>(null);
  const [wholeBill, setWholeBill] = useState(false);
  const [billCut, setBillCut] = useState(false);
  useLayoutEffect(() => {
    const el = paperRef.current;
    if (!shortBill || !el) return;
    const measure = () => setBillCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [shortBill, wholeBill, bill]);

  /*
   * The number and Send. Bare on a salon's screen, exactly as they always were (the done screen's desk grid places
   * the receipt's own children); in one row on a till that prints (owner, 2026-11-16).
   */
  const sendBlock = (
    <>
      {editing ? (
        <>
          <PhoneField
            id="wi-receipt-phone"
            label={nv.clientWhatsapp(clientNoun)}
            optionalLabel={tcm('optional')}
            // Owner, 2026-11-23 — sending the bill is a choice, not a step: the field says "optional", never a red star.
            value={typed}
            onChange={(v) => {
              setTyped(v);
              setTouched(true);
            }}
            error={shownProblem}
          />
          {/* Change pressed by mistake, or a digit lost: back to the client's own number in one tap. */}
          {phone ? (
            <button type="button" className="btn btn-ghost wi-receipt-change wi-receipt-back" onClick={backToTheirs}>
              {nv.useClientNumber(displayPhone(phone))}
            </button>
          ) : null}
        </>
      ) : (
        <div className="wi-receipt-to">
          <span className="wi-receipt-to-label">{nv.sendingTo}</span>
          <span className="wi-receipt-to-number">{displayPhone(phone)}</span>
          <button type="button" className="btn btn-ghost wi-receipt-change" onClick={() => setEditing(true)}>
            {nv.changeNumber}
          </button>
        </div>
      )}

      {digits ? (
        <a
          className="btn wi-receipt-send"
          href={whatsappHref(digits, sentText)}
          target="_blank"
          rel="noopener noreferrer"
          /*
           * Pressing Send is when a typed number becomes real: the client asked for their bill on it.
           *
           * QA 2026-12-12 — and naming them can earn them this bill's points, which the message has to carry. So where
           * the caller answers with the rebuilt bill, Send waits for it, but never long: the tab is opened now (inside
           * the tap, so no browser calls it a pop-up) and pointed at WhatsApp when the save answers or after
           * SAVE_WAIT_MS, whichever is first. A slow or failed save sends the bill as it was, as before.
           */
          onClick={(e) => {
            setLateSave(false);
            if (elsewhere) onSentElsewhere?.(toStoredPhone(typed)!);
            if (!onNumberGiven || phone) return;
            const saving: unknown = onNumberGiven(toStoredPhone(typed)!);
            if (!(saving instanceof Promise)) return;
            e.preventDefault();
            void sendWhenSaved(saving as Promise<ReceiptRow[] | null>, window.open('', '_blank'), digits);
          }}
        >
          <IconWhatsApp />
          {till ? tv('sendShort') : words.send}
        </a>
      ) : (
        /*
         * No usable number yet. A salon's screen keeps Send disabled until there is one. On a till (owner, 2026-11-23: the
         * send "is getting hidden … the person who is not aware of it may not be able to use it") it is never greyed out:
         * a tap puts the cursor in the number and says what is missing.
         */
        <button
          type="button"
          className="btn wi-receipt-send"
          disabled={!till}
          aria-describedby="wi-receipt-phone"
          onClick={() => {
            setTouched(true);
            document.querySelector<HTMLInputElement>('#wi-receipt-phone')?.focus();
          }}
        >
          <IconWhatsApp />
          {till ? tv('sendShort') : words.send}
        </button>
      )}
      {lateSave ? (
        <p className="pf-kept wi-receipt-late" role="status">
          {tv('pointsSavedSendAgain')}
        </p>
      ) : null}
    </>
  );

  return (
    <section className="wi-receipt-share" aria-label={words.preview}>
      {/*
        Owner, 2026-11-23 — on a till, sending the bill comes first, right under Print: under the whole receipt it was
        below the screen's edge, behind Back to pickup, as soon as the phone's text was set larger or the bill was long.
      */}
      {till ? (
        <>
          <h2 className="wi-section-label wi-send-label">{tv('sendBillHeading')}</h2>
          <div className="wi-receipt-sendrow">{sendBlock}</div>
          {notice}
        </>
      ) : null}
      <h2 className="wi-section-label">{words.preview}</h2>
      {/* Owner, 2026-11-23 — on a till the whole bill shows (its total and how it was paid were hidden in a 190px box); the page scrolls instead. */}
      <div
        ref={paperRef}
        id="wi-receipt-paper"
        className={`wi-receipt-paper${shortBill && !wholeBill ? ' wi-receipt-paper-short' : ''}${shortBill && !wholeBill && billCut ? ' is-cut' : ''}${hasGraphicCard ? ' is-graphic-card' : ''}`}
      >
        {hasGraphicCard && card ? (
          <div className="wi-rc-card">
            <div className="wi-rc-header">
              <div className="wi-rc-brand">
                <span className={`wi-rc-logo${logo ? ' has-image' : ''}`} aria-hidden="true">
                  {logo ? <img src={logo} alt="" /> : (card.businessName.trim()[0] ?? 'G').toUpperCase()}
                </span>
                <div className="wi-rc-brand-text">
                  <strong className="wi-rc-biz">{card.businessName}</strong>
                  <span className="wi-rc-sub">
                    {[card.branchName, card.title].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </div>
              {card.tokenLabel ? (
                <div className="wi-rc-token-box">
                  <span className="wi-rc-token-lbl">{nv.rcTokenLabel}</span>
                  <strong className="wi-rc-token-num">{card.tokenLabel}</strong>
                </div>
              ) : null}
            </div>

            <div className="wi-rc-meta">
              <span>{[card.when ?? card.title, card.billLabel].filter(Boolean).join(' · ')}</span>
              <span className="wi-rc-chan-pill">{card.stylist ?? nv.rcVerified}</span>
            </div>

            <div className="wi-rc-body">
              <div className="wi-rc-sec-head">
                <span>{card.isOrder ? nv.rcYourOrder(card.totalItemsCount) : card.itemsHeading}</span>
                <span>{nv.rcAmount}</span>
              </div>
              <ul className="wi-rc-items">
                {card.items.map((it, idx) => (
                  <li key={idx} className="wi-rc-item">
                    <div className="wi-rc-item-row">
                      <div className="wi-rc-item-left">
                        {card.isOrder || it.qty > 1 ? <span className="wi-rc-qty">{it.qty}×</span> : null}
                        <span className="wi-rc-name">
                          {it.name}
                          {it.size ? <strong className="wi-rc-size"> {it.size}</strong> : null}
                          {it.each ? <span className="wi-rc-each"> @ {it.each}</span> : null}
                        </span>
                      </div>
                      <span className="wi-rc-amt">{it.amount}</span>
                    </div>
                    {it.details.map((d, di) => (
                      <div key={di} className="wi-rc-item-detail">
                        {d}
                      </div>
                    ))}
                  </li>
                ))}
              </ul>

              <div className="wi-rc-totals">
                {card.adjustments.map((adj, ai) => (
                  <div key={ai} className={`wi-rc-adj${adj.isDiscount ? ' is-discount' : ''}`}>
                    <span>{adj.label}</span>
                    <span>{adj.amount}</span>
                  </div>
                ))}
                {card.savedLine ? (
                  <div className="wi-rc-adj is-discount">
                    <span>★ {card.savedLine}</span>
                  </div>
                ) : null}
                <div className="wi-rc-total-bar">
                  <div className="wi-rc-total-left">
                    <span className="wi-rc-total-lbl">{card.totalLabel}</span>
                    {card.paidBy ? <span className="wi-rc-paid-by">✓ {card.paidBy}</span> : null}
                  </div>
                  <strong className="wi-rc-total-val">{card.totalAmount}</strong>
                </div>
              </div>
            </div>

            {card.rewardsEarned || card.rewardsBalance ? (
              <div className="wi-rc-rewards">
                <div className="wi-rc-rewards-left">
                  <span className="wi-rc-star" aria-hidden="true">★</span>
                  <div>
                    <strong className="wi-rc-rewards-title">{card.rewardsEarned}</strong>
                    <span className="wi-rc-rewards-sub">{nv.rcRewardSub}</span>
                  </div>
                </div>
                {card.rewardsBalance ? (
                  <div className="wi-rc-rewards-bal">
                    <span className="wi-rc-rewards-bal-lbl">{nv.rcRewardBalance}</span>
                    <strong className="wi-rc-rewards-bal-val">{card.rewardsBalance}</strong>
                    {/* The date on the promise — QA 2026-10-27 (L4). Absent where points never die. */}
                    {card.rewardsExpiryLine ? <span className="wi-rc-rewards-bal-exp">{card.rewardsExpiryLine}</span> : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {card.googleReviewUrl ? (
              <div className="wi-rc-rewards">
                <div className="wi-rc-rewards-left">
                  <span className="wi-rc-star" aria-hidden="true">★</span>
                  <div>
                    <strong className="wi-rc-rewards-title">
                      {(card.reviewPrompt ?? nv.receiptReviewPrompt).replace(/:+\s*$/, '')}
                    </strong>
                    <span className="wi-rc-rewards-sub">{card.googleReviewUrl}</span>
                  </div>
                </div>
              </div>
            ) : null}

            {card.returnLine ? (
              <div className="wi-rc-footer wi-rc-return">
                {card.returnLine}
              </div>
            ) : null}
            {card.thanks || card.seeYou ? (
              <div className="wi-rc-footer">
                {[card.thanks, card.seeYou].filter(Boolean).join(' ')}
              </div>
            ) : null}
          </div>
        ) : (
          bill.map((row, i) => <Row key={i} row={row} />)
        )}
      </div>
      {shortBill && (billCut || wholeBill) ? (
        <button type="button" className="wi-receipt-whole" aria-expanded={wholeBill} aria-controls="wi-receipt-paper" onClick={() => setWholeBill((w) => !w)}>
          {wholeBill ? tv('billShowLess') : tv('billShowWhole')}
        </button>
      ) : null}
      {/*
        What Print prints: a copy of the bill as a direct child of <body>, so the print stylesheet can take every
        other child out of the page (`display: none`) rather than hide it — hidden content keeps its height, and a
        long page printed as one bill and several blank sheets.
      */}
      {mounted && canPrint
        ? createPortal(
            <div className="wi-receipt-print" aria-hidden="true">
              {bill.map((row, i) => (
                <Row key={i} row={row} />
              ))}
            </div>,
            document.body,
          )
        : null}

      {till ? null : sendBlock}
      {till ? null : notice}
      {till ? null : <p className="wi-receipt-hint">{words.hint}</p>}
      {afterSend}

      {canShare || canPrint ? (
        <div className="wi-receipt-more">
          {/*
            Owner, 2026-10-28, on this screen: "too many options and graphics card is never shared".
            Both halves were true, and they were the same fault.

            "Copy receipt card" and "Copy text" put something on a CLIPBOARD. Nothing on this screen then tells
            anyone to paste it, and the two of them sat beside a Send that already carries the text and a Share
            that already carries the picture — four buttons for two jobs. Worse, Send ITSELF ran the card's
            clipboard copy on the way out, silently: the card the owner was looking at went to the clipboard,
            `wa.me` opened with text only, and nobody ever pasted the thing. That is the whole of "the graphic
            card is never shared".

            What remains does what it says: Send on WhatsApp (text, to a typed number, which already carries the
            items, the total, the points and the Google review link), Share (the OS sheet, the ONLY route an
            image can take to WhatsApp — a `wa.me` link cannot carry one), and Print.
          */}
          {canShare ? (
            <button
              type="button"
              className="btn btn-ghost wi-act-alt"
              onClick={() => void shareReceipt()}
            >
              <IconShare />
              {words.share}
            </button>
          ) : null}
          {canPrint ? (
            <button type="button" className="btn btn-ghost wi-act-alt" onClick={() => window.print()}>
              <IconPrint />
              {nv.printBill}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
