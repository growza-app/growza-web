import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatStructuredWhatsappText, parseReceiptCard, receiptRows, splitSized, type ReceiptCopy, type ReceiptInput } from './receipt-text';
import { returnLineText, type ReturnLine } from './return-line';

/**
 * Owner, 2026-12-01 — a shop's WhatsApp bill: the bill's own number, the size in bold, the price of one when there are
 * several, "You saved" for a discount, and the owner's return and exchange line above the thank-you.
 */
const copy: ReceiptCopy = {
  title: 'Payment receipt',
  thanks: 'Thank you for visiting us today.',
  services: 'Services',
  products: 'Products',
  token: (n) => `Token ${n}`,
  billNo: (no) => `Bill ${no}`,
  stylist: (name) => `Stylist: ${name}`,
  packageName: (title) => `${title} (package)`,
  separately: (was, saved) => `Separately ${was} · You save ${saved}`,
  total: (amount) => `Total paid: ${amount}`,
  discount: (amount, pct) => `Discount${pct ? ` (${pct}%)` : ''}: −${amount}`,
  saved: (amount) => `You saved ${amount}`,
  paidBy: (mode) => `Paid by ${mode}`,
  seeYou: 'See you again soon!',
};
const money = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;

const shop: ReceiptInput = {
  businessName: 'Striker Sports House',
  branchName: null,
  when: '1 Dec 2026, 6:42 pm',
  tokenNo: null,
  stylist: null,
  singles: [],
  pkg: null,
  products: [
    { name: 'Badminton Shoes', size: '8', amountMinor: 199900 },
    { name: 'Grip Tape', amountMinor: 4000 },
    { name: 'Grip Tape', amountMinor: 4000 },
    { name: 'Grip Tape', amountMinor: 4000 },
    { name: 'Badminton Shoes', size: '9', amountMinor: 199900 },
    { name: 'Badminton Shoes', size: '8', amountMinor: 199900 },
  ],
  totalMinor: 588890,
  adjustMinor: -15810,
  discountPct: 3,
  paidBy: 'UPI',
  billNo: 'SSH/2026-27/0042',
  returnLine: 'Exchange within 7 days with this bill',
};

const text = formatStructuredWhatsappText(receiptRows(shop, copy, money));

describe('the bill names its own number', () => {
  it('beside the title, in bold', () => {
    expect(text).toContain('🧾 Payment receipt · *Bill SSH/2026-27/0042*');
    expect(parseReceiptCard(receiptRows(shop, copy, money)).billLabel).toBe('Bill SSH/2026-27/0042');
  });
  it('and says nothing of a number when the bill has none', () => {
    const none = formatStructuredWhatsappText(receiptRows({ ...shop, billNo: null }, copy, money));
    expect(none).not.toContain('Bill ');
    expect(none).toContain('🧾 Payment receipt\n');
  });
});

describe('a size and the price of one', () => {
  it('prints the size in bold, keeps sizes apart, and gives the price of one when there are several', () => {
    expect(text).toContain('Badminton Shoes *8* × 2 @ ₹1,999 — *₹3,998*');
    expect(text).toContain('Badminton Shoes *9* — *₹1,999*');
    expect(text).toContain('Grip Tape × 3 @ ₹40 — *₹120*');
  });
  it('never prints a price of one that is not true: an uneven split shows the count alone', () => {
    const uneven = formatStructuredWhatsappText(
      receiptRows({ ...shop, products: [{ name: 'Cap', amountMinor: 30000 }, { name: 'Cap', amountMinor: 29900 }] }, copy, money),
    );
    expect(uneven).toContain('Cap × 2 — *₹599*');
  });
  it('reads a bold size as part of its line, not as the total', () => {
    const card = parseReceiptCard(receiptRows(shop, copy, money));
    expect(card.items.find((i) => i.size === '8')).toMatchObject({ name: 'Badminton Shoes', qty: 2, each: '₹1,999', amount: '₹3,998' });
    expect(card.totalAmount).toBe('₹5,888.9');
  });
  it('takes a size out of a till line only when the till says it is one', () => {
    expect(splitSized('Badminton Shoes (8)', true)).toEqual({ name: 'Badminton Shoes', size: '8' });
    expect(splitSized('Court Shoes (8 / Blue)', true)).toEqual({ name: 'Court Shoes', size: '8 / Blue' });
    expect(splitSized('Feather Shuttlecocks (tube of 10)', false)).toEqual({ name: 'Feather Shuttlecocks (tube of 10)', size: null });
  });
});

