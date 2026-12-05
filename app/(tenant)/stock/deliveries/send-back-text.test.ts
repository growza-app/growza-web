import { describe, expect, it } from 'vitest';
import { waLink } from '../../inventory/buy-list';
import { checkSendBack, sendBackLimit, sendBackQty, sendBackText } from './send-back-text';

/** Jira GRW-781 — the send-back's words and limits, without a browser. */
const en = { sentBack: 'Sent back', bill: (b: string) => `Bill ${b}`, size: (s: string) => `size ${s}`, reason: 'damaged' };
const hi = { sentBack: 'वापस भेजा', bill: (b: string) => `बिल ${b}`, size: (s: string) => `साइज़ ${s}`, reason: 'खराब' };
const shirt32 = { name: 'Nike Dri-FIT shirt', sizeLabel: '32', qty: 2 };

describe('sendBackText — the WhatsApp message (Scope)', () => {
  it('one line: "Sent back: 2 × Nike Dri-FIT shirt size 32 — damaged", with the bill when there is one', () => {
    expect(sendBackText({ billNo: null, lines: [shirt32] }, en)).toBe('Sent back: 2 × Nike Dri-FIT shirt size 32 — damaged');
    expect(sendBackText({ billNo: 'ST-4471', lines: [shirt32] }, en)).toBe('Sent back (Bill ST-4471): 2 × Nike Dri-FIT shirt size 32 — damaged');
  });

  it('several lines: one each, the reason once; a product with no sizes says no size; no price anywhere', () => {
    const text = sendBackText({ billNo: 'ST-4471', lines: [shirt32, { name: 'SG Test cricket ball', sizeLabel: null, qty: 1 }] }, en);
    expect(text).toBe('Sent back (Bill ST-4471):\n2 × Nike Dri-FIT shirt size 32\n1 × SG Test cricket ball\n— damaged');
    expect(text).not.toMatch(/₹/);
  });

  it('Hindi words, and the wa.me link goes to the supplier’s phone', () => {
    const text = sendBackText({ billNo: null, lines: [shirt32] }, hi);
    expect(text).toBe('वापस भेजा: 2 × Nike Dri-FIT shirt साइज़ 32 — खराब');
    expect(waLink(text, '9876543210').startsWith('https://wa.me/919876543210?text=')).toBe(true);
  });
});

describe('the sheet’s limits (FR-02 · BR-01)', () => {
  const line = { id: 'l32', qty: 6, sentBack: 2, stock: 4 };
  it('up to what came less what already went back; blank is 0; not a number is refused', () => {
    expect(sendBackLimit(line)).toBe(4);
    expect(sendBackLimit({ qty: 3 })).toBe(3);
    expect(sendBackQty('')).toBe(0);
    expect(sendBackQty(' 2 ')).toBe(2);
    expect(sendBackQty('1.5')).toBeNull();
    expect(sendBackQty('-1')).toBeNull();
  });

  it('AC-02: 5 more of 6 with 2 gone is refused with the limit 4', () => {
    expect(checkSendBack([line], { l32: '5' })).toEqual({ ok: false, problem: 'over_brought', lineId: 'l32', limit: 4 });
  });

  it('more than is on the shelf: "Only 1 on the shelf"', () => {
    expect(checkSendBack([{ ...line, stock: 1 }], { l32: '2' })).toEqual({ ok: false, problem: 'over_shelf', lineId: 'l32', onShelf: 1 });
  });

  it('nothing typed: "Choose what goes back"; typed: the lines with a count', () => {
    expect(checkSendBack([line], {})).toEqual({ ok: false, problem: 'nothing_chosen' });
    expect(checkSendBack([line, { id: 'l30', qty: 4, sentBack: 0, stock: 1 }], { l32: '2', l30: '' })).toEqual({ ok: true, lines: [{ lineId: 'l32', qty: 2 }] });
  });
});
