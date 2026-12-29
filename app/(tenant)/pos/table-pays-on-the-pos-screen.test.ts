import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { OrderDetail } from '../lib/api-types';
import { isWalkInToken, tableBillToken, tokenGuest } from './PosClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => '/pos' }));

/**
 * Owner, 2026-11-17 — "these options should be as we have without table option": a table's Take payment opens the
 * POS's own payment screen (the one a Pickup order is paid on) — ways to pay, split, discount, points, QR, the guest —
 * not three buttons on the table's sheet. Spec 16 pays a table through it end to end.
 */
const pos = readFileSync(resolve(__dirname, 'PosClient.tsx'), 'utf8');
const flow = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
const sheet = readFileSync(resolve(__dirname, 'TableBillSheet.tsx'), 'utf8');

describe('a table is paid on the POS payment screen', () => {
  it('the sheet hands Take payment up when it can', () => {
    expect(sheet).toContain('onClick={() => (onTakePayment ? onTakePayment() : setPaying(true))}');
    expect(flow).toContain('onPayTable({ saleId: billOf.table.openBill!.saleId, tableName: billOf.table.name });');
  });
  it('the POS reads the bill fresh and opens its payment screen under the table’s name, with no token number', () => {
    expect(pos).toContain("onPayTable={(bill) => void payTable(bill)}");
    expect(pos).toContain('.map((r) => ({ ...r, tableName: null }))');
    expect(pos).toContain('void settleAndCompleteToken({ ...tk, tokenNo: 0, offlineToken: null, tokenLabel: tableName });');
    expect(pos).toContain("{mode === 'queue' || payingTable !== null ? (");
  });
  it('Back and the receipt return to the tables, and the room reads again once paid', () => {
    // A table's receipt returns to the tables; Pickup's says how many still wait ("Back to pickup (2)", owner 2026-11-23).
    expect(pos).toMatch(/payingTable !== null\s*\? t\('backToTablesDone'\)/);
    expect(pos).toContain(": t(qk('backToQueueDone'))");
    expect(pos).toContain('if (settledReceipt && payingTable !== null) setReloadKey((k) => k + 1);');
    expect(flow).toContain('    // A table paid on the POS\'s payment screen: the room reads again, so its tile is free.\n    setMapKey((k) => k + 1);');
  });
});

describe('a waiter pays a table on the same screen (owner, 17 Nov)', () => {
  it('reads the bill itself, since a waiter reads no day list', () => {
    expect(pos).toContain('o = await api.order(saleId);');
    expect(pos).toContain('void settleAndCompleteToken(tableBillToken(o, tableName));');
  });
  // Review, 2026-12-29 — a guest who is a number alone has no name on the bill, and a waiter is not sent the number: the screen
  // took them for a walk-in and asked for a name, and the bill then lost its customer and their points.
  it('a table whose guest is a number alone has a guest: no name is asked for, and payment goes on', () => {
    const bill = (client: OrderDetail['client']) => tableBillToken({ id: 's1', soldAt: '2026-12-29T10:00:00.000Z', channel: 'counter', lines: [], client } as unknown as OrderDetail, 'T5');
    expect(isWalkInToken(bill({ id: 'c1', name: null, anonymous: false }))).toBe(false);
    const seen = bill({ id: 'c1', name: null, anonymous: false, phone: '+919845012060' });
    expect(isWalkInToken(seen)).toBe(false);
    expect(seen.customerPhone).toBe('+919845012060');
    expect(isWalkInToken(bill({ id: 'c2', name: 'Farah', anonymous: false }))).toBe(false);
    // Nobody on it, and the branch's shared Walk-in: the waiter types a name, as before.
    expect(isWalkInToken(bill(null))).toBe(true);
    expect(isWalkInToken(bill({ id: 'w', name: 'Walk-in', anonymous: true }))).toBe(true);
    expect(isWalkInToken(bill({ id: 'w', name: null, anonymous: true }))).toBe(true);
    // Shown by the number where this login gets it, else "No name", in both languages' own words.
    expect(tokenGuest(seen, { nobody: 'Counter guest', noName: 'No name' })).toBe('+91 98450 12060');
    expect(tokenGuest(bill({ id: 'c1', name: null, anonymous: false }), { nobody: 'Counter guest', noName: 'No name' })).toBe('No name');
    expect(pos).toContain('const guestLabel = tokenGuest(token, { nobody: walkInGuestLabel, noName });');
    expect(pos).toContain('<span className="pf-who-picked-name">{guestLabel}</span>');
    expect(pos).not.toContain('<span className="pf-who-picked-name">{token.customerName}</span>');
  });
  it('names the guest by typing, with no discount, no points, no guest list and no bill print', () => {
    expect(pos).toContain('byNameOnly={waiter}');
    expect(pos).toContain("aria-label={tPay('guestNameOnly')}");
    expect(pos).toContain('{!anonymous && !byNameOnly ? (\n        <RedeemRow');
    expect(pos).toContain("if (isWalkInToken(tk) && tk.channel === 'counter' && !waiter) {");
    expect(pos).toContain('await api.assignClientToSale(payingToken.id, { name: guestName });');
    expect(pos).toContain('if (!waiter) printer.autoBill(tk.id);');
    expect(pos).toContain("bill={!waiter} />");
  });
});
