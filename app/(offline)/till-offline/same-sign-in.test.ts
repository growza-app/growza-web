import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { offlineDevice } from '../../(tenant)/lib/test-support/offline-device';
import type { TillLogin } from '../../(tenant)/lib/till-copy';

/** Jira GRW-800, review of 2026-12-30 — the till the service worker opened is drawn by no server: it asks who is signed in, also after another tab signed out. */
const hooks = vi.hoisted(() => ({ of: null as null | typeof import('../../(tenant)/lib/run-component') }));
vi.mock('react', async (real) => (hooks.of = await import('../../(tenant)/lib/run-component')).withHooks(await real<object>()));
let me: { tenant: object; member: { userId: string; role: string } };
vi.mock('../../(tenant)/lib/api', async (real) => ({ ...(await real<object>()), api: { meNow: async () => me } }));

const replace = vi.fn();
const channels: Array<{ onmessage?: (e: MessageEvent) => void }> = [];
let device: ReturnType<typeof offlineDevice>;
const who = (userId: string) => ({ tenant: { id: 'biz', status: 'active' }, member: { userId, role: 'owner' }, rights: 'aaaaaaaaaaaa' }) as unknown as typeof me;
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  device = offlineDevice();
  Object.assign(device.window, { location: { href: 'http://shop/pos', replace } });
  vi.stubGlobal('navigator', { onLine: true });
  channels.length = 0;
  vi.stubGlobal('BroadcastChannel', class { onmessage?: (e: MessageEvent) => void; constructor() { channels.push(this); } postMessage() {} });
  replace.mockReset();
  me = who('asha');
  const { SameSignIn } = await import('./SameSignIn');
  hooks.of!.run(SameSignIn, { login: { session: { tenantId: 'biz', userId: 'asha', role: 'owner', rights: 'aaaaaaaaaaaa' } } as unknown as TillLogin });
  await pass(200_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('the same login with the same rights: it goes on where it stands', () => expect(replace).not.toHaveBeenCalled());

it.each(['vikram', 'asha'])('signed out in another tab, and %s signed in there: loaded anew, once the server has the sign-out', async (next) => {
  Object.assign(device.document, { cookie: 'growza_sign_out_owed=1' });
  channels.forEach((c) => c.onmessage?.({ data: 'signed_out' } as MessageEvent));
  await pass(60_000);
  expect(replace, 'the session may still be the one that is ending').not.toHaveBeenCalled();
  Object.assign(device.document, { cookie: '' });
  me = who(next);
  device.storage.setItem('growza.till.copy', 'made-in-the-other-tab');
  await pass(60_000);
  expect(replace).toHaveBeenCalledWith('http://shop/pos');
  expect(device.storage.getItem('growza.till.copy'), 'the copy of the one who signed in stays').toBe('made-in-the-other-tab');
});
