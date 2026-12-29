import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Blind QA (3), 2026-12-29 — the stamp the API keeps the last number typed by: one device, and a number that only grows there. */
const storage = () => {
  const held = new Map<string, string>();
  return { held, getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v) };
};
/** The module as a page just opened has it: nothing remembered but what the browser keeps. */
const openPage = async () => {
  vi.resetModules();
  return (await import('./order-saves')).stampTyped;
};

describe('stampTyped', () => {
  let kept = storage();
  beforeEach(() => {
    kept = storage();
    vi.stubGlobal('window', { localStorage: kept });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('grows with every number, two in the same millisecond too', async () => {
    const stamp = await openPage();
    const [a, b, c] = [stamp(1000), stamp(1000), stamp(5000)];
    expect([a.no, b.no, c.no]).toEqual([1000, 1001, 5000]);
    expect(new Set([a.on, b.on, c.on]).size).toBe(1);
    expect(a.on).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('goes on after a reload, and from another tab, as the same device', async () => {
    const first = (await openPage())(1000);
    const second = (await openPage())(1000);
    expect(second).toEqual({ on: first.on, no: 1001 });
  });

  it('a clock put back does not send an older number: it still grows', async () => {
    const stamp = await openPage();
    const ahead = stamp(9_000_000);
    expect(stamp(1000)).toEqual({ on: ahead.on, no: 9_000_001 });
  });

  it('a browser that keeps nothing, or something unreadable: the order holds within the page', async () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('off'); } } });
    const stamp = await openPage();
    const a = stamp(1000);
    expect(stamp(1000)).toEqual({ on: a.on, no: 1001 });
    for (const junk of ['{', '5', '{"on":3,"no":1}', '{"on":"x","no":"1"}']) {
      kept.held.set('growza:order-typed', junk);
      vi.stubGlobal('window', { localStorage: kept });
      expect((await openPage())(1000).no, junk).toBe(1000);
    }
  });
});
