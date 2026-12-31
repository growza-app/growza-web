import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { BillRows, lineKey, lineMinor, onePrice, type BillLine } from './BillCard';
import { joinRow, offersOnBill, priceRow, rowPiece, spread, worthMinor } from './row-price';
import { CouponRow } from './CouponRow';
import { groupProductLines } from '../../lib/till-sizes';

/**
 * Owner, 2026-12-29 — the price typed for a bill row is the price of ONE piece, at a shop, a salon and a kitchen.
 *
 * Seen at a shop's till: "School Belt Black" ₹150 × 2, the price tapped, 140 typed — the row read "₹70 × 2" and the
 * bill ₹140. The typed figure was taken as the row's total and spread over its pieces (the rule of 2026-10-14, which
 * this replaces). It is now what each piece costs: ₹140 × 2 = ₹280.
 *
 * The exception (review, 2026-12-29): a SERVICE row whose pieces do not all list at one price and cost one price now — a
 * booked Haircut at ₹300 with another at ₹500. "The price of one" is not one number there, so that row keeps the old
 * meaning: the figure is the row's total. A PRODUCT row never does: its figure is one piece's, whatever its pieces list at.
 *
 * The figures here are ones the keypad can give: whole rupees, 0 among them (`Keypad.tsx` — no decimal key, no leading zero).
 */
const here = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const flow = here('./PayFlow.tsx');
const card = here('./BillCard.tsx');
const pos = here('./PosBillRows.tsx');

const belt = (): BillLine => ({ serviceId: '', name: 'School Belt Black', priceMinor: 15000, product: { id: 'belt' } });
const pen = (): BillLine => ({ serviceId: '', name: 'Gel Pen', priceMinor: 1000, product: { id: 'pen' } });
const haircut = (): BillLine => ({ serviceId: 'cut', name: 'Haircut', priceMinor: 30000 });
const KEY = lineKey(belt());
const rowTotal = (lines: readonly BillLine[], key: string) => lines.filter((l) => !l.pkg && lineKey(l) === key).reduce((sum, l) => sum + lineMinor(l), 0);
/** `+` on a row, as the till does it: the new piece joins its row. */
const more = (lines: BillLine[], piece: BillLine) => [...lines, joinRow(lines, piece)];
/** `−` on a row, as `oneLess` does it: the row's last piece comes off. */
const less = (lines: BillLine[], key: string) => {
  const at = lines.map((l) => (l.pkg ? '' : lineKey(l))).lastIndexOf(key);
  return at < 0 ? lines : [...lines.slice(0, at), ...lines.slice(at + 1)];
};

