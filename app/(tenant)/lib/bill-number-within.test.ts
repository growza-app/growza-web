import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.fn();
const issue = vi.fn();
vi.mock('./api', () => ({ api: { documentPreview: (k: string) => preview(k), issueDocument: (k: string) => issue(k) } }));

const { billNumberWithin } = await import('./bill-number');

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