describe('a discount is money saved', () => {
  it('says "You saved" under the total', () => {
    expect(text).toContain('Discount (3%): −₹158.1');
    expect(text).toContain('🎉 You saved ₹158.1');
  });
});

describe('the owner’s return and exchange line', () => {
  it('sits above the thank-you, and only when the owner has one', () => {
    expect(text).toMatch(/↩️ Exchange within 7 days with this bill\n🙏 Thank you/);
    expect(formatStructuredWhatsappText(receiptRows({ ...shop, returnLine: null }, copy, money))).not.toContain('↩️');
  });
  it('is written from the choice, not stored as words, and prints nothing for a choice missing its part', () => {
    const words = (key: string, days: number) => `${key}:${days}`;
    const cases: Array<[ReturnLine | null, string | null]> = [
      [null, null],
      [{ kind: 'off' }, null],
      [{ kind: 'exchange', days: 7 }, 'exchange:7'],
      [{ kind: 'exchange_return', days: 30 }, 'exchange_return:30'],
      [{ kind: 'exchange', days: 0 }, null],
      [{ kind: 'exchange', days: 91 }, null],
      [{ kind: 'none' }, 'none:0'],
      [{ kind: 'own', text: '  Sale items: no exchange  ' }, 'Sale items: no exchange'],
      [{ kind: 'own', text: '   ' }, null],
    ];
    for (const [rl, want] of cases) expect(returnLineText(rl, words), JSON.stringify(rl)).toBe(want);
  });
  it('has its words in English and Hindi', () => {
    for (const lang of ['en', 'hi']) {
      const nv = JSON.parse(readFileSync(new URL(`../../../messages/${lang}.json`, import.meta.url), 'utf8')).newVisit;
      for (const k of ['receiptBillNo', 'returnLineExchange', 'returnLineExchangeReturn', 'returnLineNone']) expect(nv[k], `${lang} ${k}`).toBeTruthy();
    }
  });
});

describe('the till asks for the number before it prints the same bill', () => {
  const pay = readFileSync(new URL('../appointments/new/PayFlow.tsx', import.meta.url), 'utf8');
  const pos = readFileSync(new URL('../pos/PosClient.tsx', import.meta.url), 'utf8');
  it('on the pay screen and in the queue', () => {
    expect(pay.indexOf('await billFactsWithin(result.appointmentId, { issue: countedShelf }, ANSWER_LIMIT_MS)')).toBeGreaterThan(-1);
    expect(pay.indexOf('await billFactsWithin(result.appointmentId, { issue: countedShelf }, ANSWER_LIMIT_MS)')).toBeLessThan(pay.indexOf('printer.autoBill(result.appointmentId)'));
    expect(pos.indexOf('await billNumberWithin(tk.id, { issue: countedShelf }, ANSWER_LIMIT_MS)')).toBeGreaterThan(-1);
    expect(pos.indexOf('await billNumberWithin(tk.id, { issue: countedShelf }, ANSWER_LIMIT_MS)')).toBeLessThan(pos.indexOf('printer.autoBill(tk.id)'));
  });
});

