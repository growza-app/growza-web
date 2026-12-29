import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Jira GRW-796 (AC-2, FR-3) — a bill the device could not keep stays open and is never shown as done. The store's own answer is in
 * offline-bills.test; here is what the till does with it. Pinned in the source, like the other till rules.
 */
describe('the till and the device’s answer', () => {
  const src = readFileSync(resolve(__dirname, 'PayFlow.tsx'), 'utf8');
  const save = src.slice(src.indexOf('  const completePay = async ('), src.indexOf('  // … and is let go when the quote takes too long'));

  it('waits for the answer, both when it knows there is no internet and when the send did not arrive', () => {
    expect(save).toContain('const kept = tillAt && letter && knownOffline ? await keepOffline() : null;');
    expect(save).toContain('const held = neverArrived(e) ? await keepOffline() : null;');
  });

  it('not kept: it throws, so the bill is not sent on, not cleared, and nothing is printed; the kitchen slip and the receipt come after', () => {
    const not = save.indexOf("if (!kept.ok) throw new BillNotKept(kept.why === 'write_failed' ? 'writeFailed' : 'keepFailed');");
    expect(not).toBeGreaterThan(0);
    for (const after of ['const kot: KitchenTicketDto', 'setLost(null);', 'printer.autoKot(', 'const receipt = offlineToken', 'setSale({', "setStep('done');"]) expect(save.indexOf(after), after).toBeGreaterThan(not);
    expect(save).toContain('e instanceof BillNotKept ? t(`offline.${e.words}`)');
    // A TypeError, so that "may already be saved" is said only when a send really left the till (`lostAfter`).
    expect(src).toContain('class BillNotKept extends TypeError {');
  });

  it('a second tap in the same moment does nothing, and the till is free again whatever happens', () => {
    expect(save).toMatch(/pending: boolean\) => \{\s*if \(paying\.current\) return;/);
    expect(save).toMatch(/paying\.current = true;\s*try \{/);
    expect(save).toMatch(/\} finally \{\s*paying\.current = false;\s*setSaving\(null\);\s*\}/);
  });

  it('the bill’s money is written as the screen worked it out', () => {
    for (const figure of ['discountMinor: listMinor - totalMinor,', 'offers: { offMinor: totalMinor - afterOffersMinor,', 'gst: { onTop: taxOnTopNow, taxMinor: billOffers.taxMinor, quoted: billOffers.quoted },', 'totalMinor: dueMinor,', 'payments: ways,', 'listMinor: p.drawnMinor ?? p.paidMinor, paidMinor: p.paidMinor,']) {
      expect(save).toContain(figure);
    }
  });
});