describe('a price typed for a row is the price of one piece', () => {
  it('one piece: the typed figure is what it costs, as before', () => {
    const lines = priceRow([belt()], KEY, 14000);
    expect(lines.map(lineMinor)).toEqual([14000]);
    expect(rowTotal(lines, KEY)).toBe(14000);
  });

  it('two pieces at ₹150, 140 typed: ₹140 each, ₹280 the row — never ₹70 each', () => {
    const lines = priceRow([belt(), belt()], KEY, 14000);
    expect(lines.map(lineMinor)).toEqual([14000, 14000]);
    expect(rowTotal(lines, KEY)).toBe(28000);
    // The list price stays on each line, so the row still shows ₹300 struck through.
    expect(lines.map((l) => l.priceMinor)).toEqual([15000, 15000]);
  });

  it('only that row is priced; the rows beside it keep what they cost', () => {
    const lines = priceRow([belt(), pen(), belt(), haircut()], KEY, 14000);
    expect(lines.map(lineMinor)).toEqual([14000, 1000, 14000, 30000]);
    expect(lines[1]!.paidMinor).toBeUndefined();
    expect(lines[3]!.paidMinor).toBeUndefined();
  });

  it('a third piece after the price was typed costs the typed price: ₹420, not a total spread thinner', () => {
    const three = more(priceRow([belt(), belt()], KEY, 14000), belt());
    expect(three.map(lineMinor)).toEqual([14000, 14000, 14000]);
    expect(rowTotal(three, KEY)).toBe(42000);
  });

  it('a piece taken off after the price was typed leaves the rest at the typed price, and the next one joins at it', () => {
    const one = less(priceRow([belt(), belt()], KEY, 14000), KEY);
    expect(one.map(lineMinor)).toEqual([14000]);
    expect(more(one, belt()).map(lineMinor)).toEqual([14000, 14000]);
  });

  it('a row with no typed price is joined at the list price, and a piece never brings another row\'s price', () => {
    expect(joinRow([belt()], belt()).paidMinor).toBeUndefined();
    expect(joinRow([], { ...belt(), paidMinor: 14000 }).paidMinor).toBeUndefined();
    const priced = priceRow([belt(), pen()], KEY, 14000);
    expect(joinRow(priced, pen()).paidMinor).toBeUndefined();
  });

  it('never makes or loses a paisa: whatever whole-rupee figure is typed, the row is the count times it, each piece the same', () => {
    for (const rupees of [1, 7, 33, 47, 99, 140, 999, 9999999]) {
      for (const count of [1, 2, 3, 7]) {
        const lines = priceRow(Array.from({ length: count }, belt), KEY, rupees * 100);
        expect(lines.map(lineMinor)).toEqual(Array.from({ length: count }, () => rupees * 100));
        expect(rowTotal(lines, KEY)).toBe(count * rupees * 100);
      }
    }
    // And a list price that has paise keeps them: the keypad opens on ₹12.50, and Done with it untouched writes nothing.
    const sweet = (): BillLine => ({ serviceId: '', name: 'Toffee', priceMinor: 1250, product: { id: 'toffee' } });
    const two = [sweet(), sweet()];
    expect(rowPiece(two, lineKey(sweet()))).toMatchObject({ nowMinor: 1250, listMinor: 1250, perPiece: true });
    expect(priceRow(two, lineKey(sweet()), 1250)).toBe(two);
  });

  it('what is sent agrees with the row: the product goes with its count and count × the typed price', () => {
    const lines = priceRow([belt(), belt(), pen()], KEY, 14000);
    expect(groupProductLines(lines, lines.map(lineMinor))).toEqual([
      { productId: 'belt', qty: 2, paidMinor: 28000 },
      { productId: 'pen', qty: 1, paidMinor: 1000 },
    ]);
  });

  it('a salon\'s "Haircut × 2" and a kitchen\'s dish with add-ons follow the same rule', () => {
    const cuts = priceRow([haircut(), haircut()], 'cut', 25000);
    expect(cuts.map(lineMinor)).toEqual([25000, 25000]);
    expect(more(cuts, haircut()).map(lineMinor)).toEqual([25000, 25000, 25000]);
    const dish = (): BillLine => ({ serviceId: '', name: 'Paneer Roll + Cheese', priceMinor: 12000, product: { id: 'roll', addons: ['cheese'] } });
    const plain = (): BillLine => ({ serviceId: '', name: 'Paneer Roll', priceMinor: 10000, product: { id: 'roll' } });
    const rolls = priceRow([dish(), dish(), plain()], lineKey(dish()), 11000);
    // The same dish without the add-on is another row: it keeps its own price.
    expect(rolls.map(lineMinor)).toEqual([11000, 11000, 10000]);
  });

  it('a package row is as it was: the figure is the package price, and its legs are not priced one by one', () => {
    const pkg = { id: 'o1', key: 'o1#1', title: 'Bridal', priceMinor: 500000 };
    const legs: BillLine[] = [
      { serviceId: 'a', name: 'Facial', priceMinor: 200000, pkg },
      { serviceId: 'b', name: 'Makeup', priceMinor: 400000, pkg },
      haircut(),
    ];
    const lines = priceRow(legs, 'o1#1', 450000);
    expect(lines.map((l) => l.pkg?.priceMinor)).toEqual([450000, 450000, undefined]);
    expect(lines.every((l) => l.paidMinor === undefined)).toBe(true);
    // A single never joins a package's row, even one of the same service.
    expect(joinRow(lines, { serviceId: 'a', name: 'Facial', priceMinor: 200000 }).paidMinor).toBeUndefined();
  });

  it('a key that is on no row changes nothing', () => {
    const lines = [belt()];
    expect(priceRow(lines, 'p:nothing', 14000)).toBe(lines);
  });
});

