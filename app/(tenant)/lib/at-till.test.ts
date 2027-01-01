import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atTill, pickEndsAt, pickHolds, PICK_HOURS } from './at-till';

describe('GRW-803 round 4 (C3) — the one at the till follows the stored pick alone', () => {
  const session = { userId: 'u-owner', name: 'Hitesh Arya' };
  const NOW = new Date(2027, 0, 4, 11, 0).getTime();
  const kiran = { tenantId: 't1', userId: 'u-kiran', name: 'Kiran Rao', at: NOW - 3_600_000 };

  it('a pick read after a reload names the bill at once, with or without internet (no request has failed yet)', () => {
    expect(atTill(kiran, 't1', session, NOW)).toEqual({ userId: 'u-kiran', name: 'Kiran Rao', picked: true });
  });

  it('no pick, a pick of another business or of the one signed in: the one signed in', () => {
    expect(atTill(null, 't1', session, NOW)).toEqual({ userId: 'u-owner', name: 'Hitesh Arya', picked: false });
    expect(atTill({ ...kiran, tenantId: 't2' }, 't1', session, NOW).picked).toBe(false);
    expect(atTill({ ...kiran, userId: 'u-owner' }, 't1', session, NOW).picked).toBe(false);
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

describe('GRW-803 round 4 (code review, Medium) — a PIN pick ends by itself', () => {
  const session = { userId: 'u-owner', name: 'Hitesh Arya' };
  const local = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime();
  const pickAt = (at: number) => ({ tenantId: 't1', userId: 'u-meena', name: 'Meena Rao', at });

  it('8 hours after the PIN, at the latest: picked at 09:00, Meena holds the till at 16:59 and not at 17:00', () => {
    expect(PICK_HOURS).toBe(8);
    expect(pickEndsAt(local(4, 9))).toBe(local(4, 17));
    expect(atTill(pickAt(local(4, 9)), 't1', session, local(4, 16, 59)).userId).toBe('u-meena');
    expect(atTill(pickAt(local(4, 9)), 't1', session, local(4, 17))).toEqual({ userId: 'u-owner', name: 'Hitesh Arya', picked: false });
  });

  it("at the local day's end, if that comes first: picked at 19:00, ends at midnight — the next morning offline, the one signed in", () => {
    expect(pickEndsAt(local(4, 19))).toBe(local(5, 0));
    expect(pickHolds(local(4, 19), local(4, 23, 59))).toBe(true);
    expect(pickHolds(local(4, 19), local(5, 0))).toBe(false);
    expect(atTill(pickAt(local(4, 19)), 't1', session, local(5, 8))).toEqual({ userId: 'u-owner', name: 'Hitesh Arya', picked: false });
  });

  it('C3 kept: a reload within the limit keeps the pick', () => {
    expect(atTill(pickAt(local(4, 19)), 't1', session, local(4, 20, 30))).toEqual({ userId: 'u-meena', name: 'Meena Rao', picked: true });
  });

  it('a pick with no time (an old row) or a time ahead of the clock (set back) does not hold', () => {
    expect(pickHolds(undefined, local(4, 10))).toBe(false);
    expect(pickHolds(0, local(4, 10))).toBe(false);
    expect(pickHolds(local(4, 11), local(4, 10))).toBe(false);
  });

  it('the till asks on every read and at the end: load gives the till back, a timer at its end, signFor checks it', () => {
    const src = readFileSync(join(__dirname, '../components/TillPerson.tsx'), 'utf8');
    expect(src).toContain('lastServerAnswer() > p.at || !pickHolds(p.at)');
    expect(src).toContain('setTimeout(() => giveBack(tenantId)');
    const lib = readFileSync(join(__dirname, 'till-people.ts'), 'utf8');
    expect(lib).toContain('picked.key && holds ? picked.key : p?.session');
    expect(lib).toContain('if (picked && !holds) await clearActive(tenantId)');
    // GRW-807 N1 — a bill and a table change share the one key lookup.
    expect(lib).toContain('const key = await signingKeyOf(at.tenantId, at.soldBy);');
  });
});
