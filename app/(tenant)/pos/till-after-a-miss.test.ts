import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applySeed, nextSeedN, seedAfterScans, type SearchSeed } from '../appointments/new/scan-seed';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('blind QA of the retail till, 25 Dec 2026', () => {
  it('a missed scan puts its code in the search box without the cursor', () => {
    const grid = src('appointments/new/DeskServiceGrid.tsx');
    const effect = grid.slice(grid.indexOf('const next = applySeed('), grid.indexOf('}, [searchSeed]);'));
    // With the box focused the next scan was typed onto the bad code and never reached the bill.
    expect(effect).not.toMatch(/\.focus\(|\.select\(/);
  });

  it('the till has a sound switch beside Printer on every counter bar', () => {
    const pos = src('pos/PosClient.tsx');
    expect(pos.match(/<PrinterButton printer=\{printer\} \/>\s*<SoundButton \/>/g)).toHaveLength(3);
    expect(src('appointments/new/PayFlow.tsx')).toContain('window.addEventListener(SOUND_EVENT, follow)');
  });

  it('the wide Printer sheet sits in the middle of the screen, not 100% below the till', () => {
    const css = src('styles/99-thermal-print.css');
    expect(css).toMatch(/\.acct-menu\.tp-sheet \{\s*position: fixed;\s*top: 50%;/);
  });

  it('a margin over 95% is refused in words, and sets no price', () => {
    const sheet = src('products/ProductSheet.tsx');
    expect(sheet).toContain('const MAX_MARGIN = 95;');
    expect(sheet).toContain("t('marginTooHigh', { max: MAX_MARGIN })");
    expect(sheet).toContain('m <= MAX_MARGIN && costRupees !== null');
  });

  it('a new paper clears the last "Saved …" note', () => {
    expect(src('stock/labels/LabelsClient.tsx')).toContain('useEffect(() => setNotice(null), [preset]);');
  });
});

describe('setSoundOn', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps the choice and tells every open screen', async () => {
    const store = new Map<string, string>();
    const heard: unknown[] = [];
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
      dispatchEvent: (e: CustomEvent) => heard.push([e.type, e.detail]),
    });
    vi.stubGlobal('CustomEvent', class<T> { type: string; detail: T; constructor(type: string, init: { detail: T }) { this.type = type; this.detail = init.detail; } });
    const { setSoundOn, soundIsOn, SOUND_EVENT } = await import('../lib/pay-feedback');
    setSoundOn(false);
    expect(soundIsOn()).toBe(false);
    setSoundOn(true);
    expect(soundIsOn()).toBe(true);
    expect(heard).toEqual([[SOUND_EVENT, false], [SOUND_EVENT, true]]);
  });
});

describe('what a scan does to the search box (scan-seed)', () => {
  it('a miss seeds its code; a good scan then empties the box; each seed once', () => {
    let box = '';
    let applied = 0;
    const take = (seed: SearchSeed | null) => {
      const r = applySeed(seed, applied, box);
      applied = r.applied;
      if (r.term !== null) box = r.term;
    };
    let seed = seedAfterScans(null, '9999999999994', false, nextSeedN());
    take(seed);
    expect(box).toBe('9999999999994');
    seed = seedAfterScans(seed, null, true, nextSeedN());
    take(seed);
    expect(box).toBe('');
    // The grid drawn again (a tablet turned): the same seed changes nothing.
    box = 'typed later';
    take(seed);
    expect(box).toBe('typed later');
  });

  it('the next bill: its first miss still seeds the box (the till is mounted afresh, the numbers never repeat)', () => {
    let applied = 0;
    const billA = seedAfterScans(null, '111', false, nextSeedN());
    applied = applySeed(billA, applied, '').applied;
    const billB = seedAfterScans(null, '222', false, nextSeedN()); // a fresh till starts from null
    expect(applySeed(billB, applied, '111').term).toBe('222');
  });

  it('a good scan leaves alone a search the cashier typed since the miss', () => {
    const miss = seedAfterScans(null, '8901', false, nextSeedN());
    const good = seedAfterScans(miss, null, true, nextSeedN());
    expect(applySeed(good, miss!.n, 'shampoo').term).toBeNull();
    expect(applySeed(good, miss!.n, '8901').term).toBe('');
  });

  it('a queue of [bad, good] in one call keeps the missed code in the box to edit', () => {
    expect(seedAfterScans(null, '9999', true, nextSeedN())?.text).toBe('9999');
  });

  it('good scans with nothing seeded change nothing', () => {
    expect(seedAfterScans(null, null, true, nextSeedN())).toBeNull();
  });
});
