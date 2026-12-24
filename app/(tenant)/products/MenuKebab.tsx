'use client';

import { Fragment, useCallback, useState } from 'react';
import { useAnchoredPanel } from '../lib/useAnchoredPanel';
import { IconChevronDown, IconMoreVertical } from '../components/icons';

export interface KebabItem {
  label: string;
  onSelect: () => void;
  /** Last, red, and set apart: the final thing (Delete). */
  danger?: boolean;
}

/**
 * Owner, 2026-11-20 ("quiet table") — the Menu's ⋮: the row's rarer actions, and the toolbar's set-up jobs, as words
 * in a list instead of a row of unlabelled icons. The same panel as Services and Offers (`.dropdown-panel`, placed by
 * `useAnchoredPanel` so the last row's menu is not clipped by the card).
 */
export function MenuKebab({
  label,
  items,
  className,
  text,
}: {
  label: string;
  items: readonly KebabItem[];
  className?: string;
  /** QA 2026-11-30 (D6) — a laptop header's "More ▾": the same menu behind a word instead of the ⋮. */
  text?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const panel = useAnchoredPanel(open, close);
  if (items.length === 0) return null;
  return (
    <div className={`dropdown-anchor mnu-kebab ${className ?? ''}`} ref={open ? panel.anchorRef : undefined} onClick={(e) => e.stopPropagation()}>
      {text ? (
        <button type="button" className="btn btn-ghost mnu-kebab-text" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {text}
          <IconChevronDown />
        </button>
      ) : (
        <button type="button" className="kebab-btn mnu-kebab-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {/* Retail QA, 25 Dec 2026 — drawn, not the text character ⋮ (one icon language). */}
          <IconMoreVertical />
        </button>
      )}
      {open ? (
        <div className="dropdown-panel dropdown-panel-sm dropdown-panel-right" role="menu" ref={panel.panelRef} style={panel.style}>
          {items.map((it, i) => (
            <Fragment key={it.label}>
              {it.danger && i > 0 ? <span className="dropdown-sep" /> : null}
              <button
                type="button"
                role="menuitem"
                className={`dropdown-item dropdown-item-plain ${it.danger ? 'dropdown-item-danger' : ''}`}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.label}
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}
