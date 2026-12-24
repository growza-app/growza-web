import { describe, expect, it } from 'vitest';
import type { DeliveryDetail, Product } from './api-types';
import { blankDate, datesOfLine, readDates, type DateDraft } from './receive-dates';
import { groupOf, groupsOf, readDraft } from '../stock/deliveries/delivery-draft';
import { buildDrafts, reviewProblems, suggest, toItems } from '../products/product-import';

/** Jira GRW-783 — stock comes in with its date: the rules the sheets check before anything is sent, without a browser. */
const TODAY = '2026-12-05';
const row = (expires: string, batch = '', qty = ''): DateDraft => ({ ...blankDate(), expires, batch, qty });
const whey = {
  id: 'p-whey',
  name: 'Whey protein 1 kg',
  priceMinor: '249900',
  costMinor: '180000',
  stock: 3,
  barcode: null,
  sku: null,
  hasExpiry: true,
} as unknown as Product;
const shaker = {
  id: 'p-shaker',
  name: 'Cosco shaker bottle',
  priceMinor: '24900',
  costMinor: '9000',
  stock: 10,
  barcode: null,
  sku: null,
  hasExpiry: false,
} as unknown as Product;

describe('the dates of what came (Validations)', () => {
  it('AC-01 — 10 split as 6 of B-221 (31/01/2027) and 4 of B-245 (03/27): two dates, read as the pack writes them', () => {
    const r = readDates({ dates: [row('31/01/2027', 'B-221', '6'), row('03/27', 'B-245', '4')] }, 10, TODAY);
    expect(r).toEqual({
      ok: true,
      batches: [
        { qty: 6, expiresOn: '2027-01-31', batchNo: 'B-221' },
        { qty: 4, expiresOn: '2027-03-31', batchNo: 'B-245' },
      ],
    });
  });

  it('one row takes the whole count; its own count box is not asked', () => {
    expect(readDates({ dates: [row('EXP 30.06.27')] }, 5, TODAY)).toEqual({ ok: true, batches: [{ qty: 5, expiresOn: '2027-06-30', batchNo: null }] });
  });

  it('refusals: no date, not a real date, already expired, a long batch number, counts that do not add up', () => {
    expect(readDates({ dates: [blankDate()] }, 2, TODAY)).toEqual({ ok: false, problem: 'dateNeeded' });
    expect(readDates({ dates: [row('', 'B-1')] }, 2, TODAY)).toEqual({ ok: false, problem: 'dateNeeded' });
    expect(readDates({ dates: [row('31/02/2027')] }, 2, TODAY)).toEqual({ ok: false, problem: 'badDate' });
    expect(readDates({ dates: [row('04/12/2026')] }, 2, TODAY)).toEqual({ ok: false, problem: 'expired' });
    expect(readDates({ dates: [row('2027-01-31', 'X'.repeat(41))] }, 2, TODAY)).toEqual({ ok: false, problem: 'longBatch' });
    expect(readDates({ dates: [row('2027-01-31', '', '6'), row('2027-03-31', '', '2')] }, 10, TODAY)).toEqual({ ok: false, problem: 'datesAddUp' });
    expect(readDates({ dates: [row('2027-01-31', '', '6'), row('2027-03-31', '', 'four')] }, 10, TODAY)).toEqual({ ok: false, problem: 'badDateQty' });
  });

  it('BR-01 boundary — today is allowed; yesterday is not', () => {
    expect(readDates({ dates: [row('05/12/2026')] }, 1, TODAY).ok).toBe(true);
    expect(readDates({ dates: [row('04/12/2026')] }, 1, TODAY).ok).toBe(false);
  });

  it('a saved line with nothing written sends no dates (the API keeps what it had); a saved line opens with its own', () => {
    expect(readDates({ dates: [blankDate()], lineId: 'l-1' }, 4, TODAY)).toEqual({ ok: true, batches: null });
    expect(datesOfLine([{ qty: 4, expiresOn: '2027-08-31', batchNo: 'C-1' }]).map((d) => [d.expires, d.batch, d.qty])).toEqual([['2027-08-31', 'C-1', '4']]);
    expect(datesOfLine(null)).toHaveLength(1);
  });
});

