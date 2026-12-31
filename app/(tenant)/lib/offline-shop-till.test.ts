import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import type { Product } from './api-types';
import { expiredOnDay, lessSold } from './till-copy';
import { groupProductLines, QUICK_LINE_ID, QUICK_PREFIX, quickBarcode } from './till-sizes';
import { flagWords } from '../reports/needs-checking/flag-words';
import { ledgerKindKey } from '../products/throw-away-words';
import { readQuickItem } from '../appointments/new/QuickItemSheet';
import { heldFirst } from '../appointments/new/HeldBillsSheet';

/** Jira GRW-804 — a shop's till with no internet: its own counts, expiry by the day of sale, quick items and pieces counted by hand. */
const bar = (more: Partial<Product> = {}): Product =>
  ({ id: 'bar', name: 'Protein bar', priceMinor: '9900', stock: 6, gstRateBp: 1800, ...more }) as unknown as Product;
const jersey = (): Product =>
  ({
    id: 'jersey',
    name: 'India cricket jersey',
    priceMinor: '79900',
    stock: 3,
    sizes: [
      { id: 'm', option1: 'M', stock: 3 },
      { id: 'l', option1: 'L', stock: 1 },
    ],
  }) as unknown as Product;

describe('the till stock maths (FR-1, FR-9)', () => {
  it('AC-1 — 3 jerseys in M, 2 sold offline: the size picker shows 1', () => {
    const [j] = lessSold([jersey()], [{ productId: 'jersey', variantId: 'm', qty: 2 }]);
    expect(j!.sizes!.find((s) => s.id === 'm')!.stock).toBe(1);
    expect(j!.sizes!.find((s) => s.id === 'l')!.stock).toBe(1);
  });

  it('never goes below 0 (BR-1), however many were sold', () => {
    expect(lessSold([bar({ stock: 1 })], [{ productId: 'bar', qty: 2 }])[0]!.stock).toBe(0);
  });

  it('two bills of the same piece add up', () => {
    expect(lessSold([bar()], [{ productId: 'bar', qty: 2 }, { productId: 'bar', qty: 3 }])[0]!.stock).toBe(1);
  });

  it('never more past their date than are left on the shelf', () => {
    const [p] = lessSold([bar({ stock: 4, expired: { qty: 4, on: '2026-12-29', since: '2026-12-29' } })], [{ productId: 'bar', qty: 3 }]);
    expect(p!.stock).toBe(1);
    expect(p!.expired!.qty).toBe(1);
  });

  it('a product nobody sold is the same object', () => {
    const p = bar();
    expect(lessSold([p], [])[0]).toBe(p);
  });
});

describe('expired by the day of the sale (FR-3, D7)', () => {
  const withBatches = bar({ stock: 6, batches: [{ on: '2026-12-29', qty: 4 }, { on: '2027-03-01', qty: 2 }] });

  it('AC-3 — a batch good on 28 Dec is past its date on 30 Dec', () => {
    expect(expiredOnDay([withBatches], '2026-12-28')[0]!.expired).toBeUndefined();
    expect(expiredOnDay([withBatches], '2026-12-30')[0]!.expired).toEqual({ qty: 4, on: '2026-12-29', since: '2026-12-29' });
  });

  it('a batch is good on its own date', () => {
    expect(expiredOnDay([withBatches], '2026-12-29')[0]!.expired).toBeUndefined();
  });

  it('a batch on hold is off the shelf whatever its date', () => {
    const p = bar({ stock: 6, batches: [{ on: '2027-03-01', qty: 2, held: true }] });
    expect(expiredOnDay([p], '2026-12-28')[0]!.expired).toEqual({ qty: 2, on: null, since: null, held: 2 });
  });

  it('never more than are left', () => {
    const p = bar({ stock: 2, batches: [{ on: '2026-12-01', qty: 5 }] });
    expect(expiredOnDay([p], '2026-12-30')[0]!.expired!.qty).toBe(2);
  });

  it('a product with no batches keeps what the server said', () => {
    const p = bar({ expired: { qty: 1, on: '2026-12-01', since: '2026-12-01' } });
    expect(expiredOnDay([p], '2026-12-30')[0]).toBe(p);
  });

  it('judges a size by its own batches', () => {
    const p = { ...jersey(), sizes: [{ id: 'm', option1: 'M', stock: 3, batches: [{ on: '2026-12-29', qty: 1 }] }] } as unknown as Product;
    expect(expiredOnDay([p], '2026-12-30')[0]!.sizes![0]!.expired).toEqual({ qty: 1, on: '2026-12-29', since: '2026-12-29' });
  });
});