describe('Done with the figure the keypad opened on changes nothing', () => {
  it('a row never priced: no line is rewritten, none gets a typed price', () => {
    const lines = [belt(), belt(), pen()];
    const after = priceRow(lines, KEY, 15000);
    expect(after).toBe(lines);
    expect(after.every((l) => l.paidMinor === undefined)).toBe(true);
  });

  it('a row already priced, a package, and a row of unlike pieces: the same', () => {
    const priced = priceRow([belt(), belt()], KEY, 14000);
    expect(priceRow(priced, KEY, 14000)).toBe(priced);
    const pkg = { id: 'o1', key: 'o1#1', title: 'Bridal', priceMinor: 500000 };
    const legs: BillLine[] = [{ serviceId: 'a', name: 'Facial', priceMinor: 200000, pkg }];
    expect(priceRow(legs, 'o1#1', 500000)).toBe(legs);
    const unlike: BillLine[] = [haircut(), { ...haircut(), priceMinor: 50000 }];
    expect(priceRow(unlike, 'cut', 80000)).toBe(unlike);
  });

  it('the till does not even clear a typed total for it', () => {
    expect(flow).toMatch(/const setRowPrice = \(key: string, minor: number\) => \{\s*(?:\/\/[^\n]*\n\s*)*if \(rowPiece\(lines, key\)\?\.nowMinor === minor\) return;\s*setLines\(\(prev\) => priceRow\(prev, key, minor\)\);\s*setOverride\(null\);\s*\};/);
  });
});

describe('a service row whose pieces are not all one price keeps the row total (the exception)', () => {
  // A booking: Haircut ₹300 with one stylist and Haircut ₹500 with another — one row, "Haircut × 2", ₹800.
  const booked = (): BillLine[] => [haircut(), { ...haircut(), priceMinor: 50000 }];

  it('the keypad opens on the row\'s total and its list total, and is not "the price of one"', () => {
    expect(rowPiece(booked(), 'cut')).toEqual({ name: 'Haircut', count: 2, perPiece: false, listMinor: 80000, nowMinor: 80000 });
  });

  it('Done on ₹800 untouched leaves ₹300 and ₹500 — never ₹500 and ₹500', () => {
    const lines = booked();
    expect(priceRow(lines, 'cut', 80000)).toBe(lines);
    expect(lines.map(lineMinor)).toEqual([30000, 50000]);
  });

  it('a typed figure is the row\'s total, shared by list price: 700 is ₹262.50 and ₹437.50', () => {
    const lines = priceRow(booked(), 'cut', 70000);
    expect(lines.map(lineMinor)).toEqual([26250, 43750]);
    expect(rowTotal(lines, 'cut')).toBe(70000);
    // 500 typed is ₹500 for the row, not ₹500 for each.
    expect(rowTotal(priceRow(booked(), 'cut', 50000), 'cut')).toBe(50000);
  });

  it('a booked ₹300 Haircut and one more from the tile after the menu went to ₹350: two prices, so the row total', () => {
    const lines = more([haircut()], { ...haircut(), priceMinor: 35000 });
    expect(lines.map(lineMinor)).toEqual([30000, 35000]);
    expect(rowPiece(lines, 'cut')).toMatchObject({ perPiece: false, listMinor: 65000, nowMinor: 65000 });
    expect(priceRow(lines, 'cut', 65000)).toBe(lines);
  });

  it('a piece that lists at another price never takes the row\'s typed price', () => {
    const priced = priceRow([haircut()], 'cut', 25000);
    expect(joinRow(priced, { ...haircut(), priceMinor: 35000 }).paidMinor).toBeUndefined();
    // The same piece does.
    expect(joinRow(priced, haircut()).paidMinor).toBe(25000);
  });

  it('`onePrice` is the test: one price now, and for a service one list price too', () => {
    expect(onePrice([belt(), belt()])).toBe(true);
    expect(onePrice([belt()])).toBe(true);
    expect(onePrice([{ ...belt(), paidMinor: 14000 }, { ...belt(), paidMinor: 14000 }])).toBe(true);
    expect(onePrice([{ ...belt(), paidMinor: 14000 }, belt()])).toBe(false);
    expect(onePrice([haircut(), { ...haircut(), priceMinor: 50000 }])).toBe(false);
    // A product's pieces are alike whatever each listed at: "₹100 × 2" is true of both.
    expect(onePrice([{ ...belt(), paidMinor: 10000 }, { ...belt(), priceMinor: 16000, paidMinor: 10000 }])).toBe(true);
    expect(onePrice([belt(), { ...belt(), priceMinor: 16000 }])).toBe(false);
    // Typed back to the list price is the list price.
    expect(onePrice([{ ...belt(), paidMinor: 15000 }, belt()])).toBe(true);
  });
});

