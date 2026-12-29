import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { returnReasonKey, returnReasonShown, returnReasonWords } from '../../lib/return-reasons';

/**
 * Jira GRW-635 — a return says why, pinned at the source.
 *
 * What was checked in a browser at 344px is in the PR. These keep the rules that must not drift: a parcel that came back undelivered is never
 * inside the customer returns, a return with no reason is counted and not dropped, the trade's short name is on no screen, the reason is optional at
 * the counter and "other" needs words, and the words are in both languages.
 */
const here = (f: string) => readFileSync(path.resolve(import.meta.dirname, f), 'utf8');
const client = here('./ReturnsClient.tsx');
const page = here('./page.tsx');
const sheet = readFileSync(path.resolve(import.meta.dirname, '../../sales/ReturnProductSheet.tsx'), 'utf8');
const order = readFileSync(path.resolve(import.meta.dirname, '../[id]/OrderClient.tsx'), 'utf8');
const messages = (lang: 'en' | 'hi') => JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages', `${lang}.json`), 'utf8')).orders as Record<string, Record<string, unknown>>;

describe('an undelivered parcel is not a customer return (BR-02)', () => {
  it('has its own card, apart from the customer returns and their reasons', () => {
    expect(client).toContain("t('undeliveredTitle')");
    expect(client).toContain('data.undelivered.returns');
    expect(client).toContain('data.byReason.map(');
    // The reasons list is the customer returns' alone: nothing about undelivered parcels is drawn inside it.
    const list = client.slice(client.indexOf('data.byReason.map('), client.indexOf('</ul>', client.indexOf('data.byReason.map(')));
    expect(list).not.toMatch(/undelivered/i);
  });

  it('on the order, an undelivered parcel is named as that and carries no customer reason', () => {
    expect(order).toContain("r.kind === 'undelivered' ? t('detail.undelivered') : t('detail.customerReturn')");
    expect(order).toContain("r.kind === 'customer' && why.key ? <span");
  });
});

describe('a reason, never a missing word', () => {
  it('no reason is "no reason given" and an unknown code is "something else"', () => {
    expect(returnReasonKey(null)).toBe('not_said');
    expect(returnReasonKey(undefined)).toBe('not_said');
    expect(returnReasonKey('size')).toBe('size');
    expect(returnReasonKey('a_newer_reason')).toBe('other');
  });

  it('is optional at the counter, and "other" needs the words before the return is confirmed', () => {
    expect(sheet).toContain('setReasonCode((cur) => (cur === c ? null : c))');
    expect(sheet).toContain("(reasonCode === 'other' && !reason.trim())");
    expect(sheet).toContain('...(reasonCode ? { reasonCode,');
    // Every way to confirm stops without the words, "Return anyway" included; a chip change drops the invoice warning; the note is the reason's words only for "other".
    expect(sheet).toContain("if (reasonCode === 'other' && !reason.trim()) return;");
    expect(sheet).toContain("disabled={busy || (reasonCode === 'other' && !reason.trim())}");
    expect(sheet).toContain("reasonCode === 'other' && reason.trim() ? { reasonText");
    expect(sheet).toContain('sls-ret-why');
  });
});

describe('Jira GRW-636 — the choice says what happens to which size', () => {
  it('names the sizes beside the choice (put back or written off), and tells the owner when a size was removed since the sale', () => {
    expect(sheet).toContain("t('puttingBack'");
    expect(sheet).toContain("t('writingOff'");
    expect(sheet).toContain('it.sizeRemoved');
    expect(sheet).toContain("t('sizeRemovedNote')");
  });

  it('puts the two options in plain words: can be sold again, damaged and cannot be', () => {
    const en = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages/en.json'), 'utf8')).sales.returnSheet as Record<string, string>;
    expect(en.restockShelf).toBe('Can be sold again');
    expect(en.damagedOpened).toBe('Damaged, cannot be sold');
  });
});

