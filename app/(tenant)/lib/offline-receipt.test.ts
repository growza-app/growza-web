import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asPrinted, rememberPrinted, gstAdjustments, gstByRate, receiptHeadOf, receiptItems, surePrinted } from './offline-receipt';
import { billTicket, type BillCopy, type BillData } from './print/ticket';
import { withChanges } from './till-copy';
import type { TillPack } from './tills';

/** Jira GRW-802 — the receipt a till prints with no internet is complete, and a second print says COPY. */
const figure = (minor: number) => (minor / 100).toFixed(2);
const words = { tax: (n: string, r: number, inc: boolean) => `${n} @${r}%${inc ? ' (incl.)' : ''}`, taxable: (r: number) => `Taxable @${r}%` };
const GSTIN_OF = (h: { gstin: string | null }) => h.gstin;
const HEAD = { name: 'Kapoor Garments', legalName: 'Kapoor Garments Private Limited', address: '14 Ajmal Khan Road, Karol Bagh, Delhi', phone: '+91 98100 08021', gstin: '07ABCDE1234F1Z2', collectsTax: true, fssai: null, footer: 'Thank you' };
const copy: BillCopy = {
  reprint: 'REPRINT', phone: (v) => `Ph: ${v}`, gstin: (v) => `GSTIN: ${v}`, fssai: (v) => v, name: (v) => `Name: ${v}`, date: (v) => v, cashier: (v) => v, billNo: (v) => `Bill No: ${v}`,
  token: (n) => `Token ${n}`, givenAs: (t) => `Given as ${t}`, colItem: 'Item', colQty: 'Qty', colPrice: 'Rate', colAmount: 'Amount', totalQty: (n) => `${n}`, subTotal: 'Sub Total', roundOff: 'RO', grandTotal: 'Grand Total', thanks: 'Thanks',
};
const text = (b: BillData) => billTicket(b, copy).lines.map((l) => ('text' in l ? l.text : 'left' in l ? `${l.left}|${l.right}` : 'name' in l ? `${l.name}|${l.qty}|${l.price}|${l.amount}` : ''));

describe('FR-1 · BR-5 — the head', () => {
  it('merge review #2 — GST rows follow the money copy’s registration, as the WhatsApp bill and gstShown do, not the paper', () => {
    // A copy written before 802: money rules, no paper. Registered: the receipt has its GST rows, as the WhatsApp bill.
    expect(receiptHeadOf(undefined, 'Kapoor Garments', true)).toEqual({ businessName: 'Kapoor Garments', collectsTax: true });
    // The paper and the money copy disagree: the money copy decides, for the paper and the screen alike.
    expect(receiptHeadOf({ ...HEAD, collectsTax: true }, 'x', false).collectsTax).toBe(false);
    expect(receiptHeadOf({ ...HEAD, collectsTax: false }, 'x', true).collectsTax).toBe(true);
    const flow = readFileSync(new URL('../appointments/new/PayFlow.tsx', import.meta.url), 'utf8');
    expect(flow).toContain("receiptHeadOf(head, session?.businessName ?? '', billOffers.registered)");
  });
  it('the business, its legal name, the branch’s address and phone, and its GSTIN', () => {
    expect(receiptHeadOf(HEAD, 'x', true)).toMatchObject({ businessName: 'Kapoor Garments', legalName: 'Kapoor Garments Private Limited', address: HEAD.address, phone: HEAD.phone, gstin: HEAD.gstin, collectsTax: true });
  });
  it('review #6 — a composition dealer prints its GSTIN, as its online bill does, and no GST lines', () => {
    const top = receiptHeadOf({ ...HEAD, collectsTax: false }, 'x', false);
    expect(top).toMatchObject({ gstin: GSTIN_OF(HEAD), collectsTax: false });
    expect(gstAdjustments({ collectsTax: top.collectsTax, lineGst: [{ rateBp: 500, taxableMinor: 76_095, taxMinor: 3_805 }], onTopMinor: 0, onTopLabel: 'GST' }, words, figure)).toEqual([]);
  });
  it('an unregistered business has no GSTIN to print (the till copy sends none)', () => {
    expect(receiptHeadOf({ ...HEAD, gstin: null, collectsTax: false }, 'x', false).gstin).toBeNull();
  });
  it('a copy from before 802 has no head: the business name alone, as before', () => {
    expect(receiptHeadOf(undefined, 'Kapoor Garments', false)).toEqual({ businessName: 'Kapoor Garments', collectsTax: false });
  });
  it('the copy keeps it, and a pack that does not send it keeps the one it had', () => {
    const pack = (paper?: typeof HEAD): TillPack => ({ version: '1', full: true, rows: 0, check: 0, products: [], removed: [], ...(paper ? { paper } : {}) });
    const had = withChanges(null, pack(HEAD), 'b', 1)!;
    expect(had.paper).toEqual(HEAD);
    expect(withChanges(had, { ...pack(), full: false }, 'b', 2)!.paper).toEqual(HEAD);
  });
});

