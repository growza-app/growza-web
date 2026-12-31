import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.fn();
const issue = vi.fn();
vi.mock('./api', () => ({ api: { documentPreview: (k: string) => preview(k), issueDocument: (k: string) => issue(k) } }));

const { billFactsWithin, billNumberWithin } = await import('./bill-number');

/** Review 2026-12-03 — the Paid screen waits for a shop's bill number, but never more than a few seconds. */
describe('billNumberWithin', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    preview.mockReset();
    issue.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('gives the number when it comes in time', async () => {
    preview.mockResolvedValue({ issued: null });
    issue.mockResolvedValue({ number: 'SSH/2026-27/0042' });
    await expect(billNumberWithin('k1', { issue: true })).resolves.toBe('SSH/2026-27/0042');
  });

  it('gives null after the limit on a slow line, and the paid screen goes on', async () => {
    preview.mockReturnValue(new Promise(() => {}));
    const got = billNumberWithin('k2', { issue: true }, 4000);
    await vi.advanceTimersByTimeAsync(3999);
    let settled = false;
    void got.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(got).resolves.toBeNull();
  });

  it('gives null when the call fails, without waiting out the limit', async () => {
    preview.mockRejectedValue(new Error('network'));
    await expect(billNumberWithin('k3', { issue: true })).resolves.toBeNull();
  });
});

/** Review of GRW-801 (#2) — a kept bill's paper keeps the till's GST rows when the server says nothing; only an answer replaces them. */
describe('billFactsWithin says whether the server answered about the GST', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    preview.mockReset();
    issue.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  const gstInside = { showsTax: true, pricesIncludeTax: true, issued: { id: 'd1', number: 'RS/0007' }, totals: { taxableMinor: 100_000, cgstMinor: 9_000, sgstMinor: 9_000, igstMinor: 0 } };

  it('answered: its GST rows, known — and "no GST" from the server is known too', async () => {
    preview.mockResolvedValue(gstInside);
    await expect(billFactsWithin('k1', { issue: true })).resolves.toEqual({ number: 'RS/0007', taxInside: { taxableMinor: 100_000, taxMinor: 18_000 }, known: true });
    preview.mockResolvedValue({ ...gstInside, showsTax: false });
    await expect(billFactsWithin('k2', { issue: true })).resolves.toEqual({ number: 'RS/0007', taxInside: null, known: true });
  });

  it('too late or failed: not known, so the till keeps the rows it printed', async () => {
    preview.mockReturnValue(new Promise(() => {}));
    const got = billFactsWithin('k3', { issue: true }, 4000);
    await vi.advanceTimersByTimeAsync(4000);
    await expect(got).resolves.toEqual({ number: null, taxInside: null, known: false });
    preview.mockRejectedValue(new Error('network'));
    await expect(billFactsWithin('k4', { issue: true })).resolves.toEqual({ number: null, taxInside: null, known: false });
  });
});