describe('the Stock came in sheet carries the dates', () => {
  it('a product kept by date opens with one date row; one without the switch has none', () => {
    expect(groupOf(whey).hasExpiry).toBe(true);
    expect(groupOf(whey).sizes[0]!.dates).toHaveLength(1);
    expect(groupOf(shaker).sizes[0]!.dates).toBeUndefined();
  });

  it('readDraft sends the dates with the line, and holds the line back with the problem when they are wrong', () => {
    const g = groupOf(whey);
    const ok = { ...g, sizes: [{ ...g.sizes[0]!, qty: '10', price: '1750', dates: [row('31/01/2027', 'B-221', '6'), row('31/03/2027', 'B-245', '4')] }] };
    const read = readDraft([ok], TODAY);
    expect(read.problems.size).toBe(0);
    expect(read.lines[0]!.batches).toEqual([
      { qty: 6, expiresOn: '2027-01-31', batchNo: 'B-221' },
      { qty: 4, expiresOn: '2027-03-31', batchNo: 'B-245' },
    ]);
    const missing = { ...g, sizes: [{ ...g.sizes[0]!, qty: '10', price: '1750' }] };
    expect(readDraft([missing], TODAY).problems.get(g.key)).toBe('dateNeeded');
    expect(readDraft([missing], TODAY).lines).toEqual([]);
  });

  it('a saved delivery opens with the dates its line brought', () => {
    const d = {
      lines: [
        {
          id: 'l-1',
          productId: 'p-whey',
          variantId: null,
          name: 'Whey protein 1 kg',
          sizeLabel: null,
          qty: 7,
          priceMinor: 176_000,
          stock: 20,
          batches: [
            { qty: 4, expiresOn: '2027-08-31', batchNo: 'C-1' },
            { qty: 3, expiresOn: '2027-09-30', batchNo: 'C-2' },
          ],
        },
      ],
    } as unknown as DeliveryDetail;
    const [g] = groupsOf(d, [whey]);
    expect(g!.sizes[0]!.dates!.map((x) => `${x.qty} × ${x.expires} (${x.batch})`)).toEqual(['4 × 2027-08-31 (C-1)', '3 × 2027-09-30 (C-2)']);
  });
});

describe('a file with Expiry and Batch columns (FR-04)', () => {
  const headers = ['Product name', 'Price', 'Stock', 'Expiry Date', 'Batch No'];
  const shelf = [whey, shaker];

  it('the columns are read as Expiry and Batch, and the added stock carries them', () => {
    const map = suggest(headers);
    expect([map.expiry, map.batch]).toEqual([3, 4]);
    const drafts = buildDrafts([['Whey protein 1 kg', '', '4', '31/05/2027', 'F-1']], map, shelf);
    expect(reviewProblems(drafts, shelf, { addStock: true, today: TODAY })).toEqual([null]);
    expect(toItems(drafts, true)).toEqual([{ mode: 'update', row: 1, existingId: 'p-whey', addStock: 4, expiresOn: '2027-05-31', batchNo: 'F-1' }]);
  });

  it('a row of a product kept by date with no Expiry, a bad one or a past one is a problem under Expiry; a shaker ignores the cell', () => {
    const map = suggest(headers);
    const problems = reviewProblems(
      buildDrafts(
        [
          ['Whey protein 1 kg', '', '2', '', ''],
          ['Whey protein 1 kg', '', '2', '31/02/2027', ''],
          ['Whey protein 1 kg', '', '2', '04/12/2026', ''],
          ['Cosco shaker bottle', '', '2', 'soon', ''],
        ],
        map,
        shelf,
      ).map((d, i) => ({ ...d, skip: false, skipReason: null, row: i + 1 })),
      shelf,
      { addStock: true, today: TODAY },
    );
    expect(problems).toEqual(['expiryNeeded', 'expiryNotDate', 'expiryPast', null]);
  });

  it('without "Add to stock" the Expiry cell asks nothing', () => {
    const drafts = buildDrafts([['Whey protein 1 kg', '', '2', '', '']], suggest(headers), shelf);
    expect(reviewProblems(drafts, shelf, { addStock: false, today: TODAY })).toEqual([null]);
  });
});
