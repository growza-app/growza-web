import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sortMenu } from '../../lib/menu-sort';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const flow = read('PayFlow.tsx');
const client = read('NewBookingClient.tsx');
const stock = read('../../products/StockPanel.tsx');

describe('release review, 2026-10-16 — the till', () => {
  it('a different token or booking is a different bill: PayFlow is keyed on what it is for', () => {
    expect(client).toMatch(/const billKey = billKeyOf\(searchParams\);/);
    // Not the resolved token: paying refreshes the route, the token is gone, and a key built from it remounts the Paid screen away.
    expect(client).not.toMatch(/const billKey = token\?\./);
    // Round 4 of GRW-805 (Q1) — a third: the till opened for products between 861 and 1100px.
    expect((client.match(/<PayFlow key=\{billKey\}/g) ?? []).length).toBe(3);
  });
  it('Next customer drops the paid bill\'s address even though the refresh already cleared the token', () => {
    const next = flow.slice(flow.indexOf('const nextCustomer = () => {'), flow.indexOf('A sale needs somebody'));
    expect(next).toMatch(/if \(token \|\| tokenGone \|\| visit \|\| visitGone\) router\.replace\(nextCustomerHref\(\{ from: backTo \? 'bookings' : undefined \}\)\);/);
  });
  it('the one-page form\'s Next customer drops the paid token\'s address too', () => {
    expect(client).toMatch(/if \(token \|\| tokenGone\) router\.replace\(nextCustomerHref\(\{ full, from: backTo \? 'bookings' : undefined \}\)\);/);
  });
  it('the large-amount question is drawn on the UPI QR screen too', () => {
    const qr = flow.slice(flow.indexOf("if (step === 'qr' && paymentQr)"), flow.indexOf('The four payment tiles'));
    expect(qr).toMatch(/\{dialog\}/);
  });
  it('Back from the QR goes to the till on a wide screen, not to the phone\'s payment screen', () => {
    expect(flow).toMatch(/onClick=\{\(\) => setStep\(wide \? 'what' : 'how'\)\}/);
  });
  it('a keypad opens on the exact amount, paise kept, and rounds float-safely', () => {
    // Jira GRW-809 (Q9) — paise are shown with two decimals.
    expect(flow).toContain('const rupeesText = (minor: number): string => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));');
    expect(flow).not.toMatch(/setKeypad\(String\(Math\.round/);
    expect(flow).toMatch(/Math\.round\(rupees \* 100\)/);
  });
  it('a recount sends the count, so a sale since the sheet opened is not undone', () => {
    expect(stock).toMatch(/\{ kind, count: n, note:/);
    expect(stock).not.toMatch(/n - product\.stock/);
  });
});

describe('the till keeps the menu\'s own order unless asked', () => {
  const items = [{ n: 'Zed', p: 1 }, { n: 'Alpha', p: 3 }];
  it('menu order is as given; name and price still sort', () => {
    expect(sortMenu(items, 'menu', (x) => x.n, (x) => x.p).map((x) => x.n)).toEqual(['Zed', 'Alpha']);
    expect(sortMenu(items, 'name', (x) => x.n, (x) => x.p).map((x) => x.n)).toEqual(['Alpha', 'Zed']);
    expect(sortMenu(items, 'priceDesc', (x) => x.n, (x) => x.p).map((x) => x.n)).toEqual(['Alpha', 'Zed']);
  });
});
