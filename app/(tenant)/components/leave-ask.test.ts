import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { run } from '../lib/run-component';

/**
 * Review, 29 Dec 2026 — "Discard your changes?" run for real (`LeaveAsk`, `ConfirmDialog`, the header's `BackButton`) against a history
 * that behaves like Chrome's: `back()` and `forward()` are answered later, and the phone's Back jumps over the entries of a page that
 * added one with no tap or key since the last Back (chromium: docs/history_manipulation_intervention.md). And like Next's: a
 * `router.refresh()` writes the entry's state again and drops what was not its own (app-router.js, HistoryUpdater). Its router hears each pop
 * and draws the page the entry's `tree` says; one of another load, with another root layout, it can only load anew (`loads`).
 */
const SIZES = '/products/p1/sizes';
interface Entry {
  path: string;
  state: Record<string, unknown> | null;
  skipped?: boolean;
  key: number;
}
let keys = 0;
const redrawn = new Set<() => void>();
function browser(paths: string[], opts: { navigationApi?: boolean } = {}) {
  let page = 'tree of load 1';
  const next = () => ({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: page });
  let loads = 0;
  let draws = 0;
  let writes = 0;
  const routed: string[] = [];
  let entries: Entry[] = paths.map((path) => ({ path, state: next(), key: ++keys }));
  let at = entries.length - 1;
  let touched = false;
  const kept = new Map<string, string>();
  let loadedAt = 0;
  const heard = new Map<string, Set<(e: unknown) => void>>();
  const on = (type: string, fn: (e: unknown) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(fn);
  const off = (type: string, fn: (e: unknown) => void) => void heard.get(type)?.delete(fn);
  const fire = (type: string, e: unknown = {}) => [...(heard.get(type) ?? [])].forEach((fn) => fn(e));
  const router = () => {
    routed.push(entries[at]!.path);
    if (entries[at]!.path.startsWith(SIZES) && entries[at]!.state?.__PRIVATE_NEXTJS_INTERNALS_TREE !== page) loads += 1;
  };
  const step = (by: number) => {
    if (!entries[at + by]) return;
    at += by;
    let stopped = false;
    const e = { stopImmediatePropagation: () => (stopped = true) };
    // As Chrome does for what happens on the window itself: in the order they came, whether they capture or not.
    for (const fn of [...(heard.get('popstate') ?? [])]) if (!stopped) fn(e);
  };
  const push = (path: string, state: Entry['state']) => {
    if (!touched) entries.forEach((e) => (e.skipped = true));
    entries = [...entries.slice(0, at + 1), { path, state: state?.__NA ? state : { ...entries[at]!.state, growzaSheet: undefined, ...state }, key: ++keys }];
    at += 1;
  };
  const history = {
    scrollRestoration: 'auto',
    get state() {
      return entries[at]!.state;
    },
    get length() {
      return entries.length;
    },
    pushState: (state: Entry['state'], _title = '', path = entries[at]!.path) => {
      writes += 1;
      push(path, state);
    },
    replaceState: (state: Entry['state'], _title = '', url?: string) => {
      writes += 1;
      // As Next's own `replaceState`: an address that is not from the router makes it draw, and what it then writes has no mark of ours.
      if (url && !state?.__NA) {
        draws += 1;
        entries[at]!.path = url.replace('http://shop.localhost', '');
        entries[at]!.state = next();
        for (const fn of redrawn) fn();
        return;
      }
      if (url) entries[at]!.path = url.replace('http://shop.localhost', '');
      entries[at]!.state = state?.__NA ? state : { ...next(), __PRIVATE_NEXTJS_INTERNALS_TREE: entries[at]!.state?.__PRIVATE_NEXTJS_INTERNALS_TREE, ...state };
    },
    back: () => void setTimeout(() => step(-1), 0),
    forward: () => void setTimeout(() => step(1), 0),
  };
  vi.stubGlobal('window', {
    history,
    location: { get href() {
      return `http://shop.localhost${entries[at]!.path}`;
    } },
    ...(opts.navigationApi === false ? {} : { navigation: { get canGoBack() {
      return at > 0;
    }, get currentEntry() {
      return { key: String(entries[at]!.key) };
    } } }),
    sessionStorage: { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => void kept.set(name, value) },
    get performance() {
      return { timeOrigin: loadedAt };
    },
    addEventListener: on,
    removeEventListener: off,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  });
  vi.stubGlobal('document', { addEventListener: on, removeEventListener: off, body: BODY });
  return {
    history,
    path: () => entries[at]!.path,
    /** A tap or a key: what the browser asks for before an entry counts. */
    touch: () => {
      touched = true;
      entries.forEach((e) => (e.skipped = false));
    },
    /** The phone's own Back. */
    pressBack: () => {
      let to = at - 1;
      while (to > 0 && entries[to]!.skipped) to -= 1;
      touched = false;
      if (to >= 0) step(to - at);
    },
    go: (path: string) => history.pushState(next(), '', path),
    /** Back in the app after a while (`LiveRefresh`): the router reads the page again. */
    refresh: () => void (entries[at]!.state = next()),
    /** The entries stay, the page is a new one: it writes itself on the entry it is on, and on no other. */
    reload: () => {
      heard.clear();
      page = `tree of load ${++keys}`;
      entries[at]!.state = { ...entries[at]!.state, ...next() };
      loadedAt = Date.now() + 60_000;
    },
    /** In the moment an entry was added: Chrome shows the state of that one, and stands on the one before it. */
    reloadAtOnce: () => {
      const { state } = entries[at]!;
      at -= 1;
      heard.clear();
      page = `tree of load ${++keys}`;
      entries[at]!.state = { ...state, ...next() };
      loadedAt = Date.now();
    },
    /** How often the router loaded the page anew, and which pops it heard. */
    loads: () => loads,
    /** What was written to the history, and how often that made the router draw. */
    wrote: () => ({ writes, draws }),
    routed: () => routed,
    /** Only the router listens. */
    unhear: () => {
      heard.clear();
      on('popstate', router);
    },
    /** The scripts of the page run: ours that Next runs first, and then its router. */
    start: async () => {
      await import('../../../instrumentation-client');
      on('popstate', router);
    },
    pressForward: () => step(1),
  };
}

let b: ReturnType<typeof browser>;
let push = (path: string) => b.go(path);
vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
const drawnIn: unknown[] = [];
const BODY = { theBody: true };
vi.mock('react-dom', () => ({
  createPortal: (node: unknown, box: unknown) => {
    drawnIn.push(box);
    return node;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: () => b.history.back(), push: (path: string) => push(path) }) }));
