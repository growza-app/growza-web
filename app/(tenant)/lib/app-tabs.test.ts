import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./till-people', () => ({ forgetOnSignOut: vi.fn(async () => {}) }));

import { forgetIfNobody, holdAppTab, otherAppTabOpen } from './app-tabs';
import { atTill } from './at-till';

/** A Web Locks stand-in shared by "every tab" of the test: a held shared lock stays in `held` until its promise settles. */
function fakeLocks() {
  const held: { name: string; mode: string }[] = [];
  return {
    held,
    locks: {
      async request(name: string, opts: { mode: string }, cb: () => unknown) {
        const lock = { name, mode: opts.mode };
        held.push(lock);
        try {
          return await cb();
        } finally {
          held.splice(held.indexOf(lock), 1);
        }
      },
      async query() {
        return { held: [...held], pending: [] };
      },
    },
  };
}

function meAnswers(status: number | 'offline') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (status === 'offline') throw new TypeError('Failed to fetch');
      return new Response(null, { status });
    }),
  );
}

describe('GRW-803 round 4 (C2) — the sign-in page closes what the device keeps', () => {
  let fake: ReturnType<typeof fakeLocks>;
  beforeEach(() => {
    fake = fakeLocks();
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { locks: fake.locks });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('no internet, a till still open in another tab: nothing is closed, its bills go out signed', async () => {
    const letGo = holdAppTab();
    await Promise.resolve();
    expect(await otherAppTabOpen()).toBe(true);
    meAnswers('offline');
    const forget = vi.fn(async () => {});
    expect(await forgetIfNobody(forget)).toBe('in_use');
    expect(forget).not.toHaveBeenCalled();
    letGo();
  });

  it('no internet, no other tab of the app: closed at once', async () => {
    meAnswers('offline');
    const forget = vi.fn(async () => {});
    expect(await forgetIfNobody(forget)).toBe('unknown');
    expect(forget).toHaveBeenCalledOnce();
  });

  it('a 5xx is "cannot say" too: kept while another tab is open, closed when none is', async () => {
    meAnswers(503);
    const forget = vi.fn(async () => {});
    const letGo = holdAppTab();
    await Promise.resolve();
    expect(await forgetIfNobody(forget)).toBe('in_use');
    letGo();
    await Promise.resolve();
    expect(await forgetIfNobody(forget)).toBe('unknown');
    expect(forget).toHaveBeenCalledOnce();
  });

  it('a 401 closes at once, other tab or not', async () => {
    const letGo = holdAppTab();
    await Promise.resolve();
    meAnswers(401);
    const forget = vi.fn(async () => {});
    expect(await forgetIfNobody(forget)).toBe('nobody');
    expect(forget).toHaveBeenCalledOnce();
    letGo();
  });

  it('somebody signed in: nothing is closed', async () => {
    meAnswers(200);
    const forget = vi.fn(async () => {});
    expect(await forgetIfNobody(forget)).toBe('someone');
    expect(forget).not.toHaveBeenCalled();
  });

  it('this tab sent on to the sign-in page does not count as another: the lock goes with the last signed-in page', async () => {
    const a = holdAppTab();
    const b = holdAppTab(); // React's strict mode mounts twice.
    await Promise.resolve();
    a();
    expect(await otherAppTabOpen()).toBe(true);
    b();
    await Promise.resolve();
    expect(fake.held).toEqual([]);
    expect(await otherAppTabOpen()).toBe(false);
  });

  it('every signed-in page holds it, and the login page asks the shared check', () => {
    const provider = readFileSync(join(__dirname, '../components/SessionProvider.tsx'), 'utf8');
    expect(provider).toContain('useEffect(() => holdAppTab(), [])');
    const login = readFileSync(join(__dirname, '../../(auth)/login/page.tsx'), 'utf8');
    expect(login).toContain("import { forgetIfNobody } from '../../(tenant)/lib/app-tabs'");
    expect(login).not.toContain('forgetOnSignOut');
  });
});

describe('GRW-803 round 4 (C3) — the one at the till follows the stored pick alone', () => {
  const session = { userId: 'u-owner', name: 'Hitesh Arya' };
  const kiran = { tenantId: 't1', userId: 'u-kiran', name: 'Kiran Rao' };

  it('a pick read after a reload names the bill at once, with or without internet (no request has failed yet)', () => {
    expect(atTill(kiran, 't1', session)).toEqual({ userId: 'u-kiran', name: 'Kiran Rao', picked: true });
  });

  it('no pick, a pick of another business or of the one signed in: the one signed in', () => {
    expect(atTill(null, 't1', session)).toEqual({ userId: 'u-owner', name: 'Hitesh Arya', picked: false });
    expect(atTill({ ...kiran, tenantId: 't2' }, 't1', session).picked).toBe(false);
    expect(atTill({ ...kiran, userId: 'u-owner' }, 't1', session).picked).toBe(false);
  });

  it('useTillPerson asks no internet check; the bar names a pick before the internet is found gone', () => {
    const src = readFileSync(join(__dirname, '../components/TillPerson.tsx'), 'utf8');
    const hook = src.slice(src.indexOf('export function useTillPerson'), src.indexOf('export function useEnrolHere'));
    expect(hook).not.toContain('useNoInternet');
    expect(hook).toContain('return atTill(shown, tenantId, session)');
    const bar = readFileSync(join(__dirname, '../components/OfflineTillBar.tsx'), 'utf8');
    expect(bar).toContain('{(cut || picked) && sends ? <TillPersonLine /> : null}');
  });
});