describe('what the bill sends (FR-2, FR-5)', () => {
  it('a quick item goes as the quick line, with what was typed and the code', () => {
    const id = `${QUICK_PREFIX}one`;
    const quick = { name: 'Cricket ball (red)', gstRateBp: 1200, barcode: '8901234567890' };
    const sold = groupProductLines([{ product: { id, quick } }, { product: { id, quick } }], [35000, 35000]);
    expect(sold).toEqual([{ productId: QUICK_LINE_ID, qty: 2, paidMinor: 70000, quick }]);
  });

  it('two quick items stay two lines', () => {
    const a = { id: `${QUICK_PREFIX}a`, quick: { name: 'Grip tape', gstRateBp: 1800 } };
    const b = { id: `${QUICK_PREFIX}b`, quick: { name: 'Wrist band', gstRateBp: 1800 } };
    expect(groupProductLines([{ product: a }, { product: b }], [5000, 8000]).map((l) => l.quick?.name)).toEqual(['Grip tape', 'Wrist band']);
  });

  it('review C5 — only the pieces put on past 0 are counted by hand: 3 bats, 2 on the shelf, is 1 by hand', () => {
    const lines = [{ product: { id: 'bat' } }, { product: { id: 'bat' } }, { product: { id: 'bat', handCounted: true as const } }];
    expect(groupProductLines(lines, [120000, 120000, 120000])).toEqual([{ productId: 'bat', qty: 3, paidMinor: 360000, handCounted: 1 }]);
    const two = [...lines, { product: { id: 'bat', handCounted: true as const } }];
    expect(groupProductLines(two, [1, 1, 1, 1])[0]!.handCounted).toBe(2);
  });

  it('a row nobody counted by hand does not say so', () => {
    expect(groupProductLines([{ product: { id: 'bat' } }], [120000])[0]).not.toHaveProperty('handCounted');
  });
});

describe('review C4 — a scanned code as a quick item keeps it', () => {
  it('an EAN stays as it is', () => {
    expect(quickBarcode('8901234567893')).toBe('8901234567893');
  });
  it('a Code 39 space and a line break become _, and the ends are trimmed', () => {
    expect(quickBarcode(' CODE 39 A\n')).toBe('CODE_39_A');
    expect(quickBarcode('SKU\t77')).toBe('SKU_77');
  });
  it('a QR code’s long address is cut to 64', () => {
    const qr = `https://example.in/p?id=${'9'.repeat(80)}`;
    expect(quickBarcode(qr)).toBe(qr.slice(0, 64));
    expect(quickBarcode(qr)!.length).toBe(64);
  });
  it('nothing left of it: no quick item', () => {
    expect(quickBarcode('   ')).toBeNull();
    expect(quickBarcode('')).toBeNull();
  });
  it('only printable ASCII is kept: an emoji or a rupee sign becomes _', () => {
    expect(quickBarcode('₹99')).toBe('_99');
  });
});

