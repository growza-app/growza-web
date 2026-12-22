import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * QA 2026-12-12 (finding 3) — tapping the words "Use 96 points" did nothing: only the small switch at the left of the
 * row was its label. The whole row is the label now, so the words and the "₹96 off" pill turn the points on as well.
 */
const row = readFileSync(join(__dirname, 'RedeemRow.tsx'), 'utf8');
const css = readFileSync(join(__dirname, '../styles/97-rewards.css'), 'utf8');

describe('the points row is one tap target', () => {
  it('draws the spendable row as a <label> around the switch, the words and the amount', () => {
    expect(row).toMatch(/<label className="pf-redeem is-ready">\s*<span className="switch">\s*<input type="checkbox"/);
    expect(row).toMatch(/<strong className="pf-redeem-off"[^>]*>[\s\S]*?<\/strong>\s*<\/label>/);
  });

  it('never nests one label in another', () => {
    expect(row).not.toMatch(/<label className="switch">/);
  });

  it('keeps the locked row a plain box: nothing to switch on there', () => {
    expect(row).toMatch(/<div className="pf-redeem is-locked">/);
  });

  it('shows a pointer over the row, and not when the switch is off-limits', () => {
    expect(css).toMatch(/\.pf-redeem\.is-ready \{[^}]*cursor: pointer;/);
    expect(css).toMatch(/\.pf-redeem\.is-ready:has\(input:disabled\) \{\s*cursor: default;/);
  });
});
