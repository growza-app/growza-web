import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { focusLater, mayFocusLate, type FocusLaterEnv } from './focus-later';

/**
 * Jira GRW-773 · GRW-774 — spec 11's 344px flake. "Stock came in" focused "How many" one frame after a pick or a refusal; a
 * late frame took the cursor out of the field typed into next, and the price or the GST went into the count.
 */
type Fake = { tagName: string; type?: string; focus: ReturnType<typeof vi.fn>; scrollIntoView: ReturnType<typeof vi.fn> };
const field = (type = 'text'): Fake => ({ tagName: 'INPUT', type, focus: vi.fn(), scrollIntoView: vi.fn() });
const button = (): Fake => ({ tagName: 'BUTTON', focus: vi.fn(), scrollIntoView: vi.fn() });

/** A page whose next frame comes only when `draw()` is called; `active` is whatever the test says has focus. */
function page(start: unknown) {
  let active = start;
  const waiting: Array<() => void> = [];
  const env: FocusLaterEnv = { active: () => active, frame: (run) => void waiting.push(run) };
  return { env, moveTo: (el: unknown) => (active = el), draw: () => waiting.splice(0).forEach((run) => run()) };
}

describe('focusLater — a late focus never takes the cursor from a field typed into meanwhile', () => {
  it('the refused product\'s "How many" gets the focus when nothing moved before the frame', () => {
    const save = button();
    const qty = field();
    const p = page(save);
    focusLater(() => qty as unknown as HTMLElement, p.env);
    p.draw();
    expect(qty.focus).toHaveBeenCalledTimes(1);
    expect(qty.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('the frame comes after the person moved into the GST box: the GST keeps the cursor, and the sheet does not scroll', () => {
    const save = button();
    const qty = field();
    const gst = field();
    const p = page(save);
    focusLater(() => qty as unknown as HTMLElement, p.env);
    p.moveTo(gst);
    p.draw();
    expect(qty.focus).not.toHaveBeenCalled();
    expect(qty.scrollIntoView).not.toHaveBeenCalled();
  });

  it('a picked product: the button that picked it is gone (focus on the page itself), so "How many" still gets it', () => {
    const qty = field();
    const p = page(button());
    focusLater(() => qty as unknown as HTMLElement, p.env);
    p.moveTo({ tagName: 'BODY' });
    p.draw();
    expect(qty.focus).toHaveBeenCalledTimes(1);
  });

  it('picked with Enter in the product search: the search still has the cursor, so "How many" gets it', () => {
    const search = field('search');
    const qty = field();
    const p = page(search);
    focusLater(() => qty as unknown as HTMLElement, p.env);
    p.draw();
    expect(qty.focus).toHaveBeenCalledTimes(1);
  });

  it('the row is gone by the frame (the product was taken off): nothing happens', () => {
    const p = page(button());
    expect(() => {
      focusLater(() => null, p.env);
      p.draw();
    }).not.toThrow();
  });
});

describe('mayFocusLate', () => {
  it('only a move into another typing field holds the focus back', () => {
    const asked = button();
    const target = field();
    expect(mayFocusLate(asked, asked, target)).toBe(true);
    expect(mayFocusLate(asked, target, target)).toBe(true);
    expect(mayFocusLate(asked, null, target)).toBe(true);
    expect(mayFocusLate(asked, button(), target)).toBe(true);
    expect(mayFocusLate(asked, field(), target)).toBe(false);
    expect(mayFocusLate(asked, { tagName: 'SELECT' }, target)).toBe(false);
  });
});

describe('the "Stock came in" sheet focuses through it', () => {
  it('focusGroup asks focusLater, and no frame callback of its own focuses a field', () => {
    const sheet = readFileSync(join(__dirname, '../stock/deliveries/DeliverySheet.tsx'), 'utf8');
    expect(sheet).toMatch(/const focusGroup = \(key: string\) => \{\s*focusLater\(/);
    expect(sheet).not.toMatch(/requestAnimationFrame/);
  });
});