describe('the quick item sheet’s boxes (validations)', () => {
  it('reads a name, a price in ₹ and pieces', () => {
    expect(readQuickItem('  Shin pads ', '450.50', '2')).toMatchObject({ trimmed: 'Shin pads', priceMinor: 45050, count: 2, nameWrong: false, priceWrong: false, piecesWrong: false });
  });

  it.each([
    ['', '100', '1', 'nameWrong'],
    ['a'.repeat(81), '100', '1', 'nameWrong'],
    ['Cap', '0', '1', 'priceWrong'],
    ['Cap', '12.345', '1', 'priceWrong'],
    ['Cap', 'abc', '1', 'priceWrong'],
    ['Cap', '100', '0', 'piecesWrong'],
    ['Cap', '100', '1000', 'piecesWrong'],
  ] as const)('%j / %j / %j is %s', (name, rupees, pieces, wrong) => {
    expect(readQuickItem(name, rupees, pieces)[wrong]).toBe(true);
  });

  it('80 letters and 999 pieces are allowed', () => {
    const r = readQuickItem('a'.repeat(80), '1', '999');
    expect([r.nameWrong, r.piecesWrong]).toEqual([false, false]);
  });

  it('never more pieces than the bill has room for', () => {
    expect(readQuickItem('Cap', '100', '5', 4)).toMatchObject({ piecesWrong: true, most: 4 });
  });
});

