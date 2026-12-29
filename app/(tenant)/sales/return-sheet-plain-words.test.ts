import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { VisitProductLine } from '../lib/api';
import { nothingWentBack } from './sales-helpers';

/** Returns QA 13 Nov 2026 — the return sheet said "that size's count" over a Chess Set, which has no sizes. */
const sheet = readFileSync(new URL('./ReturnProductSheet.tsx', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));

describe('putting a return back says shelf or size, whichever it is', () => {
  it('names the size only when a size is coming back', () => {
    expect(sheet).toContain("t(comingBack.some(({ line }) => line.variantId) ? 'restockShelfHint' : 'restockShelfHintPlain')");
  });
  it('has the plain words in both languages', () => {
    expect(en.sales.returnSheet.restockShelfHintPlain).toBe('Adds the units back to the shelf count');
    expect(hi.sales.returnSheet.restockShelfHintPlain).toBe('शेल्फ़ की गिनती में वापस जोड़ता है');
  });
});

/**
 * QA judge, 29 Dec 2026 — a bill sold Leather Ball Red; the product was then deleted. Returning it gave the money back, but the
 * sheet offered "Can be sold again" and "Goes back on the count of: Leather Ball Red × 1", while the server puts nothing back.
 */
describe('a line whose product was deleted: the sheet says that nothing goes back on the shelf', () => {
  const line = (id: string, extra: Partial<VisitProductLine> = {}): VisitProductLine => ({ id: `line-${id}`, productId: id, name: id, priceMinor: '45000', qty: 1, paidMinor: '45000', ...extra });

  it('the line itself says it, before the confirm; the choice and the counts are only about the lines that do go back', () => {
    expect(sheet).toContain('const comingBack = selectedLines.map(({ line, qty }) => ({ line, qty: goesBack(line, qty) })).filter(({ qty }) => qty > 0);');
    expect(sheet).toContain("{counted && line.productGone ? <span className=\"sls-ret-gone-note\">{t('productGone')}</span> : null}");
    expect(sheet).toContain('{!counted || comingBack.length === 0 ? null : (');
    expect(sheet).toContain("t('puttingBack', { items: comingBack.map(");
    expect(sheet).toContain("t('writingOff', { items: comingBack.map(");
  });

  it('only deleted products: no choice is drawn, so an earlier "Damaged" does not stay behind and ask for a reason', () => {
    expect(sheet).toContain('if (comingBack.length === 0) setRestock(true);');
  });

  it('the receipt: a deleted product is not called damaged, nor one deleted while the sheet was open', () => {
    const bill = [line('ball', { productGone: true }), line('bat'), line('shoe', { variantId: 'v7', productGone: true })];
    expect(nothingWentBack(bill, { productId: 'ball', restocked: false }, false)).toBe(true);
    expect(nothingWentBack(bill, { productId: 'line-shoe', restocked: false }, false)).toBe(true);
    expect(nothingWentBack(bill, { productId: 'bat', restocked: false }, false), 'written off as damaged').toBe(false);
    expect(nothingWentBack(bill, { productId: 'bat', restocked: false }, true), 'asked to go back, and did not').toBe(true);
    expect(nothingWentBack(bill, { productId: 'bat', restocked: true }, true)).toBe(false);
  });

  it('the order’s own page passes it on', () => {
    expect(readFileSync(new URL('../orders/[id]/OrderClient.tsx', import.meta.url), 'utf8')).toContain('productGone: l.productGone,');
  });

  it('the words, in English and Hindi', () => {
    expect(en.sales.returnSheet.productGone).toBe('This product was deleted, so nothing goes back on the shelf.');
    expect(en.sales.returnSheet.productGoneDone).toBe('This product was deleted, so nothing went back on the shelf');
    expect(hi.sales.returnSheet.productGone).toBe('यह सामान मिटाया जा चुका है, इसलिए शेल्फ़ पर कुछ वापस नहीं जाएगा।');
    expect(hi.sales.returnSheet.productGoneDone).toBe('यह सामान मिटाया जा चुका है, इसलिए शेल्फ़ पर कुछ वापस नहीं गया');
  });
});
