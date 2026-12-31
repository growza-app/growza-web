import { afterEach, expect, it, vi } from 'vitest';
import { refreshWhenFree, markBillOnTill, whenNoBill } from './open-bill';

/** Jira GRW-800 (AC-8, BR-5) — nothing redraws the till under an open bill: after an update of the app that read replaces the page. */
afterEach(() => vi.unstubAllGlobals());

it('waits for the bill to be finished, and then goes once', () => {
  const go = vi.fn();
  const done = markBillOnTill();
  whenNoBill(go);
  expect(go).not.toHaveBeenCalled();
  done();
  markBillOnTill()();
  expect(go).toHaveBeenCalledTimes(1);
});
/* Review, 2026-12-30 — "Add items" opens a second till over the one that sells, whose bill is still there. */
it('two tills: what waits goes when the last of the two bills is done, in whatever order they end', () => {
  for (const first of [0, 1]) {
    const go = vi.fn();
    const bills = [markBillOnTill(), markBillOnTill()];
    whenNoBill(go);
    bills[first]!();
    bills[first]!(); // the same till, told twice
    expect(go).not.toHaveBeenCalled();
    bills[1 - first]!();
    expect(go).toHaveBeenCalledTimes(1);
  }
});
it('goes at once with no bill, and not at all when it was called off', () => {
  const go = vi.fn();
  whenNoBill(go);
  expect(go).toHaveBeenCalledTimes(1);
  const done = markBillOnTill();
  whenNoBill(go)();
  done();
  expect(go).toHaveBeenCalledTimes(1);
});
it('does not read the page again with no internet: the browser would load it anew', () => {
  const refresh = vi.fn();
  vi.stubGlobal('navigator', { onLine: false });
  refreshWhenFree({ refresh });
  expect(refresh).not.toHaveBeenCalled();
  vi.stubGlobal('navigator', { onLine: true });
  refreshWhenFree({ refresh });
  expect(refresh).toHaveBeenCalledTimes(1);
});

/* Review, 2026-12-30 — the till that asks for its products again met "signed out", and the sign-in page took the bill away. */
it('signed out while a bill is open: the sign-in page comes when the bill is done, once', async () => {
  const assign = vi.fn();
  vi.stubGlobal('document', { documentElement: { lang: 'en' }, cookie: '' });
  const fetch = async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('window', { location: { pathname: '/pos', assign }, dispatchEvent: () => true, fetch });
  const { api } = await import('./api');
  const done = markBillOnTill();
  for (let i = 0; i < 2; i += 1) await expect(api.products('mg')).rejects.toMatchObject({ status: 401 });
  expect(assign).not.toHaveBeenCalled();
  done();
  // Jira GRW-803 (review S6) — once what the device keeps of customers is closed.
  await vi.waitFor(() => expect(assign.mock.calls).toEqual([['/login']]));
  await expect(api.products('mg')).rejects.toMatchObject({ status: 401 });
  await vi.waitFor(() => expect(assign, 'with no bill, at once').toHaveBeenCalledTimes(2));
});

it('the till marks a bill with this function, not with the one of its own that opens the bill sheet', async () => {
  const { readFileSync } = await import('node:fs');
  const flow = readFileSync(new URL('../appointments/new/PayFlow.tsx', import.meta.url), 'utf8');
  expect(flow).toContain('if (tillBusy) return markBillOnTill();');
  expect(flow).not.toMatch(/const [^=]*\bmarkBillOnTill\b/);
});