describe('who sees it, and the words', () => {
  it('an older API that sends no returns does not crash the order', () => {
    expect(order).toContain('(order.returns ?? [])');
    // Jira GRW-754 — the page asks the shared guard, as every screen does; if the lookup fails the API still refuses the returns to the desk.
    expect(readFileSync(path.resolve(import.meta.dirname, '../OrdersScreen.tsx'), 'utf8')).toContain('const mayReadReturns = me ? ');
  });

  it('is guarded at its own address: who may open it is reports-tabs-follow-role.test.ts (Jira GRW-754)', () => {
    expect(page).toContain("await guardScreen('/orders/returns');");
  });

  it('says "came back undelivered" and never the trade’s short name, in either language', () => {
    for (const lang of ['en', 'hi'] as const) {
      expect(JSON.stringify(messages(lang).returns) + JSON.stringify(messages(lang).returnReasons)).not.toMatch(/\bRTO\b/i);
    }
  });

  it('every reason has its word in both languages', () => {
    for (const lang of ['en', 'hi'] as const) {
      const w = messages(lang).returnReasons as Record<string, string>;
      for (const k of ['size', 'not_as_described', 'faulty', 'wrong_item', 'changed_mind', 'other', 'not_said']) expect(w[k], `${lang}.${k}`).toBeTruthy();
    }
    expect(Object.keys(messages('hi').returns ?? {}).sort()).toEqual(Object.keys(messages('en').returns ?? {}).sort());
  });

  it('every word the Returns screen uses exists in English and Hindi', () => {
    const used = new Set([...client.matchAll(/\bt\('([A-Za-z]+)'/g)].map((m) => m[1]!));
    for (const lang of ['en', 'hi'] as const) for (const key of used) expect((messages(lang).returns as Record<string, unknown>)[key], `${lang}.${key}`).toBeTruthy();
  });
});

describe('Owner, 2026-11-28 — the Returns report says what came back and what was given back', () => {
  it('leads with the money given back and how, then each return: items, amount, way, bill', () => {
    expect(client).toContain("t('givenBack')");
    expect(client).toContain('money(data.refundMinor ??');
    expect(client).toContain('(data.recent ?? []).map((r) => (');
    expect(client).toContain("t('fromBill', { code: r.code ?? ''");
    expect(client).toContain('href={`/orders/${r.saleId}`}');
    expect(client.indexOf("t('givenBack')")).toBeLessThan(client.indexOf("t('listTitle')"));
  });
  it('draws no card that says nothing: reasons only when one was given, undelivered only when a parcel came back, Online refunds only where the shop sells online', () => {
    expect(client).toContain("data.byReason.some((b) => b.reason !== 'not_said')");
    expect(client).toContain('ships && data.undelivered.returns > 0');
    expect(client).toMatch(/\{ships \? \(\s*<div className="srp-links">/);
  });
  it('opens on the last 7 days, and every new word is in both languages', () => {
    expect(client).toContain("useState<SellersRange>('last_7_days')");
    for (const lang of ['en', 'hi'] as const) {
      const r = messages(lang).returns as Record<string, string>;
      for (const k of ['givenBack', 'listTitle', 'whyTitle', 'fromBill', 'byShort', 'modeOther', 'noItems', 'undeliveredShort']) expect(r[k], `${lang}.${k}`).toBeTruthy();
    }
    expect((messages('en').refunds as Record<string, string>).title).toBe('Online refunds');
  });
});

describe('Bug 2026-12-29 — the words typed in the "Reason" box are shown on the return’s own row', () => {
  it('typed words with no reason picked stand alone, not under "No reason given"', () => {
    expect(returnReasonShown({ reasonCode: null, reasonText: null, note: 'Wrong size' })).toEqual({ key: null, words: 'Wrong size' });
    expect(returnReasonShown({ reasonCode: null, reasonText: null, note: '  Wrong size  ' })).toEqual({ key: null, words: 'Wrong size' });
    // "Something else" keeps its name, as it always read, and its words are said once (the sheet sends them as the note and as the reason's text).
    expect(returnReasonShown({ reasonCode: 'other', reasonText: 'Gift, already had one', note: 'Gift, already had one' })).toEqual({ key: 'other', words: 'Gift, already had one' });
    // An older API sends no note, and a marketplace's reason nobody could place: "Something else · the words", unchanged.
    expect(returnReasonShown({ reasonCode: 'other', reasonText: 'Gift, already had one' })).toEqual({ key: 'other', words: 'Gift, already had one' });
  });

  it('a reason picked from the list keeps its name, and the typed words follow it', () => {
    expect(returnReasonShown({ reasonCode: 'faulty', reasonText: null, note: 'Collar stitching open' })).toEqual({ key: 'faulty', words: 'Collar stitching open' });
  });

  it('with no typed words it is as it was: the picked reason, else "no reason given"', () => {
    expect(returnReasonShown({ reasonCode: 'size', reasonText: null, note: null })).toEqual({ key: 'size', words: null });
    expect(returnReasonShown({ reasonCode: null, reasonText: null, note: null })).toEqual({ key: 'not_said', words: null });
    expect(returnReasonShown({ reasonCode: null, reasonText: null, note: '   ' })).toEqual({ key: 'not_said', words: null });
    // An older API (no `note` at all), and a marketplace's words for a reason it placed: the reason's name alone, as before.
    expect(returnReasonShown({ reasonCode: null, reasonText: null })).toEqual({ key: 'not_said', words: null });
    expect(returnReasonShown({ reasonCode: 'size', reasonText: 'Size too small' })).toEqual({ key: 'size', words: null });
    expect(returnReasonShown({ reasonCode: 'a_newer_reason', reasonText: null, note: null })).toEqual({ key: 'other', words: null });
    expect(returnReasonWords({ reasonCode: 'other', reasonText: '  ' })).toBeNull();
  });

  it('the bill draws them: "Sent back · Wrong size", the reason’s name only when there is one to say', () => {
    expect(order).toContain('(order.returns ?? []).map((r) => ({ r, why: returnReasonShown(r) })).map(({ r, why }) => (');
    expect(order).toContain("{r.kind === 'customer' && why.key ? <span className=\"ord-d-quiet\"> · {t(`returnReasons.${why.key}`)}</span> : null}");
    expect(order).toContain('{why.words ? <span className="ord-d-quiet"> · {why.words}</span> : null}');
  });

  it('the Returns list draws them on the row; "Why" below still groups by the reason', () => {
    expect(client).toContain('(data.recent ?? []).map((r) => ({ r, why: returnReasonShown(r) })).map(({ r, why }) => (');
    // QA 2026-12-29 — a reason only picked ("Wrong item", no words) is said too; "no reason given" is still left out.
    expect(client).toContain("{why.words || why.key !== 'not_said' ? <p className=\"srp-hint ret-why\">{t('reasonShort', { reason: [why.key ? tr(why.key) : null, why.words].filter(Boolean).join(' · ') })}</p> : null}");
  });

  it('"Something else" needs words, so its box is not called optional (QA 2026-12-29)', () => {
    expect(sheet).toContain("{t(reasonCode === 'other' ? 'reasonNeeded' : 'reasonLabel')}");
    for (const [lang, word] of [['en', 'Reason (needed)'], ['hi', 'वजह (ज़रूरी)']] as const) {
      const sales = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../messages', `${lang}.json`), 'utf8')).sales as { returnSheet: Record<string, string> };
      expect(sales.returnSheet.reasonNeeded, lang).toBe(word);
    }
  });

  it('the Returns list still groups "Why" by the reason, with the row’s words above its bill', () => {
    expect(client).toContain('<h2 className="srp-name">{tr(returnReasonKey(b.reason))}</h2>');
    // On the row, above the bill it came from.
    expect(client.indexOf("t('reasonShort'")).toBeGreaterThan(client.indexOf('(data.recent ?? []).map('));
    expect(client.indexOf("t('reasonShort'")).toBeLessThan(client.indexOf("t('fromBill'"));
  });

  it('the words are drawn as text, never as markup', () => {
    for (const src of [order, client]) expect(src).not.toContain('dangerouslySetInnerHTML');
    for (const lang of ['en', 'hi'] as const) {
      const word = (messages(lang).returns as Record<string, string>).reasonShort!;
      expect(word, lang).toContain('{reason}');
      // A plain message: no tag for the words to be read into.
      expect(word, lang).not.toMatch(/[<>]/);
    }
    expect((messages('en').returns as Record<string, string>).reasonShort).toBe('Reason: {reason}');
    expect((messages('hi').returns as Record<string, string>).reasonShort).toBe('कारण: {reason}');
  });

  it('the sheet still sends what was typed, picked reason or not, and the box still stops at 200', () => {
    expect(sheet).toContain('reason: reason.trim() || undefined,');
    expect(sheet).toContain('maxLength={200}');
  });
});
