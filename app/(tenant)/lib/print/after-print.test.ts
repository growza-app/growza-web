import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { afterPrint } from './after-print';

/**
 * Jira GRW-802 (review of ad1f5ce7) — after "Print bill + kitchen slip": the receipt the print dialog cannot vouch for is asked about
 * even when a kitchen slip failed (#2), and No prints again only what did not come out — never a kitchen slip that did (#1: cooked twice).
 */
const receipt = { name: 'receipt' };
const barSlip = { name: 'Bar slip' };

describe('what the till says after a print', () => {
  it('#2 — a receipt the dialog printed is asked about even when the Bar slip failed; Yes then says the slip did not print', () => {
    expect(afterPrint([receipt], [barSlip])).toEqual({ ask: true, afterYes: 'missed', retryOnNo: [receipt, barSlip] });
  });
  it('#1 — No prints again only the receipt, not the kitchen slip that came out', () => {
    expect(afterPrint([receipt], [])).toEqual({ ask: true, afterYes: 'done', retryOnNo: [receipt] });
  });
  it('nothing unsure: a failed slip is said as before; all out is Printed', () => {
    expect(afterPrint([], [barSlip])).toEqual({ ask: false, afterYes: 'missed', retryOnNo: [] });
    expect(afterPrint([], [])).toEqual({ ask: false, afterYes: 'done', retryOnNo: [] });
  });
  it('the printer uses it: asks before it says a slip failed, and No retries only those jobs', () => {
    const printer = readFileSync(new URL('../../components/TicketPrinter.tsx', import.meta.url), 'utf8');
    expect(printer).toContain('const next = afterPrint(unsure, missed);');
    expect(printer).toContain('retry: () => void attempt(next.retryOnNo)');
    expect(printer).not.toContain("t('notPrinted'), retry: () => void attempt(only)");
    expect(printer.indexOf('if (next.ask)')).toBeLessThan(printer.indexOf('if (missed.length > 0)'));
  });
});