describe('a product row is priced by the piece, whatever its pieces list at (review, 2026-12-29)', () => {
  // Held with two footballs at ₹899; the price went up to ₹949; one more added. Or a dish picked before its table's +10% area.
  const ball = (priceMinor = 89900): BillLine => ({ serviceId: '', name: 'Football', priceMinor, product: { id: 'ball' } });
  const BALL = lineKey(ball());
  const mixed = () => more([ball(), ball()], ball(94900));

  it('100 typed on ₹899 / ₹899 / ₹949 is ₹100 each, ₹300 the row — never ₹100 for all three', () => {
    expect(mixed().map(lineMinor)).toEqual([89900, 89900, 94900]);
    const lines = priceRow(mixed(), BALL, 10000);
    expect(lines.map(lineMinor)).toEqual([10000, 10000, 10000]);
    expect(rowTotal(lines, BALL)).toBe(30000);
    expect(groupProductLines(lines, lines.map(lineMinor))).toEqual([{ productId: 'ball', qty: 3, paidMinor: 30000 }]);
  });

  it('the keypad opens empty there (no one figure is the price of one), names the newest list price, and any figure typed is taken', () => {
    expect(rowPiece(mixed(), BALL)).toEqual({ name: 'Football', count: 3, perPiece: true, listMinor: 94900, nowMinor: null });
    // Even a figure one of the pieces has already: 899 typed is ₹899 for all three.
    expect(priceRow(mixed(), BALL, 89900).map(lineMinor)).toEqual([89900, 89900, 89900]);
    // Typed once, the row has one price: the keypad opens on it, and Done untouched writes nothing.
    const typed = priceRow(mixed(), BALL, 10000);
    expect(rowPiece(typed, BALL)).toEqual({ name: 'Football', count: 3, perPiece: true, listMinor: 94900, nowMinor: 10000 });
    expect(priceRow(typed, BALL, 10000)).toBe(typed);
  });

  it('a piece added to a row with a typed price joins at it, though the shelf price has moved; with none typed, at the shelf price', () => {
    const typed = priceRow([ball(), ball()], BALL, 10000);
    const three = more(typed, ball(94900));
    expect(three.map(lineMinor)).toEqual([10000, 10000, 10000]);
    expect(more(three, ball(94900)).map(lineMinor)).toEqual([10000, 10000, 10000, 10000]);
    expect(joinRow([ball(), ball()], ball(94900)).paidMinor).toBeUndefined();
    // A size of a product is another row, with its own price.
    expect(joinRow(typed, { ...ball(94900), product: { id: 'ball', variantId: 's5' } }).paidMinor).toBeUndefined();
  });

  it('a bill held under the old rule — three pens, 100 typed, 33.33 / 33.33 / 33.34 — comes back at ₹100 and changes only when a price is typed', () => {
    const PEN = lineKey(pen());
    const held: BillLine[] = [{ ...pen(), paidMinor: 3333 }, { ...pen(), paidMinor: 3333 }, { ...pen(), paidMinor: 3334 }];
    expect(rowTotal(held, PEN)).toBe(10000);
    expect(rowPiece(held, PEN)).toEqual({ name: 'Gel Pen', count: 3, perPiece: true, listMinor: 1000, nowMinor: null });
    // "+" adds a pen at its list price: no one price was typed for this row, so there is none to join at.
    const four = more(held, pen());
    expect(four.map(lineMinor)).toEqual([3333, 3333, 3334, 1000]);
    // 30 typed is ₹30 a pen.
    expect(priceRow(held, PEN, 3000).map(lineMinor)).toEqual([3000, 3000, 3000]);
  });
});

describe('what the keypad opens with', () => {
  it('one piece\'s price and one piece\'s list price, with how many pieces the row has', () => {
    expect(rowPiece([belt(), belt()], KEY)).toEqual({ name: 'School Belt Black', count: 2, perPiece: true, listMinor: 15000, nowMinor: 15000 });
    expect(rowPiece(priceRow([belt(), belt()], KEY, 14000), KEY)).toEqual({ name: 'School Belt Black', count: 2, perPiece: true, listMinor: 15000, nowMinor: 14000 });
    expect(rowPiece([belt()], KEY)).toEqual({ name: 'School Belt Black', count: 1, perPiece: true, listMinor: 15000, nowMinor: 15000 });
  });

  it('a package row: its price, once', () => {
    const pkg = { id: 'o1', key: 'o1#1', title: 'Bridal', priceMinor: 500000 };
    const legs: BillLine[] = [
      { serviceId: 'a', name: 'Facial', priceMinor: 200000, pkg },
      { serviceId: 'b', name: 'Makeup', priceMinor: 400000, pkg },
    ];
    expect(rowPiece(legs, 'o1#1')).toEqual({ name: 'Bridal', count: 1, perPiece: false, listMinor: 500000, nowMinor: 500000 });
  });

  it('nothing for a row that is not on the bill', () => {
    expect(rowPiece([belt()], 'p:nothing')).toBeNull();
  });
});

