import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator } from 'next-intl';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { ReorderRow } from '../../lib/api-types';
import type { Unsaved } from './order-unsaved';

/**
 * Review (4), 2026-12-29 — a number whose save failed after To buy was left is told when it is opened again, also when leaving loaded a
 * new page (the bottom bar, the sidebar). A "page" here is the modules loaded afresh; only the browser's storage goes from one to the next.
 */
const storage = () => {
  const held = new Map<string, string>();
  const at = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void (held.set(k, v), ((at as Record<string, unknown>)[k] = v)), removeItem: (k: string) => void (held.delete(k), delete (at as Record<string, unknown>)[k]) };
  return at as typeof at & Record<string, unknown>;
};
const openPage = async () => {
  vi.resetModules();
  return { ...(await import('./order-unsaved')), ...(await import('./order-line')), ApiError: (await import('../../lib/api')).ApiError };
};
const row = (id: string, override: number | null, suggested: number | null = null, onOrder = 0, stock = 2) =>
  ({ id, name: id, suggested, override, order: override ?? suggested, onOrder, stock }) as ReorderRow;
/** 417 typed for a row that held 5, with none on order. */
const NOW = Date.now();
const helmet: Unsaved = { id: 'helmet', branch: 's17', name: 'Helmet', text: '417', qty: 417, at: NOW, numbers: [5], onOrder: 0 };
const nothing = { saving: [], failed: [], again: [], plain: [], later: [] };
const idle = () => false;
const SHOP = 'shop-1';

let session = storage();
let local = storage();
beforeEach(() => {
  session = storage();
  local = storage();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { sessionStorage: session, localStorage: local }));
});
afterEach(() => vi.unstubAllGlobals());