vi.mock('next-intl', async (real) => {
  const intl = await real<typeof import('next-intl')>();
  return { ...intl, useTranslations: (namespace: string) => intl.createTranslator({ locale: 'en', messages: en, namespace: namespace as never }) };
});
vi.mock('../../shared/a11y/useDialog', () => ({ useDialog: () => {} }));

// The mocked hooks are made once, before a "reload" gives the page's own files again.
await import('./LeaveAsk');

const QUESTION = 'Discard your changes?';
/** The page as the browser has just loaded it. */
async function load() {
  vi.resetModules();
  await b.start();
  const { LeaveAsk } = await import('./LeaveAsk');
  const { ConfirmDialog } = await import('./ConfirmDialog');
  const { BackButton } = await import('./BackButton');
  const props = { when: false };
  const page = run(LeaveAsk, props, { inside: [ConfirmDialog] });
  await page.settle();
  const becomes = async (when: boolean) => {
    b.touch();
    props.when = when;
    await page.settle();
  };
  return {
    type: () => becomes(true),
    saved: () => becomes(false),
    refresh: async () => {
      b.refresh();
      await page.settle();
    },
    asked: () => page.words().includes(QUESTION),
    back: async () => {
      b.pressBack();
      await page.settle();
    },
    press: async (name: string) => {
      b.touch();
      await page.press(name);
    },
    arrow: async () => {
      b.touch();
      await run(BackButton, {}).press('Back');
      await page.settle();
    },
  };
}