describe('the till uses the rule everywhere a row is priced or grows', () => {
  it('the keypad\'s figure goes to `priceRow`, and the old spread is nowhere in the till\'s own code', () => {
    expect(flow).toMatch(/setLines\(\(prev\) => priceRow\(prev, key, minor\)\);\s*setOverride\(null\);/);
    // (A package's legs still share the package price by `spread` — that is `baseAmounts`, not this.)
    expect(flow).not.toMatch(/spread\(at\.map\(\(i\) => prev\[i\]!\), minor\)/);
  });

  it('the keypad opens on what `rowPiece` says, and names its list price', () => {
    expect(flow).toMatch(/const row = rowPiece\(lines, key\);/);
    expect(flow).toMatch(/setKeypadFor\(\{ key, name: row\.name, list: row\.listMinor, one: row\.perPiece && row\.count > 1 \}\);\s*setKeypad\(row\.nowMinor === null \? '' : rupeesText\(row\.nowMinor\)\);/);
    expect((flow.match(/hint=\{keypadFor \? t\('listPrice', \{ amount: money\(keypadFor\.list\) \}\) : t\('billAddsUp', \{ amount: money\(listMinor\) \}\)\}/g) ?? []).length).toBe(2);
  });

  it('what is to pay is said once a coupon, an offer, points or GST moves it off the total (QA, 2026-12-29)', () => {
    // Jira GRW-801 (UI/UX) — as the Total, last, after the points and the GST: what is taken. It was "Total ₹100", "GST ₹5", "To pay ₹105".
    expect(flow).toMatch(/\{redeemRow\}\n\s+\{gstRow\}\n[\s\S]{0,400}?\{wideTotal\(dueMinor\)\}/);
    expect(flow).toMatch(/\{redeemRow\}\n\s+\{gstRow\}\n\s+\{dueLine\}/);
    expect(flow).not.toContain('pf-wide-due');
  });

  it('every way a piece goes on a row joins it at the row\'s typed price: a service, a product, a size, a dish with choices', () => {
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, joinRow\(prev, toLine\(s\)\)\]\);/);
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, joinRow\(prev, again\)\]\);/);
    // Jira GRW-804 (FR-2) — a piece counted by hand says so on its line; it still joins at the row's price.
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, joinRow\(prev, \{ serviceId: '', name: sizedName\(p, size\), priceMinor: sizePriceMinor\(p, size\), product: \{ id: p\.id, variantId: size\.id, \.\.\.\(handSize \? \{ handCounted: true as const \} : \{\}\) \} \}\)\]\);/);
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, joinRow\(prev, \{ serviceId: '', name: p\.name, priceMinor: Number\(p\.priceMinor \?\? 0\), product: \{ id: p\.id, \.\.\.\(handPlain \? \{ handCounted: true as const \} : \{\}\) \} \}\)\]\);/);
    // Jira GRW-804 (FR-5) — a quick item's pieces too.
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, \.\.\.Array\.from\(\{ length: item\.pieces \}, \(\) => joinRow\(prev, line\)\)\]\);/);
    expect(flow).toMatch(/setLines\(\(prev\) => \[\.\.\.prev, \.\.\.Array\.from\(\{ length: n \}, \(\) => joinRow\(prev, line\)\)\]\);/);
  });

  it('says "one" on every product row of two or more, and on a service row that is all one price, in both languages and in plain words', () => {
    expect((flow.match(/title=\{keypadFor \? t\(keypadFor\.one \? 'desk\.priceForOne' : 'desk\.priceFor', \{ name: keypadFor\.name \}\) : t\('keypadTitle'\)\}/g) ?? []).length).toBe(2);
    expect(card).toMatch(/aria-label=\{t\(r\.count > 1 && \(r\.even \|\| r\.first\.product\) \? 'desk\.priceForOne' : 'desk\.priceFor', \{ name: r\.name \}\)\}/);
    expect(pos).toMatch(/aria-label=\{t\(r\.count > 1 && \(r\.even \|\| r\.line\.product\) \? 'desk\.priceForOne' : 'desk\.priceFor', \{ name: r\.name \}\)\}/);
    expect(en.payFlow.desk.priceForOne).toBe('Price for one {name}');
    expect(hi.payFlow.desk.priceForOne).toBe('एक {name} की कीमत');
    // One piece reads as it always did.
    expect(en.payFlow.desk.priceFor).toBe('Price for {name}');
    expect(hi.payFlow.desk.priceFor).toBe('{name} की कीमत');
  });

  it('writes "₹140 × 2" under a row only when every piece is ₹140 — a row of unlike pieces shows its total alone', () => {
    expect(pos).toMatch(/if \(r\.count > 1 && r\.even\) metaParts\.push\(/);
    expect(card).toMatch(/same\.even = same\.even && onePrice\(\[same\.first, l\]\);/);
    expect(pos).toMatch(/same\.even = same\.even && onePrice\(\[same\.line, l\]\);/);
  });

  it('leaves the whole-bill total alone: "Change the total" is still one figure spread over the bill', () => {
    expect(flow).toMatch(/const totalMinor = override \?\? listMinor;/);
    expect(flow).toMatch(/const amounts = spread\(baseAmounts\.map\(\(priceMinor\) => \(\{ priceMinor \}\)\), totalMinor\);/);
  });
});