describe('AC-1 — two sizes of one shirt, each on its own line', () => {
  it('the size under the name, the HSN beside it', () => {
    const items = receiptItems([
      { name: 'Linen shirt', size: 'M', hsn: '6205', qty: 1, eachMinor: 79_900, amountMinor: 79_900 },
      { name: 'Linen shirt', size: 'L', hsn: '6205', qty: 2, eachMinor: 79_900, amountMinor: 159_800 },
    ], figure);
    expect(items).toEqual([
      { name: 'Linen shirt', qty: 1, hsn: '6205', price: '799.00', amount: '799.00', options: ['M'] },
      { name: 'Linen shirt', qty: 2, hsn: '6205', price: '799.00', amount: '1598.00', options: ['L'] },
    ]);
  });
});

describe('FR-1 — GST by rate', () => {
  const lineGst = [{ rateBp: 500, taxableMinor: 76_095, taxMinor: 3_805 }, { rateBp: 1200, taxableMinor: 44_643, taxMinor: 5_357 }, { rateBp: 500, taxableMinor: 76_095, taxMinor: 3_805 }, { rateBp: null, taxableMinor: 1_000, taxMinor: 0 }];
  it('put together by rate, lowest first; a line with none is not GST', () => {
    expect(gstByRate(lineGst)).toEqual([{ rateBp: 500, taxableMinor: 152_190, taxMinor: 7_610 }, { rateBp: 1200, taxableMinor: 44_643, taxMinor: 5_357 }]);
  });
  it('inside the price: the taxable amount, then CGST and SGST half each, the odd paisa on SGST, marked incl.', () => {
    const out = gstAdjustments({ collectsTax: true, lineGst, onTopMinor: 0, onTopLabel: 'GST added on top' }, words, figure);
    expect(out).toEqual([
      { label: 'Taxable @5%', amount: '1521.90' }, { label: 'CGST @2.5% (incl.)', amount: '38.05' }, { label: 'SGST @2.5% (incl.)', amount: '38.05' },
      { label: 'Taxable @12%', amount: '446.43' }, { label: 'CGST @6% (incl.)', amount: '26.78' }, { label: 'SGST @6% (incl.)', amount: '26.79' },
    ]);
  });
  it('on top: the lines add up to what was paid over the prices', () => {
    const out = gstAdjustments({ collectsTax: true, lineGst: [{ rateBp: 1800, taxableMinor: 100_000, taxMinor: 18_000 }], onTopMinor: 18_000, onTopLabel: 'GST added on top' }, words, figure);
    expect(out).toEqual([{ label: 'CGST @9%', amount: '90.00' }, { label: 'SGST @9%', amount: '90.00' }]);
  });
  it('lines that would not add up: the one line of what was paid, as before', () => {
    expect(gstAdjustments({ collectsTax: true, lineGst: [{ rateBp: 1800, taxableMinor: 100_000, taxMinor: 17_999 }], onTopMinor: 18_000, onTopLabel: 'GST added on top' }, words, figure)).toEqual([{ label: 'GST added on top', amount: '180.00' }]);
  });
  it('BR-5 — no GSTIN: no GST lines', () => {
    expect(gstAdjustments({ collectsTax: false, lineGst, onTopMinor: 0, onTopLabel: 'GST' }, words, figure)).toEqual([]);
  });
});