describe('the printed bill says the same', () => {
  const ticket = readFileSync(new URL('./print/ticket.ts', import.meta.url), 'utf8');
  const fromApi = readFileSync(new URL('./print/from-api.ts', import.meta.url), 'utf8');
  const form = readFileSync(new URL('../settings/gst/GstForm.tsx', import.meta.url), 'utf8');
  it('from the line the document was issued with, above the owner’s note', () => {
    expect(fromApi).toContain('returnLine: words.returnLine?.(doc.supplier.returnLine) ?? null,');
    expect(ticket.indexOf('if (bill.returnLine)')).toBeLessThan(ticket.indexOf('if (bill.footer)'));
  });
  it('is set by the owner only where goods are sold off a counted shelf, and sent whole', () => {
    expect(form).toContain('const sellsGoods = useAreas().stock;');
    expect(form).toContain('...(sellsGoods ? { returnLine } : {}),');
  });
});

describe('the WhatsApp bill never sets a printed bill aside (restaurant suite, spec 32)', () => {
  const src = readFileSync(new URL('./bill-number.ts', import.meta.url), 'utf8');
  it('reads the number a bill already has before it issues one', () => {
    expect(src.indexOf('api.documentPreview(visitKey)')).toBeGreaterThan(-1);
    expect(src.indexOf('api.documentPreview(visitKey)')).toBeLessThan(src.indexOf('api.issueDocument(visitKey)'));
    expect(src).toContain('if (existing.issued?.number) return { number: existing.issued.number, taxInside, known };');
  });
});

describe('a kitchen keeps its returns as they were', () => {
  const src = readFileSync(new URL('./bill-number.ts', import.meta.url), 'utf8');
  it('issues a number only where stock is counted; elsewhere it names one only a printed bill already has', () => {
    expect(src).toMatch(/if \(existing\.issued\?\.number\) return \{ number: existing\.issued\.number, taxInside, known \};\s*\/\/[\s\S]*?if \(!opts\.issue\) return \{ number: null, taxInside, known \};/);
    for (const file of ['../appointments/new/PayFlow.tsx', '../pos/PosClient.tsx']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain('const countedShelf = billGoesByNumber(areas);');
    }
  });
});

describe('a shop’s bill goes by its bill number, never a token (owner, 2026-12-02)', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('only a shop — stock counted, no bookings — drops the token', async () => {
    const { billGoesByNumber } = await import('./bill-number');
    expect(billGoesByNumber({ stock: true, bookings: false })).toBe(true); // a shop
    expect(billGoesByNumber({ stock: false, bookings: false })).toBe(false); // a restaurant
    expect(billGoesByNumber({ stock: true, bookings: true })).toBe(false); // a salon that sells products
    expect(billGoesByNumber({ stock: false, bookings: true })).toBe(false); // a salon
  });
  it('the WhatsApp bill and its picture carry no token when none is given', () => {
    const out = formatStructuredWhatsappText(receiptRows(shop, copy, money));
    expect(out).toContain('*Bill SSH/2026-27/0042*');
    expect(out).not.toMatch(/Token/);
    expect(parseReceiptCard(receiptRows(shop, copy, money)).tokenLabel).toBeNull();
    // A kitchen's bill still carries its token, beside the same words.
    const kitchen = formatStructuredWhatsappText(receiptRows({ ...shop, tokenNo: 12, billNo: null }, copy, money));
    expect(kitchen).toMatch(/Token #12/);
  });
  it('drops the token only from a shop’s bill that has its own number', async () => {
    const { tokenOnBill } = await import('./bill-number');
    expect(tokenOnBill(true, 'SSH/2026-27/0042', 12)).toBeNull(); // a shop, numbered
    expect(tokenOnBill(true, null, 12)).toBe(12); // a shop whose number could not be had: the token stays
    expect(tokenOnBill(false, 'RST/2026-27/0009', 12)).toBe(12); // a kitchen's printed bill keeps its token
    expect(tokenOnBill(false, null, 12)).toBe(12);
  });
});
