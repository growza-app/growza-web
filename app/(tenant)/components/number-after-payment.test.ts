import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withoutBalance, type ReceiptRow } from '../lib/receipt-text';

/**
 * Owner, 2026-12-12 — the loopholes found in the phone-book QA (L1–L5), the dashboard half. The API decides who may;
 * these pin what the screens send and say.
 */
const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');
const done = read('PaymentDone.tsx');
const share = read('ReceiptShare.tsx');
const flow = read('../appointments/new/PayFlow.tsx');
const nameForm = read('../appointments/new/GuestNameForm.tsx');
const api = read('../lib/api.ts');
const en = JSON.parse(read('../../../messages/en.json'));
const hi = JSON.parse(read('../../../messages/hi.json'));

describe('L3 — a bill sent to another number leaves out the client’s balance', () => {
  const bill: ReceiptRow[] = [
    [{ t: 'Total: ₹480', bold: true }],
    [{ t: 'Rewards', bold: true, kind: 'rewards-heading' }],
    [{ t: '★ +3 Reward Points earned' }],
    [{ t: 'Available balance: 98 pts (₹98)', kind: 'rewards-balance' }],
    [{ t: '40 pts expire on 1 Mar 2027', kind: 'rewards-balance' }],
  ];
  it('keeps what this visit earned, drops what the client has', () => {
    const out = withoutBalance(bill).map((r) => r.map((s) => s.t).join(''));
    expect(out).toEqual(['Total: ₹480', 'Rewards', '★ +3 Reward Points earned']);
  });
  it('sends that bill only when the number is not the client’s own, and records it', () => {
    expect(share).toMatch(/const elsewhere = Boolean\(phone && digits && digits !== waDigits\(phone\)\);/);
    expect(share).toMatch(/if \(elsewhere\) onSentElsewhere\?\.\(toStoredPhone\(typed\)!\);/);
    expect(done).toMatch(/onSentElsewhere=\{\(to\) => void api\.billSentElsewhere\(appointmentId, to\)\.catch\(\(\) => undefined\)\}/);
    expect(api).toContain('/api/v1/counter-sales/${appointmentId}/sent-elsewhere`, { phone }');
  });
});

describe('L1 — after payment, a refusal to save the number says who may', () => {
  it('reads the API’s code, not its words', () => {
    expect(done).toMatch(/e\.code === 'owner_only_after_payment' \? 'notAllowed'/);
    expect(done).toMatch(/kept === 'notAllowed'\s*\? t\('clientNotAllowed'\)/);
  });
});

describe('L2 — Undo takes the number back off the bill', () => {
  it('calls unassign, puts the bill back, and opens the number box again', () => {
    expect(api).toContain('/api/v1/counter-sales/${appointmentId}/unassign-client`, {}');
    expect(done).toMatch(/await api\.unassignClientFromSale\(appointmentId\);\s*setPhone\(givenPhone\);\s*setBillNow\(bill\);\s*setEarnedLate\(0\);\s*setKept\(null\);/);
    expect(done).toMatch(/setRound\(\(n\) => n \+ 1\)/);
  });
  it('is offered only once the number is saved, and a refusal says to ask the owner', () => {
    expect(done).toMatch(/\{kept === 'done' && undoable \? \(\s*<button type="button" className="pf-kept-undo"/);
    expect(done).toMatch(/e\.code === 'undo_not_allowed' \? 'tooLate' :/);
  });
});

describe('QA 2026-12-13 — Undo only where the server can take the number back', () => {
  it('reads `undoable` from the answer; an older API (absent) is read as yes', () => {
    expect(done).toMatch(/const \[undoable, setUndoable\] = useState\(false\);/);
    expect(done).toMatch(/const res = await api\.assignClientToSale\(appointmentId, \{ phone: typed \}\);\s*setUndoable\(res\.undoable !== false\);/);
    expect(api).toMatch(/rewards\?: VisitRewards; undoable\?: boolean \}>/);
  });
});

describe('L4 — the guest’s name can be put right on the till', () => {
  it('offers Edit name on a guest on file, to whoever may edit a client', () => {
    expect(flow).toMatch(/const mayEditClient = useMayUse\('client\.edit'\);/);
    expect(flow).toMatch(/client\.kind === 'existing' && mayEditClient \? \(/);
    expect(flow).toMatch(/className="pf-who-picked-main"\s+aria-label=\{`\$\{t\('editName'\)\}: /);
    expect(flow).toMatch(/await api\.updateCustomer\(client\.id, \{ name \}\);\s*setClient\(\{ \.\.\.client, name \}\);/);
  });
  it('keeps the text box out of the till file: the keyboard comes only after the tap', () => {
    expect(flow).not.toMatch(/<input\s+id="pf-who-name-input"/);
    expect(nameForm).toMatch(/<input\s+id="pf-who-name-input"/);
    expect(nameForm).toMatch(/<label className="pf-who-name-label" htmlFor="pf-who-name-input">/);
  });
});

describe('every new word is in English and Hindi', () => {
  const pay = ['clientNotAllowed', 'undoClient', 'undoingClient', 'clientUndone', 'clientUndonePoints', 'undoTooLate', 'undoFailed', 'editName', 'nameLabel', 'saveName', 'cancelName', 'nameNotSaved'];
  it.each(pay)('payFlow.%s', (k) => {
    expect(en.payFlow[k]).toBeTruthy();
    expect(hi.payFlow[k]).toBeTruthy();
  });
  it('newVisit.pointsSavedSendAgain', () => {
    expect(en.newVisit.pointsSavedSendAgain).toBeTruthy();
    expect(hi.newVisit.pointsSavedSendAgain).toBeTruthy();
  });
});

describe('Owner, 2026-12-12 — L2: a manager with a home branch changes a paid bill there only', () => {
  it('reads other_branch_after_payment on both the save and the undo, and says it in plain words', () => {
    expect(done).toMatch(/e\.code === 'other_branch_after_payment' \? 'otherBranch' : 'failed'\);\n\s*return null;/);
    expect(done).toMatch(/setUndo\([^;]*e\.code === 'other_branch_after_payment' \? 'otherBranch' : 'failed'\);/);
    expect(done).toContain("t('clientOtherBranch')");
    expect(done).toContain("t('undoOtherBranch')");
    for (const m of [en, hi]) {
      expect(m.payFlow.clientOtherBranch).toBeTruthy();
      expect(m.payFlow.undoOtherBranch).toBeTruthy();
    }
  });
});