describe('what the owner reads (Needs checking, ledger)', () => {
  const say = { money: (m: number) => `₹${(m / 100).toFixed(2)}`, when: (iso: string) => iso };

  it('a piece counted by hand names the product, to count', () => {
    expect(flagWords({ code: 'hand_counted', detail: { items: [{ name: 'Kookaburra bat', qty: 2 }] } }, say)).toEqual({ key: 'hand_counted', names: ['Kookaburra bat'], values: { n: 2 }, count: { name: 'Kookaburra bat' } });
  });

  it('a quick item says its name, barcode and price', () => {
    const w = flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Cricket ball (red)', qty: 1, unitMinor: 35000, barcode: '8901234567890' }] } }, say);
    expect(w).toEqual({ key: 'unknown_product', names: [], values: { items: 'Cricket ball (red) (8901234567890, ₹350.00)', n: 1, known: '', knownCount: 0 } });
  });

  it('review S1, round 2 (N2) — every product that carries one of the codes is named, with its price', () => {
    const w = flagWords({ code: 'unknown_product', detail: { items: [
      { name: 'Sticker', qty: 1, unitMinor: 1000, barcode: '8904028500016', known: { name: 'SG Sunny Tonny bat', listMinor: 120000 } },
      { name: 'Tape', qty: 1, unitMinor: 500, barcode: 'KB-9', known: { name: 'Kookaburra Kahuna bat', listMinor: 1850000 } },
    ] } }, say);
    expect(w).toEqual({ key: 'unknown_product_known', names: [], values: {
      items: 'Sticker (8904028500016, ₹10.00); Tape (KB-9, ₹5.00)', n: 2, known: 'SG Sunny Tonny bat (₹1200.00); Kookaburra Kahuna bat (₹18500.00)', knownCount: 2,
    } });
  });

  it('review C4, S3, round 2 (N2) — a code cut to fit shows it was cut; an odd price or rate is said beside the rest, a known product too', () => {
    const cut = flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Shoe bag', qty: 1, unitMinor: 5000, barcode: 'https://x', odd: ['barcode_cut'] }] } }, say);
    expect(cut).toMatchObject({ key: 'unknown_product', values: { items: 'Shoe bag (https://x…, ₹50.00)' } });
    expect(cut).not.toHaveProperty('also');
    expect(flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Free sticker', qty: 1, unitMinor: 0, barcode: 'STK-1', odd: ['price'] }] } }, say)).toMatchObject({ key: 'unknown_product', also: ['unknown_product_odd_note'] });
    expect(flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Grip', qty: 1, unitMinor: 5000, odd: ['rate', 'no_barcode'] }] } }, say)).toMatchObject({ key: 'unknown_product', values: { items: 'Grip (—, ₹50.00)' }, also: ['unknown_product_odd_note'] });
    const both = flagWords({ code: 'unknown_product', detail: { items: [{ name: 'Sticker', qty: 1, unitMinor: 0, barcode: 'B1', odd: ['price'], known: { name: 'SG bat', listMinor: 120000 } }] } }, say);
    expect(both).toMatchObject({ key: 'unknown_product_known', values: { known: 'SG bat (₹1200.00)' }, also: ['unknown_product_odd_note'] });
  });

  it('review round 2 — sold before counts were marked, changed by hand since: "count unclear", with the product', () => {
    expect(flagWords({ code: 'late', detail: { countUnclear: true, unclear: [{ name: 'Nivia shin pads' }] } }, say)).toEqual({ key: 'late_count_unclear', names: ['Nivia shin pads'], count: { name: 'Nivia shin pads' } });
    expect(flagWords({ code: 'late', detail: { counted: [{ name: 'Ball' }], noneTaken: true, countUnclear: true, unclear: [{ name: 'Pads' }] } }, say)).toMatchObject({ key: 'late_counted_none', names: ['Ball', 'Pads'], also: ['late_count_unclear'] });
  });

  it('review C6 — a late bill after a count: the new words only where the server says it took nothing again', () => {
    const counted = [{ productId: 'p', name: 'Nivia football' }];
    expect(flagWords({ code: 'late', detail: { counted, noneTaken: true } }, say).key).toBe('late_counted_none');
    // A flag written before 0275, when the piece was taken again: its old words.
    expect(flagWords({ code: 'late', detail: { counted } }, say).key).toBe('late_counted');
  });

  it('review S2 — expired by the day the bill came, and sold just before a count: each names the product', () => {
    expect(flagWords({ code: 'expired_on_arrival', detail: { items: [{ name: 'Max Protein bar', qty: 2, on: '2026-12-31' }] } }, say)).toEqual({
      key: 'expired_on_arrival', names: ['Max Protein bar'], values: { n: 2, on: '2026-12-31' }, count: { name: 'Max Protein bar' },
    });
    expect(flagWords({ code: 'time_unproven', detail: { items: [{ name: 'Nivia football', qty: 1, countedAt: '2027-01-01T06:30:00.000Z' }] } }, say)).toMatchObject({
      key: 'time_unproven', names: ['Nivia football'], values: { n: 1 },
    });
  });

  it('a bill counted after its sale says it took nothing again', () => {
    expect(ledgerKindKey({ kind: 'sold', reason: 'offline_counted' })).toBe('soldCounted');
    expect(ledgerKindKey({ kind: 'sold', reason: 'offline_short' })).toBe('sold');
  });
});

describe('blind QA 2027-01-01 — GRW-804 round 3', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
  const flow = read('../appointments/new/PayFlow.tsx');
  const fn = (name: string) => {
    const at = flow.indexOf(`  const ${name} = (`);
    return flow.slice(at, flow.indexOf('\n  };\n', at));
  };

  it('F10 — Hindi says "1 बचा" for one piece and "2 बचे" for more, wherever a count is left', () => {
    const say = createTranslator({ locale: 'hi', messages: hi, namespace: 'payFlow' });
    expect(say('left', { n: 1 })).toBe('1 बचा');
    expect(say('left', { n: 2 })).toBe('2 बचे');
    expect(say('left', { n: 0 })).toBe('0 बचे');
    expect(say('size.cellLeft', { size: 'M', n: 1 })).toBe('M, 1 बचा');
    const products = createTranslator({ locale: 'hi', messages: hi, namespace: 'products' });
    expect(products('stock', { n: 1 })).toBe('1 बचा');
    expect(products('lowStock', { n: 1 })).toBe('1 बचा — कम');
  });

  it('F2 — a 21st bill is not held: the till says so in words, and leaving keeps the bill', () => {
    expect(fn('holdBill')).toMatch(/if \(heldBills\.length >= HELD_BILLS_MAX\) \{\s*felt\(BUZZ\.tooMany\);\s*setError\(t\('desk\.heldFull', \{ max: HELD_BILLS_MAX \}\)\);\s*return 'full';/);
    // Code review — only the 20 limit keeps the till: while a send is on its way Back leaves as before (the page holds the bill as it goes).
    expect(fn('leave')).toContain("lines.length > 0 && holdBill() === 'full') return;");
    expect(fn('holdBill')).toMatch(/if \(saving \|\| lines\.length === 0\) return 'no';/);
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'payFlow.desk' });
    expect(t('heldFull', { max: 20 })).toBe('You can hold 20 bills at most. Finish or remove one first.');
    expect(createTranslator({ locale: 'hi', messages: hi, namespace: 'payFlow.desk' })('heldFull', { max: 20 })).toContain('20');
  });

  it('F3 — Resume with a bill on the till asks first; a phone has a Hold beside Next', () => {
    expect(fn('askResume')).toMatch(/if \(lines\.length > 0\) return setSwapAsk\(id\);\s*takeHeldBill\(id\);/);
    expect(flow).toContain('className="pf-tray-hold" onClick={() => void holdBill()} disabled={saving !== null}');
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'payFlow.desk' });
    expect(t('heldSwapTitle')).toBe('Hold this bill and open the held one?');
  });

  it('Q2 — more than one held bill opens the list to pick from; one opens at once', () => {
    expect(fn('openHeld')).toMatch(/if \(heldBills\.length > 1\) setHeldListOpen\(true\);\s*else if \(heldBills\[0\]\) askResume\(heldBills\[0\]\.id\);/);
    expect(flow).toContain('onResume={askResume}');
  });

  it('F4 — a code of a product with none left, online, says "None left of …"', () => {
    expect(fn('addSaying')).toContain("if (did !== 'refused' || offlineNow || full || !counted) return;");
    expect(flow).toContain('onMoreProduct={addSaying}');
    expect(createTranslator({ locale: 'en', messages: en, namespace: 'payFlow.desk' })('noneLeftOf', { name: 'Team Cap' })).toBe('None left of Team Cap.');
  });

  it('code review 2 — a page of a session that ended empties the till store when held bills were kept with no copy', () => {
    expect(read('../components/KeepTillCopy.tsx')).toContain('if (hasCopy() || madeDeviceKey() || keptOpenHeld()) void endCopy();');
  });

  it('R1 — a held bill is named by its first row and how many OTHER rows: "Team Jersey ×2", not "+ 1 more"', () => {
    const line = (id: string, name: string, variantId?: string) => ({ serviceId: '', name, priceMinor: 59900, product: { id, ...(variantId ? { variantId } : {}) } });
    const jersey = line('jersey', 'Team Jersey');
    expect(heldFirst([jersey, jersey])).toEqual({ name: 'Team Jersey', qty: 2, more: 0 });
    expect(heldFirst([jersey])).toEqual({ name: 'Team Jersey', qty: 1, more: 0 });
    expect(heldFirst([jersey, jersey, line('cap', 'Team Cap'), line('cap', 'Team Cap'), line('jersey', 'Team Jersey L', 'l')])).toEqual({ name: 'Team Jersey', qty: 2, more: 2 });
    expect(heldFirst([])).toEqual({ name: '', qty: 0, more: 0 });
    const say = (locale: 'en' | 'hi') => createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'payFlow.desk' });
    expect(say('en')('heldOneLine', { name: 'Team Jersey', qty: 2 })).toBe('Team Jersey ×2');
    expect(say('hi')('heldOneLine', { name: 'Team Jersey', qty: 2 })).toBe('Team Jersey ×2');
    expect(say('en')('heldFirstItem', { name: 'Team Jersey ×2', more: 1 })).toBe('Team Jersey ×2 + 1 more');
    expect(flow).toContain("who: name ?? (first.more > 0 ? t('desk.heldFirstItem', { name: row, more: first.more }) : row),");
  });

  it('every new word is in English and in Hindi', () => {
    for (const k of ['heldOneLine', 'heldFull', 'pickHeld', 'heldClose', 'heldAt', 'discardHeldOf', 'heldFirstItem', 'heldSwapTitle', 'heldSwapBody', 'heldSwapYes', 'heldSwapNo', 'noneLeftOf']) {
      expect((en.payFlow.desk as Record<string, string>)[k], k).toBeTruthy();
      expect((hi.payFlow.desk as Record<string, string>)[k], k).toBeTruthy();
    }
  });
});
