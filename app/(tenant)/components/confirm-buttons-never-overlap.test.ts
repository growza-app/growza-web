import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * QA, 29 Dec 2026 — the red button's long words lay over Cancel, and a tap on Cancel deleted a category with its products.
 * The browser proof is the release suite's spec 57; this keeps the rule from being lost.
 */
const css = readFileSync(new URL('../styles/14-checkout-sheet.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const dialog = readFileSync(new URL('./ConfirmDialog.tsx', import.meta.url), 'utf8');
const rule = (selector: string) => css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.\s]/g, (c) => (c === '.' ? '\\.' : '\\s+'))}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('a question’s two buttons never lie over each other', () => {
  it('long words wrap inside their own button', () => {
    expect(rule('.confirm-modal.modal .modal-actions .btn')).toMatch(/white-space: normal;/);
    expect(rule('.confirm-modal.modal .modal-actions .btn')).toMatch(/overflow-wrap: anywhere;/);
    // After the one-line rule of the same sheet, so it wins there too.
    expect(css.indexOf('.confirm-modal.modal .modal-actions .btn')).toBeGreaterThan(css.lastIndexOf('white-space: nowrap'));
  });

  it('the way out keeps its width', () => {
    expect(rule('.confirm-modal.modal .modal-actions .btn.btn-ghost')).toMatch(/flex: none;/);
  });

  // QA, 29 Dec 2026 — "Stop selling instead" and "Delete category only" were 32px tall, on the phone and on the desktop.
  it('the other way out is a 44px target at every width, and its words wrap inside it', () => {
    const products = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...products.matchAll(/\.prd-delete-alt-btn \{([^}]*)\}/g)].map((m) => m[1]!);
    expect(rules).toHaveLength(1);
    for (const has of [/min-height: 2\.75rem;/, /max-width: 100%;/, /white-space: normal;/, /overflow-wrap: anywhere;/]) expect(rules[0]).toMatch(has);
  });

  it('every question wears the class the rule is for', () => {
    expect(dialog).toContain('className="modal modal-fit confirm-modal"');
  });
});