describe('a save that fails after To buy was left is told when it is opened again', () => {
  it.each([
    ['refused (403)', (p: Awaited<ReturnType<typeof openPage>>) => new p.ApiError(403, 'No.')],
    ['a server fault (500)', (p: Awaited<ReturnType<typeof openPage>>) => new p.ApiError(500, 'Oops.')],
    ['a dropped line', () => new TypeError('Failed to fetch')],
  ])('%s: one line, "type it again"', async (_name, fault) => {
    const first = await openPage();
    await expect(first.sendNumber(SHOP, helmet, 417, () => Promise.reject(fault(first)))).rejects.toThrow();
    const next = await openPage();
    const said = next.afterOpening(next.unsaved(SHOP), [row('helmet', 5)], idle);
    expect(said).toEqual({ ...nothing, again: [{ ...helmet, failed: true }] });
    const say = (locale: 'en' | 'hi', messages: object) => createTranslator({ locale, messages, namespace: 'products.reorder' as never }) as unknown as (key: string, v?: object) => string;
    const t = say('en', en);
    expect(`${next.lostWords(said.again.map(({ name, text }) => ({ name, text })), t)} ${t('lostAgain', { count: 1 })}`).toBe('Helmet: 417 may not be saved. Type it again if you still need it.');
    expect(t('lostAgain', { count: 2 })).toBe('Type them again if you still need them.');
    expect(say('hi', hi)('lostAgain', { count: 1 })).toBe('अब भी चाहिए तो इसे फिर से लिखें।');
  });

  it('review (5) — the row changed since: never "type it again"; silent when it was not known to have failed, else only "was not saved"', async () => {
    const p = await openPage();
    const failed = { ...helmet, failed: true as const };
    const changed: Array<[string, ReorderRow[]]> = [
      ['a manager made it 500', [row('helmet', 500)]],
      ['a manager cleared it', [row('helmet', null, 16)]],
      ['already ordered', [row('helmet', 5, null, 417)]],
    ];
    for (const [why, rows] of changed) {
      expect(p.afterOpening([helmet], rows, idle), why).toEqual(nothing);
      expect(p.afterOpening([failed], rows, idle), why).toEqual({ ...nothing, plain: [failed] });
    }
    // Review (6) — only the stock moved: the row does not hold 417, so it is said.
    expect(p.afterOpening([helmet], [row('helmet', 5, null, 0, 1)], idle)).toEqual({ ...nothing, again: [helmet] });
    // Not on the page read: said if it is known to have failed, else kept until a page that holds it is read, while it is young.
    expect(p.afterOpening([failed], [row('gloves', 5)], idle)).toEqual({ ...nothing, plain: [failed] });
    expect(p.afterOpening([helmet], [row('gloves', 5)], idle)).toEqual({ ...nothing, later: [helmet] });
    expect(p.afterOpening([{ ...helmet, at: NOW - 11 * 60_000 }], [row('gloves', 5)], idle, NOW)).toEqual(nothing);
    // Older than ten minutes, or an emptied field: the same.
    for (const one of [{ ...helmet, at: NOW - 11 * 60_000 }, { ...helmet, text: '', qty: null }]) {
      expect(p.afterOpening([one], [row('helmet', 5)], idle, NOW)).toEqual(nothing);
      expect(p.afterOpening([{ ...one, failed: true }], [row('helmet', 5)], idle, NOW).plain).toHaveLength(1);
    }
    expect(p.afterOpening([{ ...helmet, at: NOW - 9 * 60_000 }], [row('helmet', 5)], idle, NOW).again).toHaveLength(1);
    // It holds the number: it was saved, whatever the answer was.
    expect(p.afterOpening([failed], [row('helmet', 417)], idle)).toEqual(nothing);
    expect(p.afterOpening([{ ...failed, text: '', qty: null }], [row('helmet', null, 16)], idle)).toEqual(nothing);
  });

  it('417 not answered for, then 418: the row may hold the 417, and nobody else changed it', async () => {
    const p = await openPage();
    void p.sendNumber(SHOP, helmet, 417, () => new Promise(() => {}));
    void p.sendNumber(SHOP, { ...helmet, text: '418', qty: 418 }, 418, () => new Promise(() => {}));
    const next = await openPage();
    expect(next.afterOpening(next.unsaved(SHOP), [row('helmet', 417)], idle).again).toMatchObject([{ text: '418' }]);
    expect(next.afterOpening(next.unsaved(SHOP), [row('helmet', 500)], idle)).toEqual(nothing);
  });

  it('the same page, another tab of Reports and back: the row itself says it, on its way or failed', async () => {
    const p = await openPage();
    void p.sendNumber(SHOP, helmet, 417, () => new Promise(() => {}));
    expect(p.afterOpening(p.unsaved(SHOP), [row('helmet', 5)], () => true)).toEqual({ ...nothing, saving: [helmet] });
    expect(p.afterOpening(p.unsaved(SHOP), [row('gloves', 5)], () => true)).toEqual(nothing);
    await p.sendNumber(SHOP, helmet, 417, () => Promise.reject(new p.ApiError(403, 'No.'))).catch(() => undefined);
    expect(p.afterOpening(p.unsaved(SHOP), [row('helmet', 5)], idle)).toMatchObject({ ...nothing, failed: [{ text: '417' }] });
    // Changed by somebody meanwhile: no number to try again over theirs.
    expect(p.afterOpening(p.unsaved(SHOP), [row('helmet', 500)], idle)).toMatchObject({ ...nothing, plain: [{ text: '417' }] });
  });

  it('a page that goes: Chrome calls every request failed, and the page runs no timer after it. That is not a known failure', async () => {
    const p = await openPage();
    vi.useFakeTimers();
    try {
      void p.sendNumber(SHOP, helmet, 417, () => Promise.reject(new TypeError('Failed to fetch'))).catch(() => undefined);
      for (let i = 0; i < 9; i += 1) await Promise.resolve();
      expect(p.unsaved(SHOP)).toEqual([helmet]);
      await vi.runAllTimersAsync();
      expect(p.unsaved(SHOP)).toEqual([{ ...helmet, failed: true }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saved: nothing is kept; a newer number typed meanwhile is not forgotten with the older one', async () => {
    const p = await openPage();
    expect(await p.sendNumber(SHOP, helmet, 417, async () => ({ qty: 417 }))).toBe(417);
    expect(p.unsaved(SHOP)).toEqual([]);
    let answer = (_: { qty: number }) => {};
    const older = p.sendNumber(SHOP, helmet, 417, () => new Promise((done) => (answer = done)));
    p.keepUnsaved(SHOP, { ...helmet, text: '418' });
    answer({ qty: 417 });
    await older;
    expect(p.unsaved(SHOP)).toMatchObject([{ text: '418' }]);
  });

  it('is kept per business: the row and the number, nothing about people', async () => {
    const p = await openPage();
    p.keepUnsaved(SHOP, helmet);
    p.keepUnsaved(SHOP, { ...helmet, id: 'bat' });
    expect(p.unsaved('shop-2')).toEqual([]);
    p.forgetUnsaved(SHOP, 'bat');
    expect(JSON.parse(session.getItem('growza.toBuyUnsaved.shop-1')!)).toEqual({ helmet });
    // No business known: only this page knows it.
    p.keepUnsaved('', helmet);
    expect(p.unsaved('')).toEqual([helmet]);
    expect((await openPage()).unsaved('')).toEqual([]);
  });

  it('storage that is off, or holds something else: this page still knows its own', async () => {
    session.setItem('growza.toBuyUnsaved.shop-1', '{"x":5,"y":null}');
    expect((await openPage()).unsaved(SHOP)).toEqual([]);
    const off = () => { throw new Error('off'); };
    vi.stubGlobal('window', Object.assign(new EventTarget(), { sessionStorage: { getItem: off, setItem: off, removeItem: off } }));
    const p = await openPage();
    p.keepUnsaved(SHOP, helmet);
    expect(p.unsaved(SHOP)).toEqual([helmet]);
    p.forgetUnsaved(SHOP, 'helmet');
    expect(p.unsaved(SHOP)).toEqual([]);
  });
});

describe('what the server holds', () => {
  it('after a dropped line or a 5xx it is not known: the old number typed again, or the field emptied, is sent', async () => {
    const p = await openPage();
    await p.sendNumber(SHOP, helmet, 417, () => Promise.reject(new TypeError('Failed to fetch'))).catch(() => undefined);
    expect(p.unknownRows.has('helmet')).toBe(true);
    expect(p.saveStep(row('helmet', 5), '5')).toEqual({ kind: 'same' });
    expect(p.saveStep(row('helmet', 5), '5', false)).toEqual({ kind: 'save', qty: 5 });
    expect(p.saveStep(row('helmet', null), '', false)).toEqual({ kind: 'save', qty: null });
    expect(p.saveStep(row('helmet', null), '2.5', false)).toMatchObject({ kind: 'refused' });
    await p.sendNumber(SHOP, { ...helmet, text: '5' }, 5, async () => ({ qty: 5 }));
    expect(p.unknownRows.has('helmet')).toBe(false);
    // Refused by the server: it wrote nothing, so the row is right.
    await p.sendNumber(SHOP, helmet, 417, () => Promise.reject(new p.ApiError(403, 'No.'))).catch(() => undefined);
    expect(p.unknownRows.has('helmet')).toBe(false);
  });

  it('another number kept (a newer one was there first) is the answer, and the one typed is not taken as saved', async () => {
    const p = await openPage();
    expect(await p.sendNumber(SHOP, helmet, 417, async () => ({ qty: 418 }))).toBe(418);
    expect(p.unsaved(SHOP)).toMatchObject([{ text: '417', failed: true }]);
    expect(await p.sendNumber(SHOP, helmet, 417, async () => ({ qty: null }))).toBeNull();
    // An answer with no number in it: what was sent.
    expect(await p.sendNumber(SHOP, helmet, 417, async () => ({}))).toBe(417);
    expect(p.unsaved(SHOP)).toEqual([]);
  });
});

describe('black-box QA — a slow save, and the page the person is on', () => {
  it('nobody has answered for it: it is given time, then its row alone is read; one typed again meanwhile is left alone', async () => {
    vi.useFakeTimers();
    try {
      const p = await openPage();
      const sent = { ...helmet, at: Date.now() };
      p.keepUnsaved(SHOP, sent);
      p.keepUnsaved(SHOP, { ...sent, id: 'bat' });
      const read = vi.fn(async () => ({ rows: [row('helmet', 417)] }));
      const looked = p.lookAgain(SHOP, p.unsaved(SHOP), read);
      await vi.advanceTimersByTimeAsync(5900);
      expect(read).not.toHaveBeenCalled();
      p.keepUnsaved(SHOP, { ...sent, id: 'bat', text: '9', at: Date.now() });
      await vi.advanceTimersByTimeAsync(200);
      const { left, rows } = await looked;
      expect(read).toHaveBeenCalledWith(['helmet', 'bat']);
      expect(left).toEqual([sent]);
      // It had arrived: nothing to say.
      expect(p.afterOpening(left, rows, idle)).toEqual(nothing);
      // Known to have failed: no wait. A read that fails tells nothing more.
      const failed = { ...sent, failed: true as const };
      p.keepUnsaved(SHOP, failed);
      expect(await p.lookAgain(SHOP, [failed], () => Promise.reject(new TypeError('Failed to fetch')))).toEqual({ left: [failed], rows: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('kept per person: another one on the same tab reads nothing, and no number of a person is in the key', async () => {
    const p = await openPage();
    const asha = p.keptUnder({ tenantId: 't1', phone: '+919800000001' });
    expect(asha).toBe(p.keptUnder({ tenantId: 't1', phone: '+919800000001' }));
    expect(asha).not.toContain('98000');
    p.keepUnsaved(asha, helmet);
    for (const other of [{ tenantId: 't1', phone: '+919800000002' }, { tenantId: 't2', phone: '+919800000001' }, null]) expect(p.unsaved(p.keptUnder(other))).toEqual([]);
  });

  it('the page is told when what is kept changes', async () => {
    const p = await openPage();
    const told = vi.fn();
    window.addEventListener(p.UNSAVED_CHANGED, told);
    p.keepUnsaved(SHOP, helmet);
    p.forgetUnsaved(SHOP, 'helmet');
    expect(told).toHaveBeenCalledTimes(2);
  });
});

describe('sign-out', () => {
  it('a number still on its way, and the one behind it, are waited for: the session ends after them, not before (review, 2026-12-29)', async () => {
    await openPage();
    const { orderSaves } = await import('./order-saves');
    const { signOut } = await import('../../lib/sign-out');
    const order: string[] = [];
    vi.stubGlobal('window', Object.assign(new EventTarget(), { sessionStorage: session, localStorage: local, location: { assign: vi.fn() } }));
    vi.stubGlobal('document', { activeElement: { blur: () => order.push('left the field') } });
    vi.stubGlobal('sessionStorage', session);
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('fetch', async () => {
      order.push('logout');
      return new Response(null, { status: 204 });
    });
    const save = (what: string, then?: () => void) => {
      const one: Promise<void> = new Promise<void>((done) => setTimeout(done, 20)).then(() => {
        order.push(what);
        then?.();
        orderSaves.all.delete(one);
      });
      orderSaves.all.add(one);
    };
    save('417', () => save('418'));
    await signOut();
    expect(order).toEqual(['left the field', '417', '418', 'logout']);
  });
  it('takes what To buy keeps with it, also what a closing page keeps after that', async () => {
    const page = await openPage();
    page.keepUnsaved(SHOP, helmet);
    const { stampTyped, KEPT_AT } = await import('./order-saves');
    const { UNSAVED_PREFIX } = page;
    stampTyped();
    session.setItem('growza.other', '1');
    const win = Object.assign(new EventTarget(), { sessionStorage: session, localStorage: local, location: { assign: vi.fn() } });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', { activeElement: null });
    vi.stubGlobal('sessionStorage', session);
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
    const { signOut } = await import('../../lib/sign-out');
    const left = () => [session.getItem(UNSAVED_PREFIX + SHOP), local.getItem(KEPT_AT)];
    expect(left().every((x) => x !== null)).toBe(true);
    await signOut();
    expect(left()).toEqual([null, null]);
    expect(session.getItem('growza.other')).toBe('1');
    expect(win.location.assign).toHaveBeenCalledWith('/login');
    page.keepUnsaved(SHOP, helmet);
    stampTyped();
    win.dispatchEvent(new Event('pagehide'));
    expect(left()).toEqual([null, null]);
  });
});