describe('what the bill came to before its discount is sent with it, so the order page can tell a typed price from a discount', () => {
  const sent = (lines: readonly BillLine[], totalMinor?: number) => {
    const base = lines.map(lineMinor);
    const amounts = spread(base.map((priceMinor) => ({ priceMinor })), totalMinor ?? base.reduce((n, m) => n + m, 0));
    return groupProductLines(lines, amounts, base);
  };
  const three = () => priceRow([belt(), belt(), belt()], KEY, 10000);

  it('100 typed on three belts: drawn at ₹300, charged ₹300; with 10% off, drawn at ₹300 and charged ₹270', () => {
    expect(sent(three())).toEqual([{ productId: 'belt', qty: 3, paidMinor: 30000, drawnMinor: 30000 }]);
    expect(sent(three(), 27000)).toEqual([{ productId: 'belt', qty: 3, paidMinor: 27000, drawnMinor: 30000 }]);
  });

  it('a total typed UP: the row stays at its price, and what was added is what was charged above it (QA, 2026-12-29)', () => {
    expect(sent(three(), 33000)).toEqual([{ productId: 'belt', qty: 3, paidMinor: 33000, drawnMinor: 30000 }]);
  });

  it('the till sends it on every bill it sends: paid now, sent to the Queue, offline, and more for an open order', () => {
    expect(flow.match(/withSellAnyway\(groupProductLines\(lines, amounts, baseAmounts\)/g)).toHaveLength(2);
    // Jira GRW-801 (BR-1) — and the offers are asked with it too: they are worked out on it, and the bill's discount after them.
    expect(flow).toContain('({ productId: p.productId, qty: p.qty, paidMinor: p.paidMinor, ...(p.drawnMinor !== undefined ? { drawnMinor: p.drawnMinor } : {}) })');
  });
});

/** QA, 2026-12-29 — the phone's bill said "Football × 3 ~~₹2,697~~ ₹300": that the typed price was for ONE was only in a hidden label. */
describe('the phone’s bill says what one piece costs, as the wide till’s row does', () => {
  const ball = (paidMinor?: number): BillLine => ({ serviceId: '', name: 'Football', priceMinor: 89900, product: { id: 'ball' }, ...(paidMinor === undefined ? {} : { paidMinor }) });
  const bill = (lines: BillLine[], locale: 'en' | 'hi' = 'en') => {
    const total = lines.reduce((n, l) => n + lineMinor(l), 0);
    const rows = createElement(BillRows, { lines, listMinor: total, totalMinor: total, onLess: () => {}, onPrice: () => {} });
    return renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === 'hi' ? hi : en, timeZone: 'Asia/Kolkata' } as never, rows)).replace(/<svg[\s\S]*?<\/svg>/g, '');
  };

  it.each(['en', 'hi'] as const)('three at ₹100 typed: "₹100 × 3" under the name (%s)', (locale) => {
    const html = bill(priceRow([ball(), ball(), ball()], 'p:ball', 10000), locale);
    expect(html).toContain('<span class="pf-bill-each">₹100 × 3</span>');
    expect(html).toMatch(/<s class="pf-bill-was">₹2,697<\/s>₹300</);
    // Said once: not "× 3" by the name as well.
    expect(html.match(/× 3/g)).toHaveLength(1);
  });

  it('one piece needs no "each"; pieces of different prices say only how many', () => {
    expect(bill([ball()])).not.toMatch(/pf-bill-each|×/);
    const uneven = bill([ball(10000), ball()]);
    expect(uneven).not.toContain('pf-bill-each');
    expect(uneven).toContain('<span class="pf-bill-times"> × 2</span>');
  });

  it('at 344px it wraps in its own column and never runs under the amount', () => {
    const css = here('../../styles/73-pay-flow.css');
    expect(css).toMatch(/\.pf-bill-line \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto auto;/);
    expect(css).toMatch(/\.pf-bill-name \{[^}]*overflow-wrap: anywhere;/);
    expect(css).toMatch(/\.pf-bill-each \{[^}]*display: block;/);
    expect(css.match(/\.pf-bill-each \{[^}]*\}/)![0]).not.toContain('nowrap');
  });
});

