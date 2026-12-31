import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardsInFlight, flyToBill, initialOf, MAX_IN_FLIGHT, TONES, toneFor } from './scan-feedback';

// Retail QA, 25 Dec 2026 — a good scan was silent; now it beeps and flies onto the bill.
const payFlow = readFileSync(join(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
const css = readFileSync(join(__dirname, '../styles/73-pay-flow.css'), 'utf8');

describe('scan feedback — the tones', () => {
  it('a good scan is one short bright beep; a refused one is two low tones, so they cannot be confused by ear', () => {
    expect(TONES.ok).toHaveLength(1);
    expect(TONES.ok[0].hz).toBeGreaterThan(1000);
    expect(TONES.ok[0].len).toBeLessThanOrEqual(0.1);
    // Owner, 2026-12-27 — a scanner's piezo beep (a square near 2.7 kHz), not a soft sine chime.
    expect(TONES.ok[0].type).toBe('square');
    expect(TONES.ok[0].hz).toBeGreaterThanOrEqual(2400);
    expect(TONES.bad).toHaveLength(2);
    for (const t of TONES.bad) expect(t.hz).toBeLessThan(400);
  });

  it('picks the low tone for anything refused, the beep for a line that went on, and silence when a sheet opened', () => {
    expect(toneFor(false, true)).toBe('ok');
    expect(toneFor(true, false)).toBe('bad');
    // A queue of scans where one went on and one could not: the refusal is what needs hearing.
    expect(toneFor(true, true)).toBe('bad');
    // A size or choices sheet opened: nothing is on the bill yet, so nothing sounds.
    expect(toneFor(false, false)).toBeNull();
  });
});

/** A page just big enough for flyToBill: elements that keep their children, and animations the test finishes by hand. */
function fakePage(opts: { reduced?: boolean } = {}) {
  const flights: Array<{ onfinish: (() => void) | null; oncancel: (() => void) | null }> = [];
  const body: { children: unknown[] } & Record<string, unknown> = { children: [] };
  const el = (): Record<string, unknown> => {
    const node: Record<string, unknown> = {
      className: '',
      textContent: '',
      setAttribute: () => undefined,
      append: () => undefined,
      getBoundingClientRect: () => ({ left: 100, top: 300, width: 200, height: 40 }),
      remove: () => {
        body.children = body.children.filter((c) => c !== node);
      },
      animate: () => {
        const a = { onfinish: null, oncancel: null };
        flights.push(a);
        return a;
      },
    };
    return node;
  };
  const target = el();
  body.animate = () => ({});
  body.appendChild = (n: unknown) => body.children.push(n);
  vi.stubGlobal('document', { body, createElement: el, querySelectorAll: () => [target] });
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  vi.stubGlobal('window', { matchMedia: () => ({ matches: opts.reduced === true }) });
  return { body, flights };
}

describe('scan feedback — the card', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows a photo-less product by its first letter, Hindi included', () => {
    expect(initialOf('badminton racket')).toBe('B');
    expect(initialOf('  शतरंज सेट')).toBe('श');
    expect(initialOf('')).toBe('?');
  });

  it('takes the card off the page when it lands, and when its flight is cancelled', () => {
    const { body, flights } = fakePage();
    flyToBill({ name: 'Badminton Racket', imageUrl: null, plus: '+1' }, ['.total']);
    flyToBill({ name: 'Chess Set', imageUrl: null, plus: '+1' }, ['.total']);
    expect(body.children).toHaveLength(2);
    flights[0]!.onfinish!();
    flights[1]!.oncancel!();
    expect(body.children).toHaveLength(0);
    expect(cardsInFlight()).toBe(0);
  });

  it('never keeps more than three cards in the air in a fast run of scans', () => {
    const { body, flights } = fakePage();
    for (let i = 0; i < 6; i++) flyToBill({ name: `Item ${i}`, imageUrl: null, plus: '+1' }, ['.total']);
    expect(body.children).toHaveLength(MAX_IN_FLIGHT);
    for (const f of flights) f.onfinish?.();
    expect(cardsInFlight()).toBe(0);
  });

  it('with reduce-motion on, nothing flies', () => {
    const { body } = fakePage({ reduced: true });
    flyToBill({ name: 'Badminton Racket', imageUrl: null, plus: '+1' }, ['.total']);
    expect(body.children).toHaveLength(0);
  });

  it('never takes a tap, stays inside a 344px screen, and uses the type tokens', () => {
    const block = css.slice(css.indexOf('.scan-fly {'));
    expect(block).toContain('pointer-events: none');
    expect(block).toContain('max-width: min(20rem, calc(100vw - 2rem))');
    expect(block).not.toMatch(/font-size: [\d.]+rem/);
  });
});

describe('scan feedback — on the till', () => {
  it('beeps only with the till sound on, and wakes the sound on the first touch', () => {
    expect(payFlow).toMatch(/const tone = toneFor\(refused, landed !== null\);\s*if \(sound && tone\) scanTone\(tone\);/);
    expect(payFlow).toContain('wakeScanSound()');
  });

  it('flies the product that went on, to whichever total is on screen (desk or phone)', () => {
    expect(payFlow).toContain("['.pf-wide-total .pf-total-figure', '.pf-total .pf-total-figure']");
    expect(payFlow).toMatch(/if \(landed\) \{\s*flyToBill\(/);
    expect(payFlow).toContain("setSearchSeed((prev) => seedAfterScans(prev, problem?.kind === 'miss' && !fromCamera && quickCode === null ? problem.code : null, landed !== null, seedN));");
  });

  it('addProduct says what it did, on every path', () => {
    const fn = payFlow.slice(payFlow.indexOf('const addProduct = ('), payFlow.indexOf('Jira GRW-785 — the messages to show'));
    expect(fn).not.toMatch(/return;/);
    expect(fn).toContain("return 'added'");
    expect(fn).toContain("return 'refused'");
    expect(fn).toContain("return 'asked'");
  });
});
