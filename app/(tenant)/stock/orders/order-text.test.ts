import { describe, expect, it } from 'vitest';
import { waLink } from '../../inventory/buy-list';
import { lineText, orderQty, orderText, printPages } from './order-text';

const en = { heading: (n: number) => `Order ${n}`, size: (s: string) => `size ${s}`, note: (n: string) => `Note: ${n}` };
const hi = { heading: (n: number) => `ऑर्डर ${n}`, size: (s: string) => `साइज़ ${s}`, note: (n: string) => `नोट: ${n}` };
const head = { business: 'Striker Sports', branch: 'MG Road', date: '5 Dec 2026' };
const lines = [
  { name: 'Nike Dri-FIT shirt', sizeLabel: '30', qty: 10, priceMinor: 42_000 },
  { name: 'Bata ankle socks', sizeLabel: null, qty: 24, priceMinor: 5_500 },
];

describe('Jira GRW-778 — the order as a message', () => {
  it('AC-01 — "Order 1 … Nike Dri-FIT shirt · size 30 — 10", shop and branch first, the note last', () => {
    const text = orderText(head, { number: 1, note: 'Deliver before Saturday', lines }, en);
    expect(text).toBe(['Striker Sports · MG Road', 'Order 1 — 5 Dec 2026', '', 'Nike Dri-FIT shirt · size 30 — 10', 'Bata ankle socks — 24', '', 'Note: Deliver before Saturday'].join('\n'));
  });

  it('BR-05 — no price, ever: the expected price on a line never reaches the text', () => {
    const text = orderText(head, { number: 2, note: null, lines }, en);
    expect(text).not.toMatch(/₹|420|55/);
  });

  it('the wa.me link goes to the supplier’s phone with the text (AC-01: wa.me/919876543210)', () => {
    const link = waLink(orderText(head, { number: 1, note: null, lines }, en), '9876543210');
    expect(link.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(decodeURIComponent(link.split('?text=')[1]!)).toContain('Order 1');
  });

  it('a Hindi page writes the message in Hindi; product names stay as typed', () => {
    const text = orderText({ ...head, branch: null }, { number: 3, note: null, lines }, hi);
    expect(text.split('\n').slice(0, 4)).toEqual(['Striker Sports', 'ऑर्डर 3 — 5 Dec 2026', '', 'Nike Dri-FIT shirt · साइज़ 30 — 10']);
  });

  it('a line with no size has no size part', () => {
    expect(lineText({ name: 'SG ball', sizeLabel: null, qty: 6 }, en)).toBe('SG ball — 6');
  });
});

describe('FR-04 — print, 40 lines a page', () => {
  it('85 lines are three pages: 40, 40, 5', () => {
    expect(printPages(Array.from({ length: 85 }, (_, i) => i)).map((p) => p.length)).toEqual([40, 40, 5]);
    expect(printPages([1]).length).toBe(1);
  });
});

describe('Validations — quantity', () => {
  it('"Order at least 1": 0, a fraction or text is not a count', () => {
    expect(['0', '2.5', 'ten', '', '-3'].map(orderQty)).toEqual([null, null, null, null, null]);
    expect(['1', ' 24 ', '1000000'].map(orderQty)).toEqual([1, 24, 1_000_000]);
    expect(orderQty('1000001')).toBeNull();
  });
});
