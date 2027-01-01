import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

/**
 * Jira GRW-807, re-review 2 (C2) — the room's copy says which till asks in the X-Till-Device header, never in the URL: URLs go into the
 * server's and the proxy's logs, and the till's key is what names it.
 */
afterEach(() => vi.unstubAllGlobals());

it('asks for the room’s copy with the till’s key in a header, not the URL', async () => {
  const asked: Array<{ url: string; headers: Record<string, string> }> = [];
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string> }) => {
    asked.push({ url: String(url), headers: init.headers ?? {} });
    return new Response(JSON.stringify({ at: '2027-01-01T10:00:00.000Z', bills: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  await api.tableOpenBills('22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333');
  await api.tableOpenBills('22222222-2222-2222-2222-222222222222', null);
  expect(asked[0]!.url).not.toContain('33333333');
  expect(asked[0]!.url).toContain('/api/v1/tables/open-bills?location=22222222-2222-2222-2222-222222222222');
  expect(asked[0]!.headers['x-till-device']).toBe('33333333-3333-3333-3333-333333333333');
  expect(asked[1]!.headers['x-till-device']).toBeUndefined();
});