describe('FR-2 · FR-8 — the paper', () => {
  const bill: BillData = {
    ...receiptHeadOf(HEAD, '', true), docTitle: 'Receipt', customerName: 'Meera', when: '30/12/26 15:05', orderLabel: null, cashier: 'Ritu', number: null, tokenNo: null, offlineToken: 'A05',
    numberLater: 'Receipt. Your GST bill number follows.', items: receiptItems([{ name: 'Linen shirt', size: 'M', hsn: '6205', qty: 1, eachMinor: 79_900, amountMinor: 79_900 }], figure),
    totalQty: 1, subTotal: '799.00', adjustments: [], roundOff: null, grandTotal: '₹799.00', paidBy: 'Paid by Cash',
  };
  it('says Receipt and that the number follows; never Tax invoice, never a bill number', () => {
    const lines = text(bill);
    expect(lines).toContain('Receipt');
    expect(lines).toContain('Receipt. Your GST bill number follows.');
    expect(lines).toContain('GSTIN: 07ABCDE1234F1Z2');
    expect(lines).toContain('14 Ajmal Khan Road, Karol Bagh, Delhi');
    expect(lines).toContain('  M');
    expect(lines.join('\n')).not.toMatch(/Tax invoice|Bill No:/);
  });
  it('the final bill of a renumbered one says the token the till printed', () => {
    expect(text({ ...bill, offlineToken: 'A07', givenAs: 'A05' })).toContain('Given as A05');
  });

  describe('FR-7 — printed again on this device it says COPY', () => {
    beforeEach(() => {
      const store = new Map<string, string>();
      vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
    });
    it('the first print is the receipt; once it has printed, the next ones are copies', () => {
      expect(asPrinted(bill, 'COPY').reprint).toBeFalsy();
      rememberPrinted(bill);
      const again = asPrinted(bill, 'COPY');
      expect(text(again)[0]).toBe('** COPY **');
      expect(asPrinted(bill, 'COPY').reprint).toBe(true);
    });
    it('review #2 — a print that never came out is not remembered: the next one is still the guest’s receipt', () => {
      asPrinted(bill, 'COPY');
      asPrinted(bill, 'COPY');
      expect(asPrinted(bill, 'COPY').reprint).toBeFalsy();
    });
    it('the printer is told when the paper came out, never before', () => {
      const printer = readFileSync(new URL('../components/TicketPrinter.tsx', import.meta.url), 'utf8');
      expect(printer).toContain('printed: () => rememberPrinted(data)');
    });
    it('blind QA — only a printer that says it printed is believed; the print dialog cannot say, so the till asks "Did it print?"', () => {
      // window.print() hands back the same whether it printed, was cancelled or was blocked; afterprint fires for all three.
      expect(surePrinted('printed')).toBe(true);
      expect(surePrinted('dialog')).toBe(false);
      const printer = readFileSync(new URL('../components/TicketPrinter.tsx', import.meta.url), 'utf8');
      expect(printer).toMatch(/const outcome = await printTicket\(j\.ticket, j\.settings \?\? current, j\.copies\);\s*if \(j\.printed\) \{\s*if \(surePrinted\(outcome\)\) j\.printed\(\);\s*else unsure\.push\(j\);/);
      // Yes remembers it (the next print says COPY); No leaves it the guest's receipt, with Print again.
      expect(printer).toContain('yes: () => {\n                for (const j of unsure) j.printed?.();');
      expect(printer).toMatch(/s\.state === 'ask'[\s\S]*t\('askPrinted'\)[\s\S]*onClick=\{s\.yes\}[\s\S]*onClick=\{s\.no\}/);
      const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8')).print;
      const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8')).print;
      expect([en.askPrinted, en.yesPrinted, en.noPrinted, en.notPrinted]).toEqual(['Did it print?', 'Yes', 'No', 'Not printed.']);
      expect([hi.askPrinted, hi.yesPrinted, hi.noPrinted, hi.notPrinted]).toEqual(['क्या यह छपा?', 'हाँ', 'नहीं', 'नहीं छपा।']);
      // 44px, as every button of the till.
      const css = readFileSync(new URL('../styles/99-thermal-print.css', import.meta.url), 'utf8');
      expect(css).toMatch(/\.tp-retry \{\s*min-height: 2\.75rem;/);
    });
    it('another bill is its own first print; nothing of the guest is kept', () => {
      rememberPrinted(bill);
      expect(asPrinted({ ...bill, offlineToken: 'A06' }, 'COPY').reprint).toBeFalsy();
      expect(localStorage.getItem('growza.offlineReceiptsPrinted')).not.toMatch(/Meera|799/);
    });
  });
});

describe('UX — the story’s words, English and Hindi', () => {
  const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
  const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));
  it('word for word', () => {
    expect([en, hi].map((m) => [m.payFlow.offline.numberLater, m.payFlow.offline.numberNotReady])).toEqual([
      ['Receipt. Your GST bill number follows.', 'The bill is saved. Its number is not ready yet.'],
      ['रसीद। GST बिल नंबर बाद में मिलेगा।', 'बिल सेव है। नंबर अभी तैयार नहीं है।'],
    ]);
  });
  it('review #7 — no GST details: the paid screen says what to do, not "not ready" for ever', () => {
    expect(en.payFlow.offline.numberNeedsDetails).toMatch(/GST details are not filled in\. Fill them in under Settings/);
    expect(hi.payFlow.offline.numberNeedsDetails).toContain('सेटिंग्स में भरें');
    const flow = readFileSync(new URL('../appointments/new/PayFlow.tsx', import.meta.url), 'utf8');
    expect(flow).toContain("t(r.billNoMissing === 'not_configured' ? 'offline.numberNeedsDetails' : 'offline.numberNotReady')");
  });
});