/** Review, 2026-12-29 — a 0 typed on the pad is ₹0. A bill it leaves at nothing is the owner's, with a reason (GRW-725), as the server has it. */
describe('a row typed down to ₹0', () => {
  const bridal = (): BillLine => ({ serviceId: 'cut', name: 'Haircut', priceMinor: 30000, pkg: { id: 'bridal', key: 'bridal#1', title: 'Bridal', priceMinor: 25000 } });
  const none = () => null;

  it('every piece is ₹0, one more joins at ₹0, and the rest of the bill stays', () => {
    const lines = more(priceRow([belt(), belt(), pen()], KEY, 0), belt());
    expect(rowTotal(lines, KEY)).toBe(0);
    expect(lines.map(lineMinor)).toEqual([0, 0, 1000, 0]);
  });

  it('what a bill is worth is its list prices, whatever was typed: a row, or a package, at ₹0 still is', () => {
    expect(worthMinor(priceRow([belt(), belt()], KEY, 0), none)).toBe(30000);
    const free = priceRow([bridal()], 'bridal#1', 0);
    expect(worthMinor(free, () => 25000)).toBe(25000);
    expect(worthMinor(free, none)).toBe(30000);
    expect(worthMinor([{ ...belt(), priceMinor: 0 }], none)).toBe(0);
  });

  it('the till asks for the owner and the reason by that worth, not by the typed prices; a round added to an order is not a whole bill', () => {
    expect(flow).toContain("const worth = addingTo ? listMinor : worthMinor(lines, (id) => Number(offers.find((o) => o.id === id)?.comboPriceMinor ?? 0) || null);");
    expect(flow).toContain('const freeBill = lines.length > 0 && isFreeBill(worth, afterOffersMinor);');
    expect(flow).toContain('freeBillBlock(worth, afterOffersMinor, isOwner, freeReason)');
  });

  /** Review, 2026-12-29 — 3 × ₹100 and a free one last, ₹100 off: 6667 × 3 is 20001, the free row was sent −1 and the bill could not be paid. */
  it('the rounding of a bill\'s discount goes to the last row with a price, never to a free one', () => {
    const at = (...prices: number[]) => prices.map((priceMinor) => ({ priceMinor }));
    expect(spread(at(10000, 10000, 10000, 0), 20000)).toEqual([6667, 6667, 6666, 0]);
    // Rounded the other way, the free row was charged a paisa.
    expect(spread(at(10000, 10000, 10000, 0, 0), 10000)).toEqual([3333, 3333, 3334, 0, 0]);
    expect(spread(at(0, 10000, 0), 9000)).toEqual([0, 9000, 0]);
    const sent = groupProductLines([belt(), pen()].concat(belt()), spread(at(10000, 0, 10000), 9999));
    expect(sent.map((p) => p.paidMinor)).toEqual([9999, 0]);
  });

  it('no row is ever below 0 and the shares are always the total, whatever the prices and the total', () => {
    for (const prices of [[10000, 10000, 10000, 0], [0, 0, 33333, 1, 0], Array<number>(9).fill(100), [1, 1, 1, 1, 0], [15000, 0, 15000, 1000]]) {
      const list = prices.reduce((n, p) => n + p, 0);
      for (let total = 0; total <= list; total += Math.max(1, Math.floor(list / 97))) {
        const shares = spread(prices.map((priceMinor) => ({ priceMinor })), total);
        expect(shares.reduce((n, m) => n + m, 0)).toBe(total);
        expect(Math.min(...shares)).toBeGreaterThanOrEqual(0);
        shares.forEach((m, i) => prices[i] === 0 && expect(m).toBe(0));
      }
    }
  });

  it('a bill of free rows only, with a total typed up: the last row takes it, as before', () => {
    expect(spread([{ priceMinor: 0 }, { priceMinor: 0 }], 5000)).toEqual([0, 5000]);
    expect(spread([], 0)).toEqual([]);
  });
});

