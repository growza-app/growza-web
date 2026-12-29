import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createTranslator } from 'next-intl';
import { api } from '../../lib/api';
import { intlLocale } from '../../lib/format';
import { shelfDaysLeft } from './days-left';
import { lowLineBelow, lowReason, reasonKey } from './low-reason';
import { asSent, countedTotal, fieldText, heldOnPage, leavePage, listNoun, lostWords, oneAtATime, orderLines, readAfterSaves, refreshTicks, saveInTicks, saveStep, stillTyped, tickRow, whenLeaving, withOwnerNumber } from './order-line';
import { COVER_DAYS, LEAD_DAYS, MAX_ORDER_NUMBER, numberProblem, readDays, readOrderNumber } from './order-number';

/**
 * Jira GRW-633 — what to order before the season, pinned at the source.
 *
 * What was checked in a browser at 344px (editing a number, the unsaved state, the total) is in the PR. These keep the rules that must not
 * drift: every number shows the two it came from, nothing is invented where there is nothing to compare, the owner's number is saved and
 * is never silently reverted, the file is the server's, the owner's screen is not the desk's, and the words are in both languages.
 */
const here = (f: string) => readFileSync(path.resolve(import.meta.dirname, f), 'utf8');
const client = here('./OrderClient.tsx');
const page = here('./page.tsx');
const css = readFileSync(path.resolve(import.meta.dirname, '../../styles/99-stock-report.css'), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages', `${lang}.json`), 'utf8')).products.reorder as Record<string, string>;

describe('the basis is on the row (BR-01), and nothing is invented (BR-03)', () => {
  it('each row says what it sold in the same days last year and what is on the shelf', () => {
    expect(client).toContain("t('basis'");
    expect(client).toContain('r.soldLastYear === null');
  });

  it('where there is nothing to compare the row says so and the field is empty — no number is made up', () => {
    expect(client).toContain("t('noBasis'");
    // Review, 2026-12-29 — what the field shows is order-line.ts's `fieldText` now: nothing where the row has no number.
    expect(fieldText({ order: null })).toBe('');
    expect(fieldText({ order: 37 })).toBe('37');
    expect(client).toContain('value={shown(r)}');
    expect(client).toContain("t('withoutBasis'");
  });

  it('a size that sold out last year is marked, since its sales understate what was wanted', () => {
    expect(client).toContain('r.soldOutLastYear');
    expect(client).toContain("t('soldOut')");
  });

  it('the suggestion is said to be a suggestion, and the one it replaced stays visible', () => {
    // Owner's review 2026-11-13 — the explanation is the header's ⓘ (page.tsx), not a paragraph above the list.
    expect(client).not.toContain("t('model')");
    expect(readFileSync(new URL('./page.tsx', import.meta.url), 'utf8')).toContain("subtitle={t('model')} subtitleAsInfo");
    expect(client).toContain("t('suggestedWas'");
  });
});

describe('the owner’s number is kept, and never silently reverted (BR-02)', () => {
  it('is saved as the field is left, to the server, against the season it was typed for', () => {
    expect(client).toContain('onBlur={(e) => void save(r.id, e.target.value)}');
    expect(client).toContain('api.setReorderOverride({ keyId: id, from: r.from, to: r.to, qty: asked, typed: stampTyped() })');
  });

  it('a number that did not save stays in the field with its reason and a retry', () => {
    expect(client).toContain("status: 'failed'");
    expect(client).toContain("t('saveFailed')");
    expect(client).toContain('onClick={() => void save(r.id, edit.text)}');
  });

  it('a number that is not whole is refused on the row and is not sent', () => {
    expect(client).toContain("status: 'invalid'");
    // Blind QA, 2026-12-29 — the words are Opening count's now ("Type a whole number, like 2 or 3"), and the rule is `saveStep`.
    expect(client).toContain("t('wholeOnly')");
    expect(saveStep({ suggested: 25, override: null, order: 25 }, '2.5')).toEqual({ kind: 'refused', why: 'notWhole' });
  });

  it('typing the suggestion again, or emptying the field, keeps nothing of the owner’s — the suggestion shows', () => {
    // Blind QA, 2026-12-29 — the rule moved to order-line.ts's `saveStep`; these are the cases the pinned line stood for.
    expect(saveStep({ suggested: 25, override: 10, order: 10 }, '25')).toEqual({ kind: 'save', qty: null });
    expect(saveStep({ suggested: 25, override: 10, order: 10 }, '')).toEqual({ kind: 'save', qty: null });
    expect(saveStep({ suggested: 25, override: null, order: 25 }, '25')).toEqual({ kind: 'same' });
    expect(saveStep({ suggested: 25, override: null, order: 25 }, '')).toEqual({ kind: 'same' });
    // The number already shown is left as it is: an owner's 10 whose suggestion has since moved to 10 is not cleared.
    expect(saveStep({ suggested: 10, override: 10, order: 10 }, '10')).toEqual({ kind: 'same' });
    expect(saveStep({ suggested: 25, override: null, order: 25 }, '12')).toEqual({ kind: 'save', qty: 12 });
  });

  it('leaving a field as it was clears nothing, one save per row is in flight at a time, and a slow save never writes over newer typing', () => {
    expect(client).toContain('if (inFlight.current.has(id))');
    expect(client).toContain('queued.current.set(id, text)');
    expect(client).toContain('clearEdit(id, text)');
    // What goes on the order is worked out from the row as it is when the answer lands, never from the render that started the save.
    expect(client).toContain('delta = (order ?? 0) - (x.order ?? 0);');
  });

  it('the export waits for what is still being saved, and says so when a number could not be', () => {
    expect(client).toContain('await Promise.allSettled([...saves.current]);');
    expect(client).toContain("t('fixBeforeExport')");
  });
});

describe('the file is the server’s, and the lead time is the owner’s', () => {
  it('the export is the server’s own file, made with the same filters', () => {
    expect(client).toContain('api.reorderCsv({ location: branch || undefined, categoryId: liveCategory || undefined })');
    expect(client).toContain('if (exportBusy.current) return;');
  });

  it('lead time and days to cover are set per category, and put back to the usual days with one tap', () => {
    expect(client).toContain('api.setReorderRule({ categoryId: rule.categoryId, leadDays, coverDays })');
    expect(client).toContain('void run(null, null)');
  });

  it('follows the header’s branch picker, and starts the page over in the same render when the branch changes', () => {
    expect(client).toContain('useBranch()');
    expect(client).toContain('const livePage = stale ? 1 : page;');
  });
});

describe('who sees it, and how it is laid out', () => {
  it('the front desk is sent back to Stock, as the API refuses it', () => {
    expect(page).toContain("role === undefined || role === 'owner' || role === 'manager'");
    expect(page).toContain("redirect('/stock')");
  });

  it('the number field is 44px and 16px (iOS does not zoom it), and the bar with the total and Export stays in reach', () => {
    expect(css).toMatch(/\.ro-input\s*\{[^}]*min-height: 2\.75rem[^}]*font-size: 16px/);
    expect(css).toMatch(/\.ro-bar\s*\{[^}]*position: sticky[^}]*bottom: 0/);
  });
});

