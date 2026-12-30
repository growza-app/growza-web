import { afterEach, expect, it, vi } from 'vitest';
import { refreshWhenFree, setBillOpen, whenNoBill } from './open-bill';

/** Jira GRW-800 (AC-8, BR-5) — nothing redraws the till under an open bill: after an update of the app that read replaces the page. */
afterEach(() => {
  setBillOpen(false);
  vi.unstubAllGlobals();
});

it('waits for the bill to be finished, and then goes once', () => {
  const go = vi.fn();
  setBillOpen(true);
  whenNoBill(go);
  setBillOpen(true);
  expect(go).not.toHaveBeenCalled();
  setBillOpen(false);
  setBillOpen(true);
  setBillOpen(false);
  expect(go).toHaveBeenCalledTimes(1);
});
it('goes at once with no bill, and not at all when it was called off', () => {
  const go = vi.fn();
  whenNoBill(go);
  expect(go).toHaveBeenCalledTimes(1);
  setBillOpen(true);
  whenNoBill(go)();
  setBillOpen(false);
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