/** Review, 2026-12-29 — a ₹300 bill with a coupon, the total typed UP to ₹400: the till asked with a discount of −₹100, was refused, and dropped the coupon with no word. */
describe('what the till asks about its offers', () => {
  const bill = [10000, 20000];
  it('a total typed up is a price, not a discount: none is sent, and the coupon is worked out on the ₹400 that is charged', () => {
    expect(offersOnBill(bill, 40000, true)).toEqual({ amounts: [13333, 26667], discountMinor: 0 });
    expect(offersOnBill(bill, 40000, false)).toEqual({ amounts: [13333, 26667], discountMinor: 0 });
  });
  it('a total typed down is a discount: a coupon is asked about at the prices before it, as it was', () => {
    expect(offersOnBill(bill, 27000, true)).toEqual({ amounts: bill, discountMinor: 3000 });
    expect(offersOnBill(bill, 27000, false)).toEqual({ amounts: [9000, 18000], discountMinor: 3000 });
    expect(offersOnBill(bill, 30000, true)).toEqual({ amounts: bill, discountMinor: 0 });
  });
  it('the till asks so', () => {
    const flow = readFileSync(resolve(__dirname, 'PayFlow.tsx'), 'utf8');
    expect(flow).toContain('const onBill = offersOnBill(baseAmounts, totalMinor, couponOn);');
    // QA, 2026-12-29 — the same question for the total it has and for a discount being typed.
    expect(flow).toContain('useBillOffers(offersHere ? offersAskAt(totalMinor) : null)');
    // Review of GRW-801 (#2) — or without the coupon: a total typed takes its place, and is worked back so.
    expect(flow).toContain('const offersAskAt = (atMinor: number, withCoupon = couponOn) => {');
    expect(flow).toContain('const at = offersOnBill(baseAmounts, atMinor, withCoupon);');
    expect(flow).toContain('const grouped = groupProductLines(lines, at.amounts, baseAmounts);');
    expect(flow).toContain('discountMinor: at.discountMinor,');
    // Below 0 it is refused. (A bill kept offline does record it so: Jira GRW-796.)
    expect(flow.slice(flow.indexOf('const offersAskAt = '), flow.indexOf('useBillOffers(offersHere'))).not.toContain('listMinor - totalMinor');
  });
});

/** QA, 2026-12-29 — BELT10 on the bill, then "Add discount" 10% or 5%: the discount showed for a moment and went, with no word. */
describe('a coupon and a discount: the till says which is kept, and why', () => {
  const row = (locale: 'en' | 'hi', kept: 'coupon' | 'same' | 'discount' | null) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale, messages: locale === 'en' ? en : hi, timeZone: 'Asia/Kolkata',
        children: createElement(CouponRow, { code: 'BELT10', coupon: { code: 'BELT10', name: 'BELT10', offMinor: 3000 }, refusal: null, kept, checking: false, disabled: false, onApply: () => {}, onRemove: () => {} }),
      }),
    );
  it('the coupon is larger, or as large, or the discount is larger: each in words, in English and Hindi', () => {
    expect(row('en', 'coupon')).toContain('The coupon is larger than the discount, so the coupon is kept.');
    expect(row('en', 'same')).toContain('The coupon and the discount are the same amount, so the coupon is kept.');
    expect(row('en', 'discount')).toContain('BELT10: the discount is larger, so it is kept');
    expect(row('hi', 'coupon')).toContain('कूपन छूट से ज़्यादा है, इसलिए कूपन रखा गया।');
    expect(row('hi', 'same')).toContain('कूपन और छूट बराबर हैं, इसलिए कूपन रखा गया।');
    expect(row('en', null)).not.toContain('so the coupon is kept');
  });
  it('the words stay after the discount is off the bill, until a coupon or a discount is given or taken off', () => {
    const flow = readFileSync(resolve(__dirname, 'PayFlow.tsx'), 'utf8');
    expect(flow).toContain("setCouponWon(billOffers.coupon.offMinor > onBill.discountMinor ? 'coupon' : 'same');");
    expect(flow).toContain("kept={couponLost ? 'discount' : (couponWon ?? billOffers.kept)}");
    expect(flow.match(/setCouponWon\(null\);/g)).toHaveLength(5);
    const pos = readFileSync(resolve(__dirname, '../../pos/PosClient.tsx'), 'utf8');
    expect(pos).toContain("kept={offers.kept === 'coupon' && offers.coupon?.offMinor === billOff.offMinor ? 'same' : offers.kept}");
  });
});
