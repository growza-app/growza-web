'use client';

import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { useDialog } from '../../../shared/a11y/useDialog';
import { useScrimDismiss } from '../../../shared/a11y/scrim-dismiss';
import { IconClose } from '../../components/icons';
import { lineKey, type BillLine } from './BillCard';

/**
 * Blind QA R1 — what a held bill with no customer is called: its first row, and how many OTHER rows it has. Pieces are lines on the bill
 * (two jerseys are two lines of one row), so "Team Jersey ×2" was called "Team Jersey + 1 more".
 */
export function heldFirst(lines: readonly BillLine[]): { name: string; qty: number; more: number } {
  const first = lines[0];
  if (!first) return { name: '', qty: 0, more: 0 };
  const key = lineKey(first);
  return { name: first.name, qty: lines.filter((l) => lineKey(l) === key).length, more: new Set(lines.map(lineKey).filter((k) => k !== key)).size };
}

/** One held bill as the list shows it: who or what it is, what it comes to, when it was held, and a warning when it may be saved. */
export interface HeldRowView {
  id: string;
  who: string;
  total: string;
  heldAt: string;
  warn?: string;
}

/**
 * Blind QA (Q2) — the bills on hold, to pick one: Resume always took the newest, and a till may hold 20. Each row is the customer (or the
 * first item), the total and when it was held; a tap resumes that bill, the cross beside it discards it. Every target is 44px.
 */
export function HeldBillsSheet({ rows, onResume, onDiscard, onClose }: { rows: readonly HeldRowView[]; onResume: (id: string) => void; onDiscard: (id: string) => void; onClose: () => void }) {
  const t = useTranslations('payFlow.desk');
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, { onClose, initialFocus: 'container' });
  const scrimDismiss = useScrimDismiss(onClose);
  return (
    <div className="pf-keypad-scrim" {...scrimDismiss}>
      <div ref={ref} className="pf-keypad pos-held-sheet" role="dialog" aria-modal="true" aria-label={t('heldBills', { count: rows.length })} tabIndex={-1}>
        <div className="pf-keypad-head">
          <span className="pf-keypad-title">{t('heldBills', { count: rows.length })}</span>
          <button type="button" className="pf-keypad-clear" onClick={onClose}>
            {t('heldClose')}
          </button>
        </div>
        <ul className="pos-held-list">
          {rows.map((r) => (
            <li key={r.id} className="pos-held-row">
              <button type="button" className="pos-held-pick" onClick={() => onResume(r.id)}>
                <span className="pos-held-who">{r.who}</span>
                <span className="pos-held-meta">
                  <strong>{r.total}</strong> · {t('heldAt', { time: r.heldAt })}
                </span>
                {r.warn ? <span className="pos-held-warn">{r.warn}</span> : null}
              </button>
              <button type="button" className="pos-held-drop" aria-label={t('discardHeldOf', { who: r.who })} onClick={() => onDiscard(r.id)}>
                <IconClose />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