describe('the words, in both languages', () => {
  it('every word the screen uses exists in English and Hindi', () => {
    const used = new Set([...client.matchAll(/\bt\('([A-Za-z]+)'/g)].map((m) => m[1]!));
    for (const lang of ['en', 'hi'] as const) {
      const have = messages(lang);
      for (const key of used) expect(have[key], `${lang}.${key}`).toBeTruthy();
    }
    expect(Object.keys(messages('hi')).sort()).toEqual(Object.keys(messages('en')).sort());
  });
});

describe('owner, 2026-12-27 — each row says why to order: how long the shelf lasts', () => {
  const row = (stock: number, soldRecent: number | undefined, basis?: 'last_year' | 'recent' | 'none') => ({ stock, soldRecent, basis: basis ?? 'recent' });
  const words = (lang: 'en' | 'hi') => createTranslator({ locale: lang, messages: { r: messages(lang) }, namespace: 'r' });

  it('days left = on the shelf ÷ (sold in 30 days ÷ 30), rounded down', () => {
    expect(shelfDaysLeft(row(50, 43))).toBe(34);
    expect(shelfDaysLeft(row(3, 30))).toBe(3);
    expect(shelfDaysLeft(row(1, 2))).toBe(15);
    expect(shelfDaysLeft(row(1, 60))).toBe(0);
  });

  it('nothing on the shelf is out of stock; no pace has no line', () => {
    expect(shelfDaysLeft(row(0, 12))).toBe('out');
    expect(shelfDaysLeft(row(-2, 12))).toBe('out');
    expect(shelfDaysLeft(row(8, 0))).toBeNull();
    expect(shelfDaysLeft(row(8, undefined))).toBeNull();
  });

  it('code review #1 — only a row whose number came from the last 30 days: a last-year row shows last year’s count', () => {
    // A seasonal size: 1 sold lately, 20 on the shelf — "about 600 days" beside an Order suggestion from last year.
    expect(shelfDaysLeft(row(20, 1, 'last_year'))).toBeNull();
    expect(shelfDaysLeft(row(50, 43, 'last_year'))).toBeNull();
    // Re-review — "Out of stock" never depended on the 30 days' count: a last-year row with an empty shelf still says it.
    expect(shelfDaysLeft(row(0, 12, 'last_year'))).toBe('out');
    expect(shelfDaysLeft(row(0, 0, 'last_year'))).toBe('out');
    expect(shelfDaysLeft(row(-1, 0, 'last_year'))).toBe('out');
    expect(shelfDaysLeft(row(0, 0, 'none'))).toBeNull();
  });

  it('code review #2 — past a year there is no line; a year exactly still says so', () => {
    expect(shelfDaysLeft(row(366, 30))).toBeNull();
    expect(shelfDaysLeft(row(365, 30))).toBe(365);
    expect(shelfDaysLeft(row(500, 1))).toBeNull();
  });

  it('code review #3 — an older API (no basis): the row says "None left", and no "Out of stock" under it', () => {
    expect(shelfDaysLeft({ stock: 0, soldRecent: undefined, basis: undefined })).toBeNull();
    expect(shelfDaysLeft({ stock: 10, soldRecent: undefined, basis: undefined })).toBeNull();
  });

  it('the words, in English and Hindi', () => {
    const en = words('en');
    const hi = words('hi');
    expect(en('runsOut', { days: 34 })).toBe('Runs out in about 34 days');
    expect(en('runsOut', { days: 3 })).toBe('Runs out in about 3 days');
    expect(en('runsOut', { days: 1 })).toBe('Runs out in about 1 day');
    expect(en('runsOut', { days: 0 })).toBe('Runs out in less than a day');
    expect(en('outOfStock')).toBe('Out of stock');
    expect(hi('runsOut', { days: 34 })).toBe('लगभग 34 दिन में ख़त्म');
    expect(hi('runsOut', { days: 1 })).toBe('लगभग 1 दिन में ख़त्म');
    expect(hi('runsOut', { days: 0 })).toMatch(/[ऀ-ॿ]/);
    expect(hi('outOfStock')).toBe('स्टॉक ख़त्म');
  });

  it('the line sits under the numbers it came from, and does not change which rows are listed', () => {
    expect(client).toContain('const why = runsOut(r);');
    expect(client).toMatch(/<p className="srp-hint">\{reason\(r\)\}<\/p>\s*(\{\/\*[^]*?\*\/\}\s*)?\{why \?/);
    expect(client).toContain("{data.rows.map((r) => {");
    expect(css).toMatch(/\.ro-runs\s*\{[^}]*font-size: var\(--fs-3\)/);
  });
});

describe('owner, 2026-12-29 — a product at its "Warn me at" count is on To buy, and the row says why', () => {
  type R = Parameters<typeof reasonKey>[0];
  const row = (over: Partial<R>): R => ({ stock: 2, soldLastYear: null, basis: 'none', lowAt: null, ...over });
  const words = (lang: 'en' | 'hi') => createTranslator({ locale: lang, messages: { r: messages(lang) }, namespace: 'r' });

  it('2 left, warned at 2, no sales to go on: the row’s one line is the low sentence, with its two numbers', () => {
    const r = row({ stock: 2, lowAt: 2 });
    expect(reasonKey(r)).toBe('lowReason');
    expect(lowReason(r)).toEqual({ stock: 2, at: 2 });
    // Not said a second time under itself.
    expect(lowLineBelow(r)).toBeNull();
    expect(reasonKey(row({ stock: 1, lowAt: 4 }))).toBe('lowReason');
  });

  it('a row with a number from its sales keeps its own line, and says it is low on a line under it', () => {
    const recent = row({ stock: 2, lowAt: 5, basis: 'recent' });
    expect(reasonKey(recent)).toBe('recentBasis');
    expect(lowLineBelow(recent)).toEqual({ stock: 2, at: 5 });
    const lastYear = row({ stock: 11, lowAt: 20, basis: 'last_year', soldLastYear: 48 });
    expect(reasonKey(lastYear)).toBe('basis');
    expect(lowLineBelow(lastYear)).toEqual({ stock: 11, at: 20 });
    // Not low: nothing is added to a row that was on the list before.
    expect(lowLineBelow(row({ stock: 2, lowAt: null, basis: 'recent' }))).toBeNull();
    expect(lowLineBelow(row({ stock: 30, lowAt: null, basis: 'last_year', soldLastYear: 48 }))).toBeNull();
  });

  it('none left is "None left" / "Out of stock", never "Low: 0 left"; a warning that is off says nothing', () => {
    expect(reasonKey(row({ stock: 0, lowAt: 2 }))).toBe('noBasis');
    expect(lowReason(row({ stock: 0, lowAt: 2 }))).toBeNull();
    expect(lowLineBelow(row({ stock: 0, lowAt: 2, basis: 'last_year', soldLastYear: 0 }))).toBeNull();
    expect(lowReason(row({ stock: 2, lowAt: 0 }))).toBeNull();
    expect(lowReason(row({ stock: 2, lowAt: null }))).toBeNull();
    // An older API sends no lowAt at all.
    expect(lowReason({ stock: 2 })).toBeNull();
    expect(reasonKey({ stock: 0, soldLastYear: null })).toBe('noBasis');
    // Black-box QA — a row that is there only because a number was typed says so; one that is also on order, or low, has its own reason.
    expect(reasonKey(row({ stock: 3, lowAt: null, override: 4 }))).toBe('typedReason');
    expect(reasonKey(row({ stock: 3, lowAt: null, override: 0 }))).toBe('typedReason');
    expect(reasonKey(row({ stock: 3, lowAt: null, override: 4, onOrder: 5 }))).toBe('noBasisLeft');
    expect(reasonKey(row({ stock: 1, lowAt: 2, override: 4 }))).toBe('lowReason');
    expect(messages('en').typedReason).toBe('You typed a number · {stock} on the shelf');
  });

  it('some left, nothing sold, not low (the owner typed a number, or some are on order): what is on the shelf, not "None left"', () => {
    expect(reasonKey(row({ stock: 9, lowAt: null }))).toBe('noBasisLeft');
    expect(words('en')('noBasisLeft', { stock: '9' })).toBe('9 on the shelf · nothing sold in the last 30 days');
    expect(words('hi')('noBasisLeft', { stock: '9' })).toMatch(/9.*[ऀ-ॿ]/);
  });

  it('the words, in English and Hindi', () => {
    expect(words('en')('lowReason', { stock: 2, at: '2' })).toBe('Low: 2 left, you asked to be warned at 2');
    expect(words('hi')('lowReason', { stock: 2, at: '2' })).toBe('कम है: 2 बचे हैं, आपने 2 पर चेतावनी माँगी थी');
    expect(words('hi')('lowReason', { stock: 1, at: '3' })).toBe('कम है: 1 बचा है, आपने 3 पर चेतावनी माँगी थी');
  });

  it('the screen says it: the low sentence is the reason, or the line under it, in the amber the Stock list uses for Low', () => {
    expect(client).toContain("if (key === 'lowReason') return lowWords(lowReason(r)!);");
    expect(client).toContain('const low = lowLineBelow(r);');
    expect(client).toContain('{low ? <p className="srp-warn">{lowWords(low)}</p> : null}');
    expect(css).toMatch(/\.srp-warn\s*\{[^}]*overflow-wrap: anywhere/);
  });

  it('the empty list no longer asks for "last year’s sales, or counted stock": it says nothing is at its count and nothing is selling short', () => {
    for (const lang of ['en', 'hi'] as const) {
      const m = messages(lang);
      expect(m.nothingHint).not.toMatch(/last year|पिछले साल/);
      expect(m.nothingHint).toMatch(lang === 'en' ? /Warn me at/ : /चेतावनी दें/);
      // The ⓘ beside the title says low products are listed, and that a row with no number is the owner's to type.
      expect(m.model).toMatch(lang === 'en' ? /Warn me at/ : /चेतावनी दें/);
    }
    expect(messages('en').nothing).toBe('Nothing to buy right now');
    // Shown only when the API listed nothing at all — low rows are rows.
    expect(client).toContain('data.totals.sizes === 0 ? (');
  });
});

describe('review, 2026-12-29 — Make orders sends the number the Order field shows', () => {
  /*
   * The screen keeps three things: the rows of the page in view, a copy of each ticked row, and what is typed and has not reached
   * the row yet. This is that screen without React — each step below is the call OrderClient.tsx makes at that moment (pinned at
   * the end), so a sequence here is the same sequence there.
   */
  type R = { id: string; name: string; suggested: number | null; override: number | null; order: number | null };
  const aRow = (id: string, suggested: number | null, override: number | null = null): R => ({ id, name: id, suggested, override, order: override ?? suggested });
  function screen(rows: R[]) {
    const s = { page: rows, ticked: {} as Record<string, R>, typed: {} as Record<string, { text: string; status: string }> };
    const onPage = (id: string) => s.page.find((r) => r.id === id);
    return {
      s,
      tick: (id: string, on = true) => void (s.ticked = tickRow(s.ticked, onPage(id)!, on)),
      type: (id: string, text: string) => void (s.typed = { ...s.typed, [id]: { text, status: 'typing' } }),
      /** The field is left and the save is on its way: nothing has changed but the state of what is typed. */
      saving: (id: string) => void (s.typed = { ...s.typed, [id]: { ...s.typed[id]!, status: 'saving' } }),
      /** The save landed: the row on the page and the ticked copy carry the number, and what was typed is dropped. */
      saved: (id: string, qty: number | null) => {
        s.page = s.page.map((r) => (r.id === id ? withOwnerNumber(r, qty) : r));
        s.ticked = saveInTicks(s.ticked, id, qty);
        const { [id]: _gone, ...rest } = s.typed;
        s.typed = rest;
      },
      /** The save failed: the number stays in the field, with its reason. */
      failed: (id: string) => void (s.typed = { ...s.typed, [id]: { ...s.typed[id]!, status: 'failed' } }),
      /** Another page, or a category filter: these rows are in view now. */
      read: (page: R[]) => {
        s.page = page;
        s.ticked = refreshTicks(s.ticked, page);
        // The rule: what is typed for a row that is not on the page read is dropped (and said).
        s.typed = leavePage(s.typed, new Set(page.map((r) => r.id)), new Set()).kept;
      },
      field: (id: string) => fieldText(onPage(id)!, s.typed[id]),
      make: () => orderLines(s.ticked, s.page, s.typed).map((l) => [l.row.id, l.qty] as const),
    };
  }

  it('type, then tick: the saved number', () => {
    const sc = screen([aRow('jersey', null)]);
    sc.type('jersey', '12');
    sc.saving('jersey');
    sc.saved('jersey', 12);
    sc.tick('jersey');
    expect(sc.field('jersey')).toBe('12');
    expect(sc.make()).toEqual([['jersey', 12]]);
  });

  it('tick, then type (the review’s steps): a low row with an empty field, ticked, given 12, saved — the order is 12, not "order at least 1"', () => {
    const sc = screen([aRow('jersey', null)]);
    sc.tick('jersey');
    expect(sc.make()).toEqual([['jersey', null]]);
    sc.type('jersey', '12');
    sc.saving('jersey');
    sc.saved('jersey', 12);
    expect(sc.field('jersey')).toBe('12');
    expect(sc.make()).toEqual([['jersey', 12]]);
    // The copy kept at the tick carries it too.
    expect(sc.s.ticked.jersey).toMatchObject({ override: 12, order: 12 });
  });

  it('tick, then type over a suggestion of 25: the order is the 10 that was typed, never the 25', () => {
    const sc = screen([aRow('studs', 25)]);
    sc.tick('studs');
    expect(sc.make()).toEqual([['studs', 25]]);
    sc.type('studs', '10');
    // Still being typed (the field has not been left): the field shows 10.
    expect(sc.make()).toEqual([['studs', 10]]);
    sc.saving('studs');
    sc.saved('studs', 10);
    expect(sc.make()).toEqual([['studs', 10]]);
    // The owner empties the field: their number is cleared and the suggestion shows — and is what is ordered.
    sc.type('studs', '');
    expect(sc.make()).toEqual([['studs', null]]);
    sc.saved('studs', null);
    expect(sc.field('studs')).toBe('25');
    expect(sc.make()).toEqual([['studs', 25]]);
  });

  it('a save still on its way: the number in the field, before the answer and after it', () => {
    const sc = screen([aRow('studs', 25)]);
    sc.tick('studs');
    sc.type('studs', '10');
    sc.saving('studs');
    expect(sc.make()).toEqual([['studs', 10]]);
    sc.saved('studs', 10);
    expect(sc.make()).toEqual([['studs', 10]]);
  });

  it('a save that failed: the number is still in the field, and it is what is ordered', () => {
    const sc = screen([aRow('studs', 25), aRow('jersey', null)]);
    sc.tick('studs');
    sc.tick('jersey');
    sc.type('studs', '10');
    sc.saving('studs');
    sc.failed('studs');
    sc.type('jersey', '4');
    sc.failed('jersey');
    expect(sc.field('studs')).toBe('10');
    expect(sc.make()).toEqual([['studs', 10], ['jersey', 4]]);
  });

  it('a ticked row on another page, or left out by a filter: its saved number', () => {
    const sc = screen([aRow('studs', 25), aRow('jersey', null)]);
    sc.tick('studs');
    sc.tick('jersey');
    sc.type('studs', '10');
    sc.saved('studs', 10);
    sc.type('jersey', '12');
    sc.saved('jersey', 12);
    sc.read([aRow('ball', 6)]);
    sc.tick('ball');
    expect(sc.make()).toEqual([['studs', 10], ['jersey', 12], ['ball', 6]]);
    // A save that failed before the page was left: on its page the field shows the 15 and it is what is ordered; once the row
    // is off the screen the 15 is dropped (and said), and the tick carries the saved 12 — what the field shows again.
    sc.read([aRow('studs', 25, 10), aRow('jersey', null, 12)]);
    sc.type('jersey', '15');
    sc.failed('jersey');
    expect(sc.make()).toEqual([['studs', 10], ['jersey', 15], ['ball', 6]]);
    sc.read([aRow('ball', 6)]);
    expect(sc.make()).toEqual([['studs', 10], ['jersey', 12], ['ball', 6]]);
    sc.read([aRow('studs', 25, 10), aRow('jersey', null, 12)]);
    expect(sc.field('jersey')).toBe('12');
  });

  it('coming back to a page reads its rows again: a ticked row carries what the server now says', () => {
    const sc = screen([aRow('studs', 25)]);
    sc.tick('studs');
    sc.read([aRow('ball', 6)]);
    // Stock came in meanwhile: the suggestion is 5 now.
    sc.read([aRow('studs', 5)]);
    expect(sc.field('studs')).toBe('5');
    expect(sc.make()).toEqual([['studs', 5]]);
    sc.tick('studs', false);
    expect(sc.make()).toEqual([]);
  });

  it('there is never an order line of 0: an empty field, a 0 and a number that is not whole give no quantity', () => {
    const sc = screen([aRow('jersey', null), aRow('cover', 0), aRow('bat', 3)]);
    sc.tick('jersey');
    sc.tick('cover');
    sc.tick('bat');
    expect(sc.make()).toEqual([['jersey', null], ['cover', null], ['bat', 3]]);
    sc.type('bat', '0');
    expect(sc.make().at(-1)).toEqual(['bat', null]);
    sc.type('bat', '12345678');
    expect(sc.make().at(-1)).toEqual(['bat', null]);
    sc.type('bat', '1');
    expect(sc.make().at(-1)).toEqual(['bat', 1]);
    const en = createTranslator({ locale: 'en', messages: { r: messages('en') }, namespace: 'r' });
    expect(en('needQty', { name: 'Nivia team jersey XL' })).toBe('Nivia team jersey XL: order at least 1');
  });

  it('re-review (A) — a low row with no suggestion: type 6, then clear it — the field is empty at once, and nothing is ordered', () => {
    // The API sends `suggested: null` for such a row whether or not a number is typed, so there is no 0 to fall back to.
    const sc = screen([aRow('cover', null)]);
    sc.tick('cover');
    sc.type('cover', '6');
    sc.saved('cover', 6);
    expect(sc.s.page[0]).toMatchObject({ suggested: null, override: 6, order: 6 });
    expect(sc.make()).toEqual([['cover', 6]]);
    sc.type('cover', '');
    sc.saved('cover', null);
    expect(sc.field('cover')).toBe('');
    expect(sc.make()).toEqual([['cover', null]]);
    // "Suggested 0" is drawn only where there IS a suggestion that differs from the owner's number.
    expect(client).toContain('r.override !== null && r.suggested !== null && r.override !== r.suggested');
  });

  it('a save changes nothing it should not: the suggestion stays, an unticked row is not ticked, an untouched page is the same object', () => {
    expect(withOwnerNumber(aRow('a', 25), 10)).toEqual({ id: 'a', name: 'a', suggested: 25, override: 10, order: 10 });
    expect(withOwnerNumber(aRow('a', 25, 10), null)).toMatchObject({ suggested: 25, override: null, order: 25 });
    expect(withOwnerNumber(aRow('a', null, 3), null)).toMatchObject({ override: null, order: null });
    expect(withOwnerNumber(aRow('a', 25), 0)).toMatchObject({ override: 0, order: 0 });
    const ticks = { a: aRow('a', 25) };
    expect(saveInTicks(ticks, 'b', 4)).toBe(ticks);
    expect(refreshTicks(ticks, [aRow('b', 1)])).toBe(ticks);
    expect(fieldText(aRow('a', null))).toBe('');
    expect(fieldText(aRow('a', 25), { text: '' })).toBe('');
  });

  it('the screen makes exactly these calls', () => {
    // The field, the tick, a page read and a save.
    expect(client).toContain('const shown = (r: ReorderRow): string => fieldText(r, edits[r.id]);');
    expect(client).toContain('setTicked((cur) => tickRow(cur, r, on));');
    expect(client).toContain('setTicked((cur) => refreshTicks(cur, res.rows));');
    expect(client).toContain('return withOwnerNumber(x, qty);');
    expect(client).toContain('setTicked((cur) => saveInTicks(cur, id, qty));');
    // Make orders: after the saves in flight, from what the last render left — never from the copy this render closed over.
    expect(client).toMatch(/await Promise\.allSettled\(\[\.\.\.saves\.current\]\);\s*(\/\/[^\n]*\n\s*)*if \(branchRef\.current !== at\) return;\s*const now = orderLines\(tickedRef\.current, dataRef\.current\?\.rows \?\? \[\], editsRef\.current\);/);
    expect(client).toContain('tickedRef.current = ticked;');
    expect(client).not.toContain('Object.values(ticked)');
    expect(client).toContain("if (qty === null) return setMakeError(t('needQty', { name: nameOf(r) }));");
  });
});

describe('blind QA, 2026-12-29 — a typed number never turns into another number', () => {
  type R = { id: string; name: string; sizeLabel: string | null; suggested: number | null; override: number | null; order: number | null };
  const aRow = (id: string, suggested: number | null, override: number | null = null, sizeLabel: string | null = null): R => ({ id, name: id, sizeLabel, suggested, override, order: override ?? suggested });
  const all = (lang: 'en' | 'hi') => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages', `${lang}.json`), 'utf8')).products as { ledger: Record<string, string> };
  const words = (lang: 'en' | 'hi') => createTranslator({ locale: lang, messages: { r: messages(lang) }, namespace: 'r' });

  describe('1 — "2.5" was saved as 25, and "-1" as 1', () => {
    it('what is typed is read as it is: a whole number, nothing, or refused — never a different number', () => {
      for (const text of ['2.5', '-1', '1,20', '1,2000', ',200', '1 200', '2.', '.5', '1e3', '+5', 'abc', '12a', '२.५', '2,5']) {
        expect(readOrderNumber(text), text).toEqual({ kind: 'refused', why: 'notWhole' });
        expect(numberProblem(text), text).toBe('notWhole');
      }
      expect(readOrderNumber('6')).toEqual({ kind: 'number', n: 6 });
      expect(readOrderNumber('0')).toEqual({ kind: 'number', n: 0 });
      expect(readOrderNumber('007')).toEqual({ kind: 'number', n: 7 });
      // Black-box QA — a number written with its commas, every three digits or as in India, is that number.
      for (const [text, n] of [['1,000', 1000], ['12,345', 12_345], ['10,00,000', 1_000_000], ['1,00,000', 100_000], ['100,000', 100_000], ['१,०००', 1000]] as const) expect(readOrderNumber(text), text).toEqual({ kind: 'number', n });
      expect(readOrderNumber('1,00,00,000')).toEqual({ kind: 'refused', why: 'tooLarge' });
      // The spaces round a number do not count; only spaces is an empty field.
      expect(readOrderNumber('  6 ')).toEqual({ kind: 'number', n: 6 });
      expect(readOrderNumber('')).toEqual({ kind: 'empty' });
      expect(readOrderNumber('   ')).toEqual({ kind: 'empty' });
      // Hindi digits, as Opening count reads them.
      expect(readOrderNumber('१२')).toEqual({ kind: 'number', n: 12 });
      expect(readOrderNumber('१2')).toEqual({ kind: 'number', n: 12 });
      for (const text of ['6', '0', '', '   ', ' 6 ', '१२']) expect(numberProblem(text), text).toBeNull();
    });

    it('leaving the field with a refused text saves NOTHING — not 25 for "2.5", not 1 for "-1"', () => {
      const low = aRow('jersey', null);
      const suggested = aRow('gloves', 16);
      for (const text of ['2.5', '-1', '1,20', '1 200', 'abc']) {
        expect(saveStep(low, text), text).toEqual({ kind: 'refused', why: 'notWhole' });
        expect(saveStep(suggested, text), text).toEqual({ kind: 'refused', why: 'notWhole' });
      }
      // What is still kept, as before: a whole number, 0, an emptied field (the owner's number is cleared), Hindi digits.
      expect(saveStep(low, '6')).toEqual({ kind: 'save', qty: 6 });
      expect(saveStep(low, ' 6 ')).toEqual({ kind: 'save', qty: 6 });
      expect(saveStep(low, '0')).toEqual({ kind: 'save', qty: 0 });
      expect(saveStep(low, '१२')).toEqual({ kind: 'save', qty: 12 });
      expect(saveStep(aRow('jersey', null, 6), '')).toEqual({ kind: 'save', qty: null });
      expect(saveStep(aRow('jersey', null, 6), '   ')).toEqual({ kind: 'save', qty: null });
      expect(saveStep(low, '')).toEqual({ kind: 'same' });
    });

    it('Make orders does not go on with a refused field on the page in view: no quantity, and why', () => {
      const rows = [aRow('jersey', null), aRow('gloves', 16), aRow('ball', null, 6)];
      const ticked = { jersey: rows[0]!, gloves: rows[1]!, ball: rows[2]! };
      const lines = orderLines(ticked, rows, { jersey: { text: '2.5' }, gloves: { text: '-1' }, ball: { text: '1,20' } });
      expect(lines.map((l) => [l.row.id, l.qty, l.problem])).toEqual([
        ['jersey', null, 'notWhole'],
        ['gloves', null, 'notWhole'],
        ['ball', null, 'notWhole'],
      ]);
      // Review, 2026-12-29 — a row that is not on the page has no field: nothing typed is kept for it, and its saved number goes.
      expect(orderLines(ticked, rows.slice(0, 2), { ball: { text: '1,200' } }).map((l) => [l.row.id, l.qty, l.problem])).toEqual([
        ['jersey', null, null],
        ['gloves', 16, null],
        ['ball', 6, null],
      ]);
      // Not refused, and no quantity: an empty field and a 0 still "order nothing" ("order at least 1"), with no other reason.
      expect(orderLines({ jersey: rows[0]! }, rows, {}).map((l) => [l.qty, l.problem])).toEqual([[null, null]]);
      expect(orderLines({ jersey: rows[0]! }, rows, { jersey: { text: '   ' } }).map((l) => [l.qty, l.problem])).toEqual([[null, null]]);
      expect(orderLines({ jersey: rows[0]! }, rows, { jersey: { text: '0' } }).map((l) => [l.qty, l.problem])).toEqual([[null, null]]);
      // A number whose save failed is still the number the field shows — spaces and Hindi digits read as the save reads them.
      expect(orderLines({ jersey: rows[0]! }, rows, { jersey: { text: ' 6 ' } }).map((l) => [l.qty, l.problem])).toEqual([[6, null]]);
      expect(orderLines({ jersey: rows[0]! }, rows, { jersey: { text: '१२' } }).map((l) => [l.qty, l.problem])).toEqual([[12, null]]);
    });

    it('the field keeps what was typed, says why beside it in Opening count’s words and look, and Make orders names the product', () => {
      // Nothing is dropped from what is typed, in the Order field or in the days fields.
      expect(client).toContain("onChange={(e) => setEdits((cur) => ({ ...cur, [r.id]: { name: nameOf(r), branch: branchOf(r), text: e.target.value, status: 'typing' } }))}");
      expect(client).not.toContain('.replace(/[^\\d]/g');
      // The reason is drawn from the text itself, so it shows as soon as the text is refused and goes when it is put right.
      expect(client).toContain('const problem = edit ? numberProblem(edit.text) : null;');
      expect(client).toMatch(/className=\{`input ro-input\$\{problem \? ' field-invalid' : ''\}`\}/);
      expect(client).toMatch(/<p id=\{`ro-bad-\$\{r\.id\}`\} className="field-error" role="alert">\s*\{numberWords\(problem\)\}/);
      // A refused field is never sent: the save stops before the request.
      expect(client).toMatch(/const step = saveStep\(r, text, !\(edited && unknownRows\.has\(id\)\)\);\s*if \(step\.kind === 'refused'\) \{\s*if \(!onScreen\.current\) return;\s*if \(onPage\.current\.has\(id\)\) mark\(id, \{ \.\.\.typed, status: 'invalid' \}\);\s*else tell\(one\);\s*return;\s*\}/);
      expect(client.indexOf("if (step.kind === 'refused')")).toBeLessThan(client.indexOf('await sendNumber('));
      expect(client).toContain("if (problem) return setMakeError(t('rowWhy', { name: nameOf(r), why: numberWords(problem) }));");
      // The file is not made with a refused field either.
      expect(client).toMatch(/if \(heldOnPage\(editsRef\.current, dataRef\.current\?\.rows \?\? \[\]\)\) \{\s*setExportError\(t\('fixBeforeExport'\)\);\s*return;/);
      for (const lang of ['en', 'hi'] as const) expect(messages(lang).wholeOnly, lang).toBe(all(lang).ledger.wholeOnly);
      expect(words('en')('wholeOnly')).toBe('Type a whole number, like 2 or 3');
      expect(words('hi')('wholeOnly')).toBe('पूरी संख्या लिखें, जैसे 2 या 3');
      expect(words('en')('rowWhy', { name: 'Nivia Team Jersey', why: words('en')('wholeOnly') })).toBe('Nivia Team Jersey: Type a whole number, like 2 or 3');
    });
  });

  describe('2 — "99999999" said "Type a whole number.", stayed in the total, and Make orders said "order at least 1"', () => {
    it('a whole number past the limit is refused for what it is, and the words say the limit', () => {
      expect(MAX_ORDER_NUMBER).toBe(1_000_000);
      expect(readOrderNumber('1000000')).toEqual({ kind: 'number', n: 1_000_000 });
      for (const text of ['1000001', '99999999', '९९९९९९९९', '9'.repeat(400)]) {
        expect(readOrderNumber(text), text).toEqual({ kind: 'refused', why: 'tooLarge' });
        expect(saveStep(aRow('jersey', 25), text), text).toEqual({ kind: 'refused', why: 'tooLarge' });
      }
      // Blind QA (2), 2026-12-29 — the limit is written the Indian way in English too: the screen's own `count`, as every number on it.
      const said = (lang: 'en' | 'hi') => words(lang)('tooLarge', { max: new Intl.NumberFormat(intlLocale(lang)).format(MAX_ORDER_NUMBER) });
      expect(said('en')).toBe('Type a number up to 10,00,000');
      expect(said('hi')).toBe('10,00,000 तक की संख्या लिखें');
      expect(client).toContain('const count = (n: number) => new Intl.NumberFormat(intlLocale(locale)).format(n);');
      expect(client).toContain("why === 'notWhole' ? t('wholeOnly') : t('tooLarge', { max: count(MAX_ORDER_NUMBER) })");
      // No sentence of the screen formats a number itself: next-intl's "en" would write 1,000,000.
      for (const lang of ['en', 'hi'] as const) for (const [key, text] of Object.entries(messages(lang))) expect(text, `${lang}.${key}`).not.toMatch(/, number\}/);
    });

    it('Make orders says that reason for that product, not "order at least 1"', () => {
      const row = aRow('jersey', 25);
      expect(orderLines({ jersey: row }, [row], { jersey: { text: '99999999' } }).map((l) => [l.qty, l.problem])).toEqual([[null, 'tooLarge']]);
      // The refused reason is asked before "order at least 1".
      expect(client.indexOf("if (problem) return setMakeError(t('rowWhy'")).toBeGreaterThan(0);
      expect(client.indexOf("if (problem) return setMakeError(t('rowWhy'")).toBeLessThan(client.indexOf("if (qty === null) return setMakeError(t('needQty'"));
    });

    it('the total leaves a refused field out: it counts for nothing until it is put right', () => {
      const rows = [aRow('jersey', 25), aRow('gloves', 16, 5), aRow('ball', null)];
      // 25 + 5 on this page, 40 more on other pages.
      expect(countedTotal(70, rows, {})).toBe(70);
      expect(countedTotal(70, rows, { jersey: { text: '99999999' } })).toBe(45);
      expect(countedTotal(70, rows, { jersey: { text: '2.5' }, gloves: { text: '-1' } })).toBe(40);
      // A row with no number took nothing from the total; a number being typed, saved or retried still counts as the row has it.
      expect(countedTotal(70, rows, { ball: { text: '2.5' } })).toBe(70);
      expect(countedTotal(70, rows, { jersey: { text: '30' }, gloves: { text: '' } })).toBe(70);
      // A refused field of a row that is not on the page in view is not in this page's rows: the total is left as it is.
      expect(countedTotal(70, rows, { elsewhere: { text: '2.5' } })).toBe(70);
      expect(countedTotal(10, rows, { jersey: { text: '2.5' } })).toBe(0);
      expect(client).toContain('units: count(countedTotal(data.totals.toOrder, data.rows, edits))');
    });
  });

  describe('3 — a shop with no sizes read "3 sizes have run out" and "0 to order across 5 sizes"', () => {
    it('the rows are called what they are: sizes only when every row is a size, products when none is, items for both', () => {
      expect(listNoun({ sizes: 5, sized: 0 }, [])).toBe('products');
      expect(listNoun({ sizes: 5, sized: 5 }, [])).toBe('sizes');
      expect(listNoun({ sizes: 5, sized: 1 }, [])).toBe('items');
      // An older API sends no `sized`: the page in view tells only when it holds the whole list.
      expect(listNoun({ sizes: 2 }, [aRow('a', 1), aRow('b', 1)])).toBe('products');
      expect(listNoun({ sizes: 2 }, [aRow('a', 1, null, 'XL'), aRow('b', 1, null, 'L')])).toBe('sizes');
      expect(listNoun({ sizes: 2 }, [aRow('a', 1, null, 'XL'), aRow('b', 1)])).toBe('items');
      expect(listNoun({ sizes: 45 }, [aRow('a', 1), aRow('b', 1)])).toBe('items');
    });

    it('the total, the warning and the page count say products or items there, in English and Hindi', () => {
      const [en, hi] = [words('en'), words('hi')];
      expect(en('totalProducts', { units: '0', sizes: 5 })).toBe('0 to order across 5 products');
      expect(en('totalProducts', { units: '6', sizes: 1 })).toBe('6 to order across 1 product');
      expect(en('totalItems', { units: '6', sizes: 5 })).toBe('6 to order across 5 items');
      expect(en('totalItems', { units: '6', sizes: 1 })).toBe('6 to order across 1 item');
      expect(en('total', { units: '6', sizes: 5 })).toBe('6 to order across 5 sizes');
      expect(en('withoutBasisProducts', { count: 3 })).toBe('3 products have run out and have not sold lately.');
      expect(en('withoutBasisProducts', { count: 1 })).toBe('1 product has run out and has not sold lately.');
      expect(en('withoutBasisItems', { count: 3 })).toBe('3 items have run out and have not sold lately.');
      expect(en('withoutBasis', { count: 3 })).toBe('3 sizes have run out and have not sold lately.');
      expect([en('nounSizes'), en('nounProducts'), en('nounItems')]).toEqual(['sizes', 'products', 'items']);
      expect(hi('totalProducts', { units: '0', sizes: 5 })).toBe('5 सामान में 0 मँगाने हैं');
      expect(hi('totalItems', { units: '6', sizes: 5 })).toBe('5 चीज़ों में 6 मँगाने हैं');
      expect(hi('totalItems', { units: '6', sizes: 1 })).toBe('1 चीज़ में 6 मँगाने हैं');
      expect(hi('withoutBasisProducts', { count: 3 })).toBe('3 सामान खत्म हैं और हाल में नहीं बिके।');
      expect(hi('withoutBasisItems', { count: 3 })).toBe('3 चीज़ें खत्म हैं और हाल में नहीं बिकीं।');
      expect([hi('nounSizes'), hi('nounProducts'), hi('nounItems')]).toEqual(['साइज़', 'सामान', 'चीज़ें']);
      for (const say of [en, hi]) {
        for (const n of [1, 5]) {
          for (const key of ['totalProducts', 'totalItems']) expect(say(key, { units: '6', sizes: n }), key).not.toMatch(/size|साइज़/i);
          for (const key of ['withoutBasisProducts', 'withoutBasisItems']) expect(say(key, { count: n }), key).not.toMatch(/size|साइज़/i);
        }
      }
    });

    it('the screen picks the words from the list, in the three places that named sizes', () => {
      expect(client).toContain("const noun = data ? listNoun(data.totals, data.rows) : 'items';");
      expect(client).toContain("noun === 'sizes' ? t('withoutBasis', { count: n }) : noun === 'products' ? t('withoutBasisProducts', { count: n }) : t('withoutBasisItems', { count: n })");
      expect(client).toContain("noun === 'sizes' ? t('total', said) : noun === 'products' ? t('totalProducts', said) : t('totalItems', said)");
      expect(client).toContain("noun === 'sizes' ? t('nounSizes') : noun === 'products' ? t('nounProducts') : t('nounItems')");
    });
  });

  describe('a double tap on Make orders', () => {
    it('the second tap does nothing while the first is still going; a later tap works again', async () => {
      const busy = { current: false };
      let runs = 0;
      let finish = () => {};
      const work = () => new Promise<void>((done) => ((runs += 1), (finish = done)));
      const first = oneAtATime(busy, work);
      const second = oneAtATime(busy, work);
      await second;
      expect(runs).toBe(1);
      finish();
      await first;
      await oneAtATime(busy, async () => void (runs += 1));
      expect(runs).toBe(2);
      // A run that throws does not lock the button.
      await expect(oneAtATime(busy, () => Promise.reject(new Error('x')))).rejects.toThrow('x');
      expect(busy.current).toBe(false);
      expect(client).toContain('const make = (picks: Record<string, string> = {}) => oneAtATime(makeBusy, () => makeNow(picks));');
    });
  });
});

describe('review, 2026-12-29 — what is typed lives only while its row is on screen', () => {
  type R = { id: string; name: string; suggested: number | null; override: number | null; order: number | null };
  const aRow = (id: string, order: number | null): R => ({ id, name: id, suggested: order, override: null, order });
  const lineSrc = here('./order-line.ts');
  const words = (lang: 'en' | 'hi') => createTranslator({ locale: lang, messages: { r: messages(lang) }, namespace: 'r' });
  /** The jersey holds 25 and the gloves 5 on page 1; the bat holds 40 on page 2. The server's total is 70. */
  const [jersey, gloves, bat] = [aRow('jersey', 25), aRow('gloves', 5), aRow('bat', 40)];
  const page1 = [jersey, gloves];
  const page2 = [bat];
  const ids = (rows: R[]) => new Set(rows.map((r) => r.id));
  const refused = { name: 'Nivia Team Jersey', text: '99999999', status: 'invalid' };
  const none = new Set<string>();

  describe('the rule', () => {
    it('a page is read: what is typed for a row that is not on it is dropped, and named with what was typed', () => {
      const typed = { jersey: refused, gloves: { name: 'SG Gloves', text: '6', status: 'failed' } };
      // The same page again (the days were saved, a reload): both rows are still on screen, nothing changes.
      const same = leavePage(typed, ids(page1), none);
      expect(same.kept).toBe(typed);
      expect(same.lost).toEqual([]);
      // Page 2, another category, another branch: neither row is on screen.
      expect(leavePage(typed, ids(page2), none)).toMatchObject({ kept: {}, lost: [{ name: 'Nivia Team Jersey', text: '99999999' }, { name: 'SG Gloves', text: '6' }] });
      expect(leavePage(typed, none, none).lost).toHaveLength(2);
      // A reload in which one row has left the list (its stock came in): that one only.
      expect(leavePage(typed, ids([gloves]), none)).toEqual({ kept: { gloves: typed.gloves }, lost: [{ name: 'Nivia Team Jersey', text: '99999999' }] });
      // Text still in a field nobody left (never saved): it is not lost in silence either.
      expect(leavePage({ jersey: { name: 'Nivia Team Jersey', text: '12', status: 'typing' } }, ids(page2), none).lost).toEqual([{ name: 'Nivia Team Jersey', text: '12' }]);
    });

    it('a valid number is not dropped: it is saved first, and the page is read after — again if a save was still going', async () => {
      const log: string[] = [];
      const saves = new Set<Promise<unknown>>();
      const landed = { current: 0 };
      const save = (name: string) => {
        const work: Promise<void> = Promise.resolve().then(() => {
          log.push(`saved ${name}`);
          landed.current += 1;
          saves.delete(work);
        });
        saves.add(work);
      };
      save('12');
      expect(await readAfterSaves(saves, landed, async () => (log.push('read'), 'page 2'))).toBe('page 2');
      expect(log).toEqual(['saved 12', 'read']);
      // A field is left while the page is being read: that read may not hold the number, so the page is read once more.
      log.length = 0;
      let reads = 0;
      await readAfterSaves(saves, landed, async () => {
        log.push('read');
        if ((reads += 1) === 1) save('7');
        return reads;
      });
      expect(log).toEqual(['read', 'saved 7', 'read']);
      // Never more than three reads, whatever goes on being typed.
      reads = 0;
      await readAfterSaves(saves, landed, async () => (save('x'), (reads += 1)));
      expect(reads).toBe(3);
      // A save that fails holds nothing up.
      const failing = Promise.reject(new Error('offline'));
      failing.catch(() => undefined);
      expect(await readAfterSaves(new Set([failing]), { current: 0 }, async () => 'read')).toBe('read');
      // Review (4), 2026-12-29 — a save that hangs: the page is read all the same, once the wait is over, and not again for it.
      reads = 0;
      const started = Date.now();
      expect(await readAfterSaves(new Set([new Promise(() => {})]), { current: 0 }, async () => (reads += 1), 3, 60)).toBe(1);
      expect(Date.now() - started).toBeLessThan(2000);
      // Review (5) — but one that lands WHILE the page is read, after the wait is over: that page does not hold it. Read once more.
      const count = { current: 0 };
      expect(await readAfterSaves(new Set([new Promise(() => {})]), count, async () => ((reads += 1) === 2 && (count.current += 1), reads), 3, 20)).toBe(3);
      // The screen reads every page this way, and drops what left the screen when the page lands.
      expect(client).toMatch(/const res = await readAfterSaves\(saves\.current, orderSaves\.landed, \(\) => api\.reorder\(/);
      expect(client).toContain('dropOffScreen(new Set(res.rows.map((r) => r.id)));');
      expect(client).toMatch(/const dropOffScreen = \(ids: ReadonlySet<string>\) => \{\s*onPage\.current = ids;\s*const left = leavePage\(editsRef\.current, ids, inFlight\.current\);\s*if \(left\.lost\.length === 0\) return;[^\n]*\n[^\n]*forgetUnsaved\(business, id\);\s*setEdits\(\(cur\) => leavePage\(cur, ids, inFlight\.current\)\.kept\);\s*setLost\(\(cur\) => \[\.\.\.cur, \.\.\.left\.lost\]\);\s*(\/\/[^\n]*\n\s*)*setExportError\(null\);\s*setMakeError\(null\);\s*\};/);
    });

    it('a branch change is the same rule with no row on screen, and clears the messages about the branch that was left', () => {
      const effect = client.slice(client.indexOf('if (scope === branch) return;'), client.indexOf('}, [scope, branch]);'));
      expect(effect).toContain('dropOffScreen(new Set());');
      expect(effect).toContain('setExportError(null);');
      expect(effect).toContain('setMakeError(null);');
      expect(effect).not.toContain('setLost');
      expect(effect).not.toContain('setEdits');
    });

    it('one message says it: the product and what was typed, and how many more — with OK', () => {
      const [en, hi] = [words('en'), words('hi')];
      // Review (2) — only what is true everywhere: the row may have no saved number, or may have left the list.
      expect(en('lostSave', { name: 'Nivia Team Jersey', typed: '2.5' })).toBe('Nivia Team Jersey: 2.5 may not be saved.');
      expect(en('lostClear', { name: 'Nivia Team Jersey' })).toBe('Nivia Team Jersey: your number may not be removed.');
      // A shop with more than one branch: the same product can be at two of them.
      expect(en('lostSaveAt', { name: 'Nivia Team Jersey', branch: 'Sector 17', typed: '12' })).toBe('Nivia Team Jersey at Sector 17: 12 may not be saved.');
      expect(en('lostClearAt', { name: 'Nivia Team Jersey', branch: 'Sector 17' })).toBe('Nivia Team Jersey at Sector 17: your number may not be removed.');
      expect(hi('lostSaveAt', { name: 'Nivia Team Jersey', branch: 'Sector 17', typed: '12' })).toBe('Sector 17 में Nivia Team Jersey: 12 शायद सहेजा नहीं गया।');
      expect(hi('lostClearAt', { name: 'Nivia Team Jersey', branch: 'Sector 17' })).toBe('Sector 17 में Nivia Team Jersey: आपकी संख्या शायद हटाई नहीं गई।');
      for (const lang of ['en', 'hi'] as const) for (const key of ['lostSave', 'lostClear', 'lostSaveAt', 'lostClearAt', 'lostMany', 'lostItem', 'lostItemAt', 'lostItemClear', 'lostItemClearAt', 'lostMore']) expect(messages(lang)[key], `${lang}.${key}`).not.toMatch(/field|खाने/);
      expect(hi('lostSave', { name: 'Nivia Team Jersey', typed: '2.5' })).toBe('Nivia Team Jersey: 2.5 शायद सहेजा नहीं गया।');
      expect(hi('lostClear', { name: 'Nivia Team Jersey' })).toBe('Nivia Team Jersey: आपकी संख्या शायद हटाई नहीं गई।');
      expect([en('lostOk'), hi('lostOk')]).toEqual(['OK', 'ठीक है']);
      expect(client).toContain("const branchOf = (r: ReorderRow) => (branches.length > 1 ? r.branchName : undefined);");
      // The branch goes with what was typed, to the message.
      expect(leavePage({ jersey: { name: 'Nivia Team Jersey', branch: 'Sector 17', text: '12', status: 'failed' } }, new Set(), new Set()).lost).toEqual([{ name: 'Nivia Team Jersey', branch: 'Sector 17', text: '12' }]);
      expect(client).toMatch(/const lostNote = lost\.length > 0 \? \(\s*<p className="srp-error" role="alert">\s*\{lostWords\(lost, t\)\}/);
      expect(client).toContain('onClick={() => setLost([])}');
      // Where the Export message is; and under the list's place when the branch in view has no list (no bar).
      expect(client).toMatch(/<div className="srp-bar ro-bar">\s*\{lostNote\}\s*\{exportError \?/);
      expect(client).toContain('{listDrawn ? null : lostNote}');
    });

    it('blind QA (2) — numbers dropped together are each named with what was typed: up to three products, then how many more', () => {
      const [en, hi] = [words('en'), words('hi')];
      const bottle = { name: 'Gym Bottle', text: '2.5' };
      const mat = { name: 'Yoga Mat', text: ' -1 ' };
      const bat = { name: 'SS Bat', text: '99999999' };
      // One is the sentence it was.
      expect(lostWords([bottle], en)).toBe('Gym Bottle: 2.5 may not be saved.');
      expect(lostWords([mat], en)).toBe('Yoga Mat: -1 may not be saved.');
      expect(lostWords([{ name: 'Gym Bottle', text: ' ' }], en)).toBe('Gym Bottle: your number may not be removed.');
      expect(lostWords([{ ...bottle, branch: 'Sector 17' }], en)).toBe('Gym Bottle at Sector 17: 2.5 may not be saved.');
      expect(lostWords([{ name: 'Gym Bottle', branch: 'Sector 17', text: '' }], en)).toBe('Gym Bottle at Sector 17: your number may not be removed.');
      expect(lostWords([], en)).toBe('');
      // The QA's two: both are named.
      expect(lostWords([bottle, mat], en)).toBe('May not be saved: Gym Bottle (2.5) and Yoga Mat (-1).');
      expect(lostWords([bottle, mat, bat], en)).toBe('May not be saved: Gym Bottle (2.5), Yoga Mat (-1) and SS Bat (99999999).');
      const cap = { name: 'Cap', text: 'abc' };
      expect(lostWords([bottle, mat, bat, cap], en)).toBe('May not be saved: Gym Bottle (2.5), Yoga Mat (-1), SS Bat (99999999) and 1 more.');
      expect(lostWords([bottle, mat, bat, cap, cap], en)).toBe('May not be saved: Gym Bottle (2.5), Yoga Mat (-1), SS Bat (99999999) and 2 more.');
      // Two branches of one shop, and a field that was emptied.
      expect(lostWords([{ ...bottle, branch: 'Sector 17' }, { name: 'Gym Bottle', branch: 'Mall Road', text: '' }], en)).toBe('May not be saved: Gym Bottle at Sector 17 (2.5) and Gym Bottle at Mall Road (emptied).');
      expect(lostWords([bottle, { name: 'Yoga Mat', text: '' }], en)).toBe('May not be saved: Gym Bottle (2.5) and Yoga Mat (emptied).');
      expect(lostWords([bottle], hi)).toBe('Gym Bottle: 2.5 शायद सहेजा नहीं गया।');
      expect(lostWords([bottle, mat], hi)).toBe('शायद सहेजा नहीं गया: Gym Bottle (2.5) और Yoga Mat (-1)।');
      expect(lostWords([bottle, mat, bat, cap, cap], hi)).toBe('शायद सहेजा नहीं गया: Gym Bottle (2.5), Yoga Mat (-1), SS Bat (99999999) और 2 अन्य।');
      expect(lostWords([{ ...bottle, branch: 'Sector 17' }, { name: 'Yoga Mat', branch: 'Sector 17', text: '' }], hi)).toBe('शायद सहेजा नहीं गया: Sector 17 में Gym Bottle (2.5) और Sector 17 में Yoga Mat (खाली किया)।');
    });
  });

  describe('the four cases of the review', () => {
    it('1 — a tick on a row whose text was dropped carries the saved number, which is what its field shows again', () => {
      const ticked = tickRow({} as Record<string, R>, jersey, true);
      const typed = { jersey: { name: 'Nivia Team Jersey', text: '2.5', status: 'invalid' } };
      // On its page the refused field stops Make orders, with why.
      expect(orderLines(ticked, page1, typed).map((l) => [l.qty, l.problem])).toEqual([[null, 'notWhole']]);
      // The page is turned: the text is dropped (and said), and the tick orders the saved 25.
      const left = leavePage(typed, ids(page2), none);
      expect(left.lost).toEqual([{ name: 'Nivia Team Jersey', text: '2.5' }]);
      expect(orderLines(ticked, page2, left.kept).map((l) => [l.row.id, l.qty, l.problem])).toEqual([['jersey', 25, null]]);
      expect(fieldText(jersey, left.kept.jersey)).toBe('25');
      // Text for a row that is not on the page in view never counts — also while its save is still on its way.
      expect(orderLines(ticked, page2, typed).map((l) => [l.qty, l.problem])).toEqual([[25, null]]);
      expect(orderLines(ticked, page2, { jersey: { text: '30' } }).map((l) => l.qty)).toEqual([25]);
    });

    it('2 — Export or Make orders waiting while the branch changes: no message and no file for the branch that was left', () => {
      const file = client.slice(client.indexOf('const exportFile = async () => {'), client.indexOf('const make = (picks'));
      expect(file).toMatch(/setExportError\(null\);\s*const at = branchRef\.current;/);
      // After the saves are waited for, after the file is read, and when the read fails: nothing is said or made for another branch.
      expect(file).toMatch(/await Promise\.allSettled\(\[\.\.\.saves\.current\]\);\s*(\/\/[^\n]*\n\s*)*if \(branchRef\.current !== at\) return;/);
      expect(file).toMatch(/const csv = await api\.reorderCsv\([^\n]*\n\s*if \(branchRef\.current !== at\) return;\s*const url = /);
      expect(file).toMatch(/\} catch \(e\) \{\s*if \(branchRef\.current !== at\) return;\s*setExportError\(/);
      expect(file.match(/setExportError\(/g)).toHaveLength(3);
      const make = client.slice(client.indexOf('const makeNow = async'), client.indexOf('const tickedCount'));
      expect(make).toMatch(/const at = branchRef\.current;\s*saveTyped\(\);\s*await Promise\.allSettled\(\[\.\.\.saves\.current\]\);\s*(\/\/[^\n]*\n\s*)*if \(branchRef\.current !== at\) return;/);
      expect(make).toMatch(/if \(branchRef\.current !== at\) return;\s*(\/\/[^\n]*\n\s*)*if \(body\?\.error === 'supplier_needed'/);
      expect(client).toContain('branchRef.current = branch;');
      // Export is stopped only by a field on screen.
      expect(heldOnPage({ jersey: refused }, page1)).toBe(true);
      expect(heldOnPage({ jersey: { text: '30', status: 'failed' } }, page1)).toBe(true);
      expect(heldOnPage({ jersey: { text: '2.5', status: 'typing' } }, page1)).toBe(true);
      expect(heldOnPage({ jersey: { text: '30', status: 'typing' } }, page1)).toBe(false);
      expect(heldOnPage({ jersey: { text: '30', status: 'saving' } }, page1)).toBe(false);
      expect(heldOnPage({ jersey: refused }, page2)).toBe(false);
      expect(heldOnPage({}, page1)).toBe(false);
    });

    it('3 — a number typed while another was on its way is saved when its row is off the page; if it cannot be, that is said', () => {
      // A row with a save on its way is left to that save: the page read does not drop or announce it.
      const typed = { jersey: { name: 'Nivia Team Jersey', text: '12', status: 'typing' }, gloves: { name: 'SG Gloves', text: '2.5', status: 'invalid' } };
      const left = leavePage(typed, ids(page2), new Set(['jersey']));
      expect(left).toEqual({ kept: { jersey: typed.jersey }, lost: [{ name: 'SG Gloves', text: '2.5' }] });
      // The save reads the row as it is now from the screen's own record — not from the page in view, where the row is not.
      const save = client.slice(client.indexOf('const saveOnce = async'), client.indexOf('const exportFile = async'));
      expect(save).toContain('const now = rowNow.current.get(id);');
      expect(save).not.toContain('dataRef');
      expect(client).toContain('for (const r of res.rows) rowNow.current.set(r.id, r);');
      expect(save).toMatch(/const qty = await sendNumber\([\s\S]*?\);\s*orderSaves\.landed\.current \+= 1;[^;]*return;\s*rowNow\.current\.set\(id, withOwnerNumber\(rowNow\.current\.get\(id\) \?\? r, qty\)\);/);
      // Refused, or failed, once the row has left the screen: said, and nothing is kept in a field nobody can see.
      expect(save).toMatch(/if \(step\.kind === 'refused'\) \{\s*if \(!onScreen\.current\) return;\s*if \(onPage\.current\.has\(id\)\) mark\([^\n]*\n\s*else tell\(one\);/);
      expect(save).toMatch(/const notSaved = [^\n]*\n\s*if \(onPage\.current\.has\(one\.id\)\) mark\([^\n]*\n\s*else tell\(one\);/);
    });

    it('4 — no whole-list read: one page is read, at the page size of the screen, and nothing is kept about a row off the page', () => {
      // Black-box QA — but the rows of numbers nobody has answered for, and those only, are read once more by their ids.
      expect(client.match(/api\.reorder\(/g)).toHaveLength(2);
      expect(client).toContain('lookAgain(business, unsure, (ids) => api.reorder({ ids, page: 1, pageSize: MAX_PAGE_SIZE }));');
      for (const gone of ['walkList', 'readWholeList', 'needsWholeRead', 'afterWholeRead', 'exportStopChecked', 'exportStop', 'elsewhere', 'refreshKept', 'keptOf', 'inList', 'ListView', 'categoryId', 'WHOLE_READ', 'findRows', 'readAgain', 'ARRIVES_MS']) {
        expect(lineSrc, gone).not.toContain(gone);
        expect(client.replace(/categoryId/g, ''), gone).not.toContain(gone);
      }
      expect(lineSrc).toContain('export type Typed = { text: string; status?: string; name?: string; branch?: string | undefined };');
    });
  });

  describe('the first findings still hold', () => {
    it('"99999999" is refused and not counted; page 1 and page 2 show the same total once the page is turned', () => {
      expect(saveStep(jersey, '99999999')).toEqual({ kind: 'refused', why: 'tooLarge' });
      // On page 1 the refused field is on screen: its 25 is left out.
      expect(countedTotal(70, page1, { jersey: refused })).toBe(45);
      // The page is turned: the text is dropped and said. The total is the server's on page 2, and on page 1 again — where the
      // field shows the saved 25, which is what is counted.
      const left = leavePage({ jersey: refused }, ids(page2), none).kept;
      expect(countedTotal(70, page2, left)).toBe(70);
      expect(countedTotal(70, page1, leavePage(left, ids(page1), none).kept)).toBe(70);
      expect(fieldText(jersey, left.jersey)).toBe('25');
      // Whatever is typed for a row of another page takes nothing off this page's total.
      expect(countedTotal(70, page2, { jersey: refused })).toBe(70);
    });

    it('a double tap on Make orders runs once', async () => {
      const busy = { current: false };
      let runs = 0;
      let finish = () => {};
      const first = oneAtATime(busy, () => new Promise<void>((done) => ((runs += 1), (finish = done))));
      await oneAtATime(busy, async () => void (runs += 1));
      expect(runs).toBe(1);
      finish();
      await first;
      expect(client).toContain('const make = (picks: Record<string, string> = {}) => oneAtATime(makeBusy, () => makeNow(picks));');
    });
  });

  describe('"…are used for every size" was said to a shop with no sizes', () => {
    it('the days line names the rows as the rest of the screen does', () => {
      const [en, hi] = [words('en'), words('hi')];
      const said = { lead: 7, cover: 90 };
      expect(en('noCategoriesProducts', said)).toBe('This branch has no categories yet, so 7 days to arrive and 90 days of selling are used for every product.');
      expect(en('noCategoriesItems', said)).toBe('This branch has no categories yet, so 7 days to arrive and 90 days of selling are used for every item.');
      expect(en('noCategories', said)).toBe('This branch has no categories yet, so 7 days to arrive and 90 days of selling are used for every size.');
      expect(hi('noCategoriesProducts', said)).toBe('इस ब्रांच में अभी कोई श्रेणी नहीं है, इसलिए हर सामान के लिए आने में 7 दिन और 90 दिन की बिक्री ली जाती है।');
      expect(hi('noCategoriesItems', said)).toBe('इस ब्रांच में अभी कोई श्रेणी नहीं है, इसलिए हर चीज़ के लिए आने में 7 दिन और 90 दिन की बिक्री ली जाती है।');
      expect(hi('noCategories', said)).toContain('हर साइज़ के लिए');
      for (const say of [en, hi]) for (const key of ['noCategoriesProducts', 'noCategoriesItems']) expect(say(key, said), key).not.toMatch(/size|साइज़/i);
      expect(client).toContain('<Rules branchId={oneBranch} writable={writable} noun={noun} onChanged={() => void load()} />');
      expect(client).toContain("noun === 'sizes' ? t('noCategories', said) : noun === 'products' ? t('noCategoriesProducts', said) : t('noCategoriesItems', said)");
    });

    it('no other sentence of the screen says "size" unless it is the sizes’ own', () => {
      const sized = new Set(['withoutBasis', 'sizeOf', 'nounSizes', 'total', 'noCategories']);
      for (const lang of ['en', 'hi'] as const) {
        const said = Object.entries(messages(lang)).filter(([, text]) => /sizes?\b|साइज़/i.test(text.replace(/\{sizes?\b/g, '{n')));
        expect(said.map(([key]) => key).sort(), lang).toEqual([...sized].sort());
      }
    });
  });

  describe('review (2) — a tap that does not take the focus out of the field (iPhone)', () => {
    it('what is still typed on screen is saved before the list changes, and before Export and Make orders — never dropped with the alert', () => {
      const typed = {
        jersey: { name: 'Nivia Team Jersey', text: '12', status: 'typing' },
        gloves: { name: 'SG Gloves', text: '2.5', status: 'typing' },
        bat: { name: 'SS Bat', text: '7', status: 'saving' },
        ball: { name: 'Cosco Ball', text: '9', status: 'failed' },
        shoe: { name: 'Shoe', text: '-1', status: 'invalid' },
      };
      // Every field nobody left: its text goes through the same save as leaving it does (a valid number is saved, "2.5" is refused
      // beside the field). What is being saved, has failed, or was refused is already past that.
      expect(stillTyped(typed)).toEqual([['jersey', '12'], ['gloves', '2.5']]);
      expect(stillTyped({})).toEqual([]);
      expect(client).toContain('const saveTyped = useCallback(() => stillTyped(editsRef.current).forEach(([id, text]) => void saveRef.current(id, text)), []);');
      expect(client).toContain('saveRef.current = save;');
      // A page, a category, the days, a branch and a reload all read a page through `load`: the typed text is sent first, and
      // `readAfterSaves` waits for it, so the page read holds the number and `leavePage` finds nothing typed to drop.
      expect(client).toMatch(/const load = useCallback\(async \(\) => \{\s*(\/\/[^\n]*\n\s*)*if \(!byItself\.current\) saveTyped\(\);\s*byItself\.current = false;\s*if \(!ready\) return;/);
      // Review (5) — but not by a read the screen makes by itself (the page or the category asked for is gone): 41 of 417 was sent.
      expect(client).toMatch(/byItself\.current = last !== livePage;\s*setPage\(last\);/);
      expect(client).toMatch(/byItself\.current = liveCategory !== '';\s*setCategoryId\(''\);/);
      expect(client.match(/void load\(\)/g)).toHaveLength(3);
      expect(client).toMatch(/const at = branchRef\.current;\s*try \{\s*(\/\/[^\n]*\n\s*)*saveTyped\(\);\s*await Promise\.allSettled\(\[\.\.\.saves\.current\]\);/);
      expect(client).toMatch(/const makeNow = async [^\n]*\n\s*setMakeError\(null\);\s*const at = branchRef\.current;\s*(\/\/[^\n]*\n\s*)*saveTyped\(\);\s*await Promise\.allSettled\(\[\.\.\.saves\.current\]\);/);
      // The branch change: the page of the new branch is asked for (and the typed text sent) BEFORE what is off screen is dropped,
      // and a row whose save is on its way is not dropped.
      expect(client.indexOf('void load();\n  }, [load]);')).toBeGreaterThan(0);
      expect(client.indexOf('void load();\n  }, [load]);')).toBeLessThan(client.indexOf('if (scope === branch) return;'));
      const sent = new Set(stillTyped({ jersey: typed.jersey }).map(([id]) => id));
      expect(leavePage({ jersey: typed.jersey }, new Set(), sent)).toEqual({ kept: { jersey: typed.jersey }, lost: [] });
    });
  });

  describe('blind QA (2) — To buy itself is left with the focus still in the field (another tab, the bottom bar, Back)', () => {
    it('the way out saves: when the screen is taken away, and when the browser closes the page — also while its saves are not answered yet', async () => {
      const win = new EventTarget();
      const told: string[] = [];
      let answered = () => {};
      const gone = whenLeaving(win, (closing) => told.push(closing ? 'closing' : 'left'), () => new Promise<void>((done) => (answered = done)));
      expect(told).toEqual([]);
      // Back to a page of another site, a reload, a closed tab: the screen is never taken down. A closed tab in Safari sends nothing
      // from `pagehide`, an iPhone tells nothing but `pagehide`: both are listened to.
      win.dispatchEvent(new Event('beforeunload'));
      win.dispatchEvent(new Event('pagehide'));
      expect(told).toEqual(['closing', 'closing']);
      // Another tab of Stock, the bottom bar, Back within the dashboard: the screen is taken down.
      gone();
      expect(told).toEqual(['closing', 'closing', 'left']);
      // Blind QA (3) — a number still waits behind one on its way, and the page is closed now: it was never sent.
      win.dispatchEvent(new Event('pagehide'));
      expect(told).toEqual(['closing', 'closing', 'left', 'closing']);
      answered();
      await new Promise((r) => setTimeout(r));
      win.dispatchEvent(new Event('beforeunload'));
      win.dispatchEvent(new Event('pagehide'));
      expect(told).toHaveLength(4);
    });

    it('never a "leave this page?" question', () => {
      const event = new Event('beforeunload', { cancelable: true });
      const win = new EventTarget();
      whenLeaving(win, () => {}, () => Promise.resolve());
      win.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(client + lineSrc).not.toMatch(/preventDefault|returnValue|confirm\(/);
    });

    it('it is the same save as leaving the field: a valid number goes, a refused one is not sent', () => {
      expect(client).toMatch(/return whenLeaving\(\s*window,\s*\(closing\) => \{\s*(\/\/[^\n]*\n\s*)*if \(closing\) inFlight\.current\.clear\(\);\s*(\/\/[^\n]*\n\s*)*if \(onScreen\.current\) saveTyped\(\);\s*else\s*for \(const \[id, text\] of queued\.current\) \{/);
      expect(stillTyped({ jersey: { text: '7', status: 'typing' } })).toEqual([['jersey', '7']]);
      expect(saveStep(jersey, '7')).toEqual({ kind: 'save', qty: 7 });
      expect(saveStep(jersey, '2.5')).toEqual({ kind: 'refused', why: 'notWhole' });
    });

    it('review (3) — closed with a save on its way: the newer number is compared with the one last SENT, not with the row before it', () => {
      const five: R = { id: 'jersey', name: 'jersey', suggested: null, override: 5, order: 5 };
      const sent = new Map<string, number | null>([['jersey', 12]]);
      // 5 → 12 (on its way) → 5 → close: against the old row nothing was sent and 12 stayed.
      expect(saveStep(five, '5')).toEqual({ kind: 'same' });
      expect(saveStep(asSent(five, sent), '5')).toEqual({ kind: 'save', qty: 5 });
      // The 12 again is what was sent: not sent twice.
      expect(saveStep(asSent(five, sent), '12')).toEqual({ kind: 'same' });
      // 5 was the suggestion, or there was no number: the 12 is cleared.
      expect(saveStep(asSent(aRow('jersey', 5), sent), '5')).toEqual({ kind: 'save', qty: null });
      expect(saveStep(asSent(aRow('jersey', null), sent), '')).toEqual({ kind: 'save', qty: null });
      // A clear on its way counts as sent; a row with nothing on its way is itself.
      expect(saveStep(asSent(five, new Map([['jersey', null]])), '5')).toEqual({ kind: 'save', qty: 5 });
      expect(asSent(five, new Map([['bat', 12]]))).toBe(five);
      // Kept from just before the request until it is answered, landed or failed.
      const save = client.slice(client.indexOf('const saveOnce = async'), client.indexOf('const exportFile = async'));
      expect(save).toContain('const r = asSent(now, sent.current);');
      expect(save).toMatch(/sent\.current\.set\(id, asked\);\s*try \{\s*(\/\/[^\n]*\n\s*)*const qty = await sendNumber\([^\n]*\n\s*api\.setReorderOverride\(/);
      expect(save).toMatch(/\} finally \{\s*(\/\/[^\n]*\n\s*)*if \(sent\.current\.get\(id\) === asked\) sent\.current\.delete\(id\);\s*\}/);
    });

    it('the request outlives the page: only this one is sent with `keepalive`', async () => {
      const sent: Array<[string, RequestInit | undefined]> = [];
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => (sent.push([input, init]), new Response('{}', { status: 200 })));
      vi.stubGlobal('window', { location: { pathname: '/stock/order' } });
      try {
        await api.setReorderOverride({ keyId: 'k', from: '2026-12-29', to: '2027-01-28', qty: 7, typed: { on: 'd', no: 1 } });
        await api.setReorderRule({ categoryId: 'c', leadDays: 7, coverDays: 90 });
      } finally {
        vi.unstubAllGlobals();
      }
      expect(sent.map(([url, init]) => [url.replace(/^https?:\/\/[^/]+/, ''), init?.method, init?.keepalive ?? false])).toEqual([
        ['/api/v1/reports/reorder/override', 'PUT', true],
        ['/api/v1/reports/reorder/rules', 'PUT', false],
      ]);
      expect(JSON.parse(String(sent[0]![1]!.body))).toMatchObject({ keyId: 'k', qty: 7, typed: { on: 'd', no: 1 } });
    });
  });

  describe('blind QA (3) — 417, then 418 at once, and the page is left', () => {
    const save = client.slice(client.indexOf('const saveOnce = async'), client.indexOf('const exportFile = async'));

    it('what is on its way and what waits behind it belongs to the page, not to the screen that is gone', () => {
      for (const [name, kept] of [['inFlight', 'inFlight'], ['queued', 'queued'], ['sent', 'sent'], ['saves', 'all'], ['rowNow', 'rowNow']]) {
        expect(client).toContain(`const ${name} = useRef(orderSaves.${kept});`);
      }
      expect(client).toContain('() => Promise.allSettled([...saves.current]),');
    });

    it('an older save answered after a newer one was sent changes nothing on the screen, and its failure is not the row’s', () => {
      expect(save).toMatch(/orderSaves\.landed\.current \+= 1;\s*(\/\/[^\n]*\n\s*)*if \(sent\.current\.get\(id\) !== asked\) return;\s*rowNow\.current\.set/);
      expect(save).toMatch(/catch \(e\) \{\s*(\/\/[^\n]*\n\s*)*if \(sent\.current\.get\(id\) !== asked \|\| queued\.current\.has\(id\)\) return;/);
      // Nor is what has been typed since written over by what an older save has come to.
      expect(client).toContain('const mark = (id: string, edit: Edit) => setEdits((e) => (e[id] && e[id].text !== edit.text ? e : { ...e, [id]: edit }));');
      expect(save).not.toContain('setEdits(');
    });

    it('black-box QA — an emptied field says what came back; what Make orders said of a row goes when that row is put right', () => {
      const [en, hi] = [words('en'), words('hi')];
      expect(en('backToSuggested', { n: '18' })).toBe('Back to the suggested 18');
      expect(hi('backToSuggested', { n: '18' })).toBe('सुझाई गई संख्या 18 वापस आ गई');
      expect(client).toContain("{emptied[r.id] && !edit && r.override === null && r.suggested !== null ? (");
      expect(client).toMatch(/if \(stoppedBy\.current === id\) setMakeError\(null\);\s*if \(text\.trim\(\) === ''\) setEmptied\(/);
      expect(client).toContain('if (problem || qty === null) stoppedBy.current = r.id;');
      // Hindi "Clear" for the ticks read "remove".
      expect(hi('clearTicks')).toBe('टिक हटाएँ');
    });

    it('review (5) — a save tells the screen in view, and what an earlier page could not save is a line above the list, never a field', () => {
      expect(save).toContain('orderSaves.screen?.saved({ ...one, asked }, qty);');
      // Review (6) — a number that waited behind a save was typed, also when the screen in view did not type it; and it is what the row shows.
      expect(client).toContain('await (orderSaves.screen?.saveOnce ?? saveOnce)(id, typedText, waited);');
      expect(save).toContain('const edited = waited || id in editsRef.current;');
      expect(client).toContain("text: queued.current.get(one.id) ?? one.text, status: 'saving'");
      expect(save).toMatch(/orderSaves\.screen\?\.failed\(/);
      const opened = client.slice(client.indexOf('openedRef.current = (rows) => {'), client.indexOf('const save = (id'));
      expect(opened).toMatch(/const first = !opened\.current;\s*opened\.current = true;\s*[^\n]*\n\s*const kept = unsaved\(business\)\.filter\(\(one\) => first \|\| sentHere\.get\(one\.id\) !== one\.text\);/);
      expect(opened).not.toMatch(/load|saveTyped|save\(|setTimeout|setEdits/);
      expect(opened).toMatch(/if \(again\.length \+ plain\.length > 0\) setEarlier\(/);
      expect(opened).not.toMatch(/for \(const one of (again|plain)\)/);
      expect(client.indexOf('{earlier ? (')).toBeLessThan(client.indexOf('<ul className="srp-list">'));
    });

    it('a number that was not kept is never "Saved": the row takes the one the API keeps', () => {
      expect(save).toMatch(/if \(qty !== asked\) return tell\(one\);\s*settled\(id, text\);\s*setJustSaved\(/);
      expect(save).toContain('setTicked((cur) => saveInTicks(cur, id, qty));');
    });
  });

  describe('blind QA (2) — Delivery & stock days: 1000, or 0 days to cover, only turned Save grey', () => {
    it('the limits are the API’s: 0 to 365 days to arrive, 1 to 365 days to cover', () => {
      expect([LEAD_DAYS, COVER_DAYS]).toEqual([{ min: 0, max: 365 }, { min: 1, max: 365 }]);
      expect(readDays('0', LEAD_DAYS)).toEqual({ days: 0, wrong: false });
      expect(readDays('0', COVER_DAYS)).toEqual({ days: null, wrong: true });
      for (const range of [LEAD_DAYS, COVER_DAYS]) {
        expect(readDays('1', range)).toEqual({ days: 1, wrong: false });
        expect(readDays(' 365 ', range)).toEqual({ days: 365, wrong: false });
        expect(readDays('९०', range)).toEqual({ days: 90, wrong: false });
        for (const text of ['366', '999', '1000', '99999999', '2.5', '-1', 'abc']) expect(readDays(text, range), text).toEqual({ days: null, wrong: true });
        // An empty field is not something wrong that was typed: Save waits, and nothing is said.
        for (const text of ['', '  ']) expect(readDays(text, range), text).toEqual({ days: null, wrong: false });
      }
    });

    it('each field says its own limits, beside it, in English and Hindi', () => {
      expect(words('en')('daysRange', LEAD_DAYS)).toBe('Type a whole number from 0 to 365');
      expect(words('en')('daysRange', COVER_DAYS)).toBe('Type a whole number from 1 to 365');
      expect(words('hi')('daysRange', COVER_DAYS)).toBe('1 से 365 तक की पूरी संख्या लिखें');
      const row = client.slice(client.indexOf('function RuleRow('));
      expect(row).toContain("<DaysField label={t('leadLabel')} text={lead} range={LEAD_DAYS} disabled={!writable || busy} onText={setLead} />");
      expect(row).toContain("<DaysField label={t('coverLabel')} text={cover} range={COVER_DAYS} disabled={!writable || busy} onText={setCover} />");
      expect(row).toContain('disabled={busy || leadDays === null || coverDays === null}');
      // The Order field's look, and tied to the field for a screen reader; outside the label, so the field keeps its name.
      expect(row).toMatch(/className=\{`input ro-input\$\{wrong \? ' field-invalid' : ''\}`\}/);
      expect(row).toContain('aria-describedby={wrong ? id : undefined}');
      expect(row).toMatch(/<\/label>\s*\{wrong \? \(\s*<p id=\{id\} className="field-error" role="alert">\s*\{t\('daysRange', range\)\}/);
      expect(css).toMatch(/\.ro-rule-field\s*\{[^}]*max-width: 8\.5rem/);
    });
  });

  // Code review, 29 Dec 2026 — the mark went only when the list was read, so a refused number stayed in the field of a row
  // somebody else had changed, and Make orders took it.
  it('a save that fails before the first list is read leaves no mark in the new screen', () => {
    expect(here('OrderClient.tsx')).toMatch(/const tell = [^\n]*\n\s*clearEdit\(id, text\);\n\s*if \(!opened\.current\) return;/);
  });
});