beforeEach(() => {
  b = browser(['/', '/products', SIZES]);
});

describe('Back with typed changes', () => {
  it('asks; Back again is Keep editing; and so on, with no tap between them', async () => {
    const page = await load();
    await page.type();
    for (const asked of [true, false, true, false]) {
      await page.back();
      expect(b.path()).toBe(SIZES);
      expect(page.asked()).toBe(asked);
    }
  });

  it('Keep editing keeps the page guarded, and Discard goes to the page before', async () => {
    const page = await load();
    await page.type();
    await page.back();
    await page.press('Keep editing');
    expect(page.asked()).toBe(false);
    await page.back();
    expect(page.asked()).toBe(true);
    await page.press('Discard');
    expect(b.path()).toBe('/products');
    expect(page.asked()).toBe(false);
  });

  it('nothing typed, or typed and saved: Back leaves at once', async () => {
    const page = await load();
    await page.type();
    await page.saved();
    await page.back();
    expect(b.path()).toBe('/products');
  });
});

it('a question the save has answered does not come back by itself with the next digit', async () => {
  const page = await load();
  await page.type();
  await page.back();
  expect(page.asked()).toBe(true);
  await page.saved();
  expect(page.asked()).toBe(false);
  await page.type();
  expect(page.asked()).toBe(false);
});

describe('after a reload with typed changes', () => {
  const reloaded = async () => {
    await (await load()).type();
    b.reload();
    return load();
  };
  it('nothing typed again: one Back leaves', async () => {
    const page = await reloaded();
    await page.back();
    expect(b.path()).toBe('/products');
  });
  it('typed again: Back asks and Discard leaves', async () => {
    const page = await reloaded();
    await page.type();
    await page.back();
    expect(page.asked()).toBe(true);
    await page.press('Discard');
    expect(b.path()).toBe('/products');
  });
});

describe('opened in a new tab, with nothing behind it', () => {
  beforeEach(() => {
    b = browser([SIZES]);
  });
  it('the header arrow goes Home after a save', async () => {
    const page = await load();
    await page.type();
    await page.saved();
    await page.arrow();
    expect(b.path()).toBe('/');
  });
  it('the arrow asks while something is typed, and Discard goes Home', async () => {
    const page = await load();
    await page.type();
    await page.arrow();
    expect(page.asked()).toBe(true);
    await page.press('Discard');
    expect(b.path()).toBe('/');
  });
  it('Discard goes Home after a reload too, and in a browser that cannot say what is behind', async () => {
    b = browser([SIZES], { navigationApi: false });
    await (await load()).type();
    b.reload();
    const page = await load();
    await page.type();
    await page.back();
    await page.press('Discard');
    expect(b.path()).toBe('/');
  });
});

it('with a page behind it, the header arrow goes there after a save', async () => {
  const page = await load();
  await page.type();
  await page.saved();
  await page.arrow();
  expect(b.path()).toBe('/products');
});

describe.each([true, false])('the app was left and opened again, so the page was read again (Navigation API: %s)', (navigationApi) => {
  beforeEach(() => {
    b = browser(['/', '/products', SIZES], { navigationApi });
  });
  it('Back still asks, Back again is Keep editing, and Discard leaves', async () => {
    const page = await load();
    await page.type();
    await page.refresh();
    for (const asked of [true, false, true]) {
      await page.back();
      expect(page.asked()).toBe(asked);
      await page.refresh();
    }
    await page.press('Discard');
    expect(b.path()).toBe('/products');
  });
  it('after a save one Back leaves', async () => {
    const page = await load();
    await page.type();
    await page.refresh();
    await page.saved();
    await page.back();
    expect(b.path()).toBe('/products');
  });
  it('after a reload one Back leaves', async () => {
    const page = await load();
    await page.type();
    await page.refresh();
    b.reload();
    await (await load()).back();
    expect(b.path()).toBe('/products');
  });
});

