import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { batchWords } from './line-batches';

const en = JSON.parse(readFileSync(new URL('../../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../../messages/hi.json', import.meta.url), 'utf8'));
const client = readFileSync(new URL('./OrderClient.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../styles/99-orders.css', import.meta.url), 'utf8');

describe('Jira GRW-784 — the bill line says which batches it took', () => {
  it('says the batch number when the pack had one (the card: "Batch B-221 × 6")', () => {
    expect(batchWords({ batchNo: 'B-221', expiresOn: '2027-01-31', qty: 6 }, 'en')).toEqual({ key: 'batchLine', values: { batch: 'B-221', count: 6 } });
  });

  it('else the date on the pack, in the house format, never moved a day by the phone\'s zone', () => {
    expect(batchWords({ batchNo: null, expiresOn: '2027-03-31', qty: 2 }, 'en')).toEqual({ key: 'dateLine', values: { date: '31 Mar 2027', count: 2 } });
  });

  it('else "Date not known"', () => {
    expect(batchWords({ batchNo: null, expiresOn: null, qty: 1 }, 'en')).toEqual({ key: 'noDateLine', values: { count: 1 } });
  });

  it('every sentence is in English and Hindi, with the same placeholders, and none says "lot" or "FEFO"', () => {
    for (const key of ['batchLine', 'dateLine', 'noDateLine', 'batchesTitle']) {
      const e = en.orders.detail[key] as string;
      const h = hi.orders.detail[key] as string;
      expect(e, key).toBeTruthy();
      expect(h, key).toBeTruthy();
      expect(h.match(/\{\w+\}/g) ?? [], key).toEqual(e.match(/\{\w+\}/g) ?? []);
      expect(e).not.toMatch(/\blot\b|FEFO/i);
    }
    expect(en.orders.detail.batchLine).toBe('Batch {batch} × {count}');
  });

  it('the bill page draws them only when the line carries them, as a quiet list under the line that wraps at 344px', () => {
    expect(client).toMatch(/l\.batches && l\.batches\.length > 0/);
    expect(client).toContain('ord-d-line-batches');
    expect(css).toMatch(/\.ord-d-line-batches \{[^}]*grid-column: 1 \/ -1/);
    expect(css).toMatch(/\.ord-d-lines \.ord-d-line-batches li \{[^}]*overflow-wrap: anywhere/);
  });
});
