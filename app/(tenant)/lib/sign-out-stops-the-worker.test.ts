import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aBill, offlineDevice } from './test-support/offline-device';

/** Security, 2026-12-29 (Jira GRW-797) — signing out with no internet leaves the cookies: the browser must not send bills under them later. */
let device: ReturnType<typeof offlineDevice>;
const assign = vi.fn();
const sender = () => device.idb.rows<{ id: string }>('sender').map((r) => r.id);
beforeEach(() => {
  vi.resetModules();
  device = offlineDevice();
  Object.assign(device.window, { location: { assign } });
  vi.stubGlobal('sessionStorage', device.storage);
  vi.stubGlobal('localStorage', device.storage);
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['answers', async () => new Response(null, { status: 204 })],
  ['cannot be reached', async () => Promise.reject(new TypeError('Failed to fetch'))],
])('the server %s: what the worker may send is forgotten before the server is asked, and the bills stay', async (_name, answer) => {
  const bills = await import('./offline-bills');
  await bills.keep(aBill('a'));
  await bills.allowBackground({ userId: 'asha', tenantId: 'biz', branches: ['mg'] }, (await bills.list()).bills);
  expect(sender()).toContain('background');
  let atLogout: string[] | null = null;
  vi.stubGlobal('fetch', () => {
    atLogout = sender();
    return answer();
  });
  await (await import('./sign-out')).signOut();
  expect(atLogout).not.toContain('background');
  expect(sender()).not.toContain('background');
  expect(device.idb.rows('bills')).toHaveLength(1);
  expect(assign).toHaveBeenCalled();
});