describe('a new tab in a browser that cannot say what is behind', () => {
  beforeEach(() => {
    b = browser([SIZES], { navigationApi: false });
  });
  it('the header arrow goes Home after a save, and after a reload of the saved page', async () => {
    const page = await load();
    await page.type();
    await page.saved();
    b.reload();
    await (await load()).arrow();
    expect(b.path()).toBe('/');
  });
  it('the arrow still asks while something is typed, and Discard goes Home', async () => {
    const page = await load();
    await page.type();
    await page.arrow();
    expect(page.asked()).toBe(true);
    await page.press('Discard');
    expect(b.path()).toBe('/');
  });
});

/* Jira GRW-800, review of 2026-12-30 — the router of the page the till opens with no internet asks too, for a button that forgot to. Asked
   twice, the bill was on Hold by then, and Stay left an empty till. */
describe('a till with no internet', () => {
  const TILL = en.payFlow.offline;
  const till = async () => {
    vi.resetModules();
    await b.start();
    const { LeaveAsk } = await import('./LeaveAsk');
    const { ConfirmDialog } = await import('./ConfirmDialog');
    const { leaveTill } = await import('../lib/no-internet');
    push = (path) => leaveTill(() => b.go(path));
    const page = run(LeaveAsk, { when: true, till: true }, { inside: [ConfirmDialog] });
    await page.settle();
    b.touch();
    return { page, leaveTill, asked: () => page.words().includes(TILL.leaveTitle) };
  };
  beforeEach(() => {
    b = browser([SIZES]);
    return () => void (push = (path) => b.go(path));
  });

  it('a button that puts the bill on Hold and goes: asked once, and it is on Hold only after Leave', async () => {
    const { page, leaveTill, asked } = await till();
    let held = 0;
    const leave = () => leaveTill(() => ((held += 1), push('/')));
    drawnIn.length = 0;
    leave();
    await page.settle();
    expect(asked()).toBe(true);
    expect(drawnIn.at(-1), 'on the page itself: the box of the till is hidden while the Queue is open').toBe(BODY);
    await page.press(TILL.leaveStay);
    expect([asked(), held]).toEqual([false, 0]);
    leave();
    await page.settle();
    await page.press(TILL.leaveGo);
    await page.settle();
    expect([asked(), held, b.path()]).toEqual([false, 1, '/']);
  });

  it('Back with no page behind it: asked once', async () => {
    const { page, asked } = await till();
    b.pressBack();
    await page.settle();
    expect(asked()).toBe(true);
    await page.press(TILL.leaveGo);
    await page.settle();
    expect([asked(), b.path()]).toEqual([false, '/']);
  });
});

/*
 * Browser run of 2026-12-30 (spec 68) — "Yes, same sale" closes its sheet, whose entry then comes off with `history.back()`, and the till heard
 * the person's own Back: "Stay on the till?" lay over the payment buttons. A sheet over a till that asks, and one more over that.
 */
describe.each([true, false])('sheets over a till with no internet (Navigation API: %s)', (navigationApi) => {
  const TILL = en.payFlow.offline;
  type Sheets = Record<string, 'open' | 'busy'>;
  const till = async (props: { offline: boolean; sheets: Sheets; second?: boolean }, again: boolean | 'at once' = false) => {
    if (again) b[again === true ? 'reload' : 'reloadAtOnce']();
    else b = browser(['/', SIZES], { navigationApi });
    vi.resetModules();
    await b.start();
    const { LeaveAsk } = await import('./LeaveAsk');
    const { ConfirmDialog } = await import('./ConfirmDialog');
    const { useBackCloses } = await import('../lib/back-closes');
    const closed: string[] = [];
    const close = (name: string) => {
      closed.push(name);
      const { [name]: _gone, ...rest } = props.sheets;
      props.sheets = rest;
    };
    function Sheet({ name, busy }: { name: string; busy: boolean }) {
      useBackCloses(busy ? undefined : () => close(name));
      return null;
    }
    const Till = () => [
      ...Object.entries(props.sheets).map(([name, how]) => createElement(Sheet, { key: name, name, busy: how === 'busy' })),
      createElement(LeaveAsk, { key: 'ask', when: props.offline, till: true }),
      // "Add items" is a second till over the first.
      props.second ? createElement(LeaveAsk, { key: 'second', when: props.offline, till: true }) : null,
    ];
    const page = run(Till, {}, { inside: [LeaveAsk, ConfirmDialog, Sheet] });
    const at = page.settle;
    const asked = () => page.words().split(TILL.leaveTitle).length - 1;
    await at();
    return {
      page,
      asked,
      open: () => Object.keys(props.sheets),
      /** A tap that changes what is open; `now`: the next one comes before the browser has answered. */
      tap: async (next: Partial<typeof props>, now = false) => {
        b.touch();
        Object.assign(props, next);
        page.words();
        if (!now) await at();
      },
      back: async () => {
        b.pressBack();
        await at();
      },
    };
  };
  type Till = Awaited<ReturnType<typeof till>>;
  /** Nothing is left over: one Back asks, Leave goes to the page before. */
  const asIfNoSheetWasThere = async (t: Till) => {
    expect([t.open(), t.asked(), b.path()]).toEqual([[], 0, SIZES]);
    b.touch();
    await t.back();
    expect([t.asked(), b.path()]).toEqual([1, SIZES]);
    await t.page.press(TILL.leaveGo);
    expect([t.asked(), b.path()]).toEqual([0, '/']);
  };

  it('a sheet closed by its own button asks nothing; the next Back does', async () => {
    const t = await till({ offline: true, sheets: {} });
    for (let i = 0; i < 3; i += 1) {
      await t.tap({ sheets: { twin: 'open' } });
      await t.tap({ sheets: {} });
      expect(t.asked()).toBe(0);
    }
    await asIfNoSheetWasThere(t);
  });

  it('Back with a sheet open closes that sheet only, the one on top first', async () => {
    const t = await till({ offline: true, sheets: {} });
    await t.tap({ sheets: { table: 'open' } });
    await t.tap({ sheets: { table: 'open', twin: 'open' } });
    await t.back();
    expect([t.open(), t.asked()]).toEqual([['table'], 0]);
    await t.back();
    await asIfNoSheetWasThere(t);
  });

  it('two sheets, the one on top closed by its button, then both at once', async () => {
    const t = await till({ offline: true, sheets: {} });
    await t.tap({ sheets: { table: 'open' } });
    await t.tap({ sheets: { table: 'open', twin: 'open' } });
    await t.tap({ sheets: { table: 'open' } });
    expect([t.open(), t.asked()]).toEqual([['table'], 0]);
    await t.tap({ sheets: { table: 'open', twin: 'open' } });
    await t.tap({ sheets: {} });
    await asIfNoSheetWasThere(t);
  });

  it.each([['in the same moment', false], ['before the browser has taken the first one off', true]])('a sheet closes and another opens %s', async (_when, late) => {
    for (const end of ['button', 'back']) {
      const t = await till({ offline: true, sheets: {} });
      await t.tap({ sheets: { twin: 'open' } });
      if (late) {
        await t.tap({ sheets: {} }, true);
        await new Promise((r) => setTimeout(r, 0));
      }
      await t.tap({ sheets: { opened: 'open' } });
      expect([t.open(), t.asked()], end).toEqual([['opened'], 0]);
      if (end === 'back') await t.back();
      else await t.tap({ sheets: {} });
      await asIfNoSheetWasThere(t);
    }
  });

  it('a sheet that is saving stays, and nothing is asked', async () => {
    const t = await till({ offline: true, sheets: {} });
    await t.tap({ sheets: { table: 'busy' } });
    await t.back();
    expect([t.open(), t.asked()]).toEqual([['table'], 0]);
    await t.tap({ sheets: {} });
    await asIfNoSheetWasThere(t);
  });

  it('the internet goes away while a sheet is open: Back is still the sheet’s', async () => {
    const t = await till({ offline: false, sheets: {} });
    await t.tap({ sheets: { twin: 'open' } });
    await t.tap({ offline: true });
    await t.back();
    await asIfNoSheetWasThere(t);
  });

  it('the internet comes back while a sheet is open: Back closes it, and the next Back leaves', async () => {
    const t = await till({ offline: true, sheets: {} });
    await t.tap({ sheets: { twin: 'open' } });
    await t.tap({ offline: false });
    await t.back();
    expect([t.open(), t.asked(), b.path()]).toEqual([[], 0, SIZES]);
    await t.back();
    expect(b.path()).toBe('/');
  });

  it('the page read again meanwhile: the same', async () => {
    const t = await till({ offline: true, sheets: {} });
    b.refresh();
    await t.tap({ sheets: { twin: 'open' } });
    b.refresh();
    await t.tap({ sheets: {} });
    b.refresh();
    await asIfNoSheetWasThere(t);
  });

  /*
   * Browser run of 2026-12-30 (spec 70, AC-7) — with a bill open and no internet the page was loaded again, and is another one then (`TillShell`).
   * The entry under the question is of the page before: the internet came back, the question's entry came off, and the router loaded the page
   * of that entry anew, under the bill.
   */
  describe('the page was loaded again on the entry of the question', () => {
    const reloaded = async (offline: boolean) => {
      await till({ offline: true, sheets: {} });
      const t = await till({ offline, sheets: {} }, true);
      b.touch();
      return t;
    };
    it('and the internet is back: the page stays as it is, and so with every sheet after it', async () => {
      const t = await reloaded(true);
      await t.tap({ offline: false });
      for (const end of ['button', 'back']) {
        await t.tap({ sheets: { twin: 'open' } });
        if (end === 'back') await t.back();
        else await t.tap({ sheets: {} });
      }
      expect([t.open(), b.path(), b.loads()]).toEqual([[], SIZES, 0]);
      await t.back();
      expect(b.path(), 'and one Back leaves').toBe('/');
    });
    // QA, 30 Dec 2026 — the internet went and the page was loaded again at once: when it was back the till was left, and its bill lost.
    it('in the moment that entry was added, and the internet is back: the till is not left', async () => {
      await till({ offline: true, sheets: {} });
      const t = await till({ offline: true, sheets: {} }, 'at once');
      b.touch();
      await t.tap({ offline: false });
      expect([b.path(), b.loads()]).toEqual([SIZES, 0]);
      await t.back();
      expect(b.path(), 'and one Back leaves').toBe('/');
    });
    it('and there is no internet: Back asks', async () => {
      const t = await reloaded(true);
      await t.back();
      expect([t.asked(), b.path(), b.loads()]).toEqual([1, SIZES, 0]);
      await t.page.press(TILL.leaveStay);
      await t.tap({ sheets: { twin: 'open' } });
      await t.back();
      expect([t.open(), t.asked(), b.loads()]).toEqual([[], 0, 0]);
    });
    it('and the internet was back by then, so nothing asks: Back and Forward stay on the page', async () => {
      const t = await reloaded(false);
      await t.back();
      expect([b.path(), b.loads()]).toEqual([SIZES, 0]);
      b.pressForward();
      await t.page.settle();
      expect([b.path(), b.loads()]).toEqual([SIZES, 0]);
    });
    it('and the till is closed later: the entries left behind are of the page that was there last', async () => {
      const t = await reloaded(true);
      await t.tap({ offline: false });
      b.pressForward();
      b.unhear();
      b.pressBack();
      expect([b.path(), b.loads()]).toEqual([SIZES, 0]);
    });
  });

  /*
   * Review of e0f4b8ea — a restaurant's till writes `?type=` on the entry it is on, and only there (`order-type-url.ts`): the entry below then
   * had another address, and the router heard the step to it.
   */
  describe('the order type is in the address of the entry on top only', () => {
    const TAKEAWAY = `${SIZES}?type=takeaway`;
    const takeaway = async (offline: boolean) => {
      const { writeOrderTypeToUrl } = await import('../lib/order-type-url');
      await till({ offline: true, sheets: {} });
      writeOrderTypeToUrl('takeaway');
      const t = await till({ offline, sheets: {} }, true);
      b.touch();
      return t;
    };
    it('the internet is back: the page stays, and its address still says takeaway', async () => {
      const t = await takeaway(true);
      await t.tap({ offline: false });
      expect([b.path(), b.loads(), b.routed()]).toEqual([TAKEAWAY, 0, []]);
      await t.tap({ sheets: { twin: 'open' } });
      await t.back();
      expect([t.open(), b.path(), b.loads()]).toEqual([[], TAKEAWAY, 0]);
      await t.back();
      expect(b.path(), 'and one Back leaves').toBe('/');
    });
    it('no internet: Back asks, and on Stay it is the same', async () => {
      const t = await takeaway(true);
      await t.back();
      await t.page.press(TILL.leaveStay);
      expect([t.asked(), b.path(), b.loads()]).toEqual([0, TAKEAWAY, 0]);
    });
    it('nothing asks: Back and Forward stay on the page and the type', async () => {
      const t = await takeaway(false);
      await t.back();
      expect([b.path(), b.loads()]).toEqual([TAKEAWAY, 0]);
      b.pressForward();
      expect([b.path(), b.loads()]).toEqual([TAKEAWAY, 0]);
    });
    it('changed on a sheet that is then closed: the later one', async () => {
      const { writeOrderTypeToUrl } = await import('../lib/order-type-url');
      const t = await takeaway(false);
      await t.tap({ sheets: { table: 'open' } });
      writeOrderTypeToUrl('delivery');
      await t.tap({ sheets: {} });
      expect(b.path()).toBe(`${SIZES}?type=delivery`);
    });
  });

  it.each(['?mode=queue', '?view=list', '?type=takeaway&status=paid'])('Back from %s of the same page is the router’s', async (query) => {
    const t = await till({ offline: false, sheets: {} });
    b.touch();
    b.go(`${SIZES}${query}`);
    b.touch();
    await t.back();
    expect([b.path(), b.routed()]).toEqual([SIZES, [SIZES]]);
  });

  it('it writes when something opens or closes, not at every draw, and no write makes the router draw', async () => {
    const t = await till({ offline: true, sheets: {} });
    // The router draws the page: LeaveAsk is drawn with it.
    redrawn.add(() => void t.page.words());
    b.refresh();
    await t.page.settle();
    await t.tap({ sheets: { table: 'open', twin: 'open' } });
    await t.tap({ sheets: {} });
    const { writes, draws } = b.wrote();
    expect(draws).toBe(0);
    expect(writes).toBeLessThan(12);
    await t.page.settle();
    expect(b.wrote().writes, 'forty draws later').toBe(writes);
    redrawn.clear();
  });

  it('Back to another page is the router’s own', async () => {
    const t = await till({ offline: false, sheets: {} });
    await t.back();
    expect([b.path(), b.routed()]).toEqual(['/', ['/']]);
  });

  it('the second till is closed: a button that leaves is still asked by the first', async () => {
    const t = await till({ offline: true, sheets: {}, second: true });
    await t.tap({ second: false });
    const { leaveTill } = await import('../lib/no-internet');
    const go = vi.fn();
    leaveTill(go);
    await t.page.settle();
    expect([t.asked(), go.mock.calls.length]).toEqual([1, 0]);
  });

  it('two tills, "Add items" over the first: asked once, and Leave leaves', async () => {
    const t = await till({ offline: true, sheets: {}, second: true });
    await t.tap({ sheets: { twin: 'open' } });
    await t.tap({ sheets: {} });
    await asIfNoSheetWasThere(t);
  });
});
