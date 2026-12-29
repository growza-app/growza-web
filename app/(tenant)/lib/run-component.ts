/**
 * Review, 29 Dec 2026 — runs a real component in a test, with no DOM: its hooks, its handlers and its requests. The tests here have no
 * jsdom, and a test that only reads the source cannot see that a delete was counted twice. For tests only; no screen imports it.
 *
 *   vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
 *   const screen = run(Component, props, { inside: [ConfirmDialog] });
 *
 * State, refs, memos and effects are kept from one draw to the next, for each component by its place. Only the component itself and the
 * ones in `inside` are run; any other one is left as it was written, with its props to read or call. A ref on an element holds a small
 * node that notes `focus` and `scrollIntoView`.
 */
type Cell = { value?: unknown; deps?: readonly unknown[]; clean?: (() => void) | void };
type Node = { type: unknown; props: Record<string, unknown>; words: string };
interface Place {
  cells: Cell[];
  nodes: Map<string, FakeNode>;
}
export interface FakeNode {
  props: Record<string, unknown>;
  scrolled: unknown[];
  focused: number;
}

let place: Place | null = null;
let at = 0;
let after: Array<() => void> = [];
let changed = false;

const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
const cell = (first: () => Cell): Cell => {
  const cells = place!.cells;
  return (cells[at++] ??= first());
};
const useEffect = (run: () => void | (() => void), deps?: readonly unknown[]) => {
  const c = cell(() => ({}));
  if (same(c.deps, deps)) return;
  after.push(() => {
    c.clean?.();
    c.deps = deps;
    c.clean = run();
  });
};
const useMemo = (make: () => unknown, deps?: readonly unknown[]) => {
  const c = cell(() => ({}));
  if (!same(c.deps, deps)) {
    c.value = make();
    c.deps = deps;
  }
  return c.value;
};
const hooks = {
  useState: (first: unknown) => {
    const c = cell(() => ({ value: typeof first === 'function' ? (first as () => unknown)() : first }));
    const set = (next: unknown) => {
      const value = typeof next === 'function' ? (next as (was: unknown) => unknown)(c.value) : next;
      if (Object.is(value, c.value)) return;
      c.value = value;
      changed = true;
    };
    return [c.value, set];
  },
  useRef: (first: unknown) => cell(() => ({ value: { current: first } })).value,
  useMemo,
  useCallback: (fn: unknown, deps?: readonly unknown[]) => useMemo(() => fn, deps),
  useEffect,
  useLayoutEffect: useEffect,
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useId: () => 'id',
};
export const withHooks = (real: object): object => ({ ...real, ...hooks });

export function run<P extends object>(component: (props: P) => unknown, props: P, opts: { inside?: readonly unknown[] } = {}) {
  const inside = new Set<unknown>([component, ...(opts.inside ?? [])]);
  const places = new Map<string, Place>();
  let nodes: Node[] = [];
  let live = new Set<string>();

  const draw = (el: unknown, path: string, owner: Place | null): string => {
    if (el === null || el === undefined || typeof el === 'boolean') return '';
    if (typeof el === 'string' || typeof el === 'number') return String(el);
    if (Array.isArray(el)) return el.map((e, i) => draw(e, `${path}/${(e as { key?: string } | null)?.key ?? i}`, owner)).join('');
    const { type, props: p } = el as { type: unknown; props: Record<string, unknown> };
    if (inside.has(type)) {
      const here = `${path}<${(type as { name: string }).name}>`;
      live.add(here);
      const mine = places.get(here) ?? { cells: [], nodes: new Map() };
      places.set(here, mine);
      const [wasPlace, wasAt] = [place, at];
      [place, at] = [mine, 0];
      const out = (type as (props: object) => unknown)(p);
      [place, at] = [wasPlace, wasAt];
      const node: Node = { type, props: p, words: '' };
      nodes.push(node);
      return (node.words = draw(out, here, mine));
    }
    const node: Node = { type, props: p, words: '' };
    nodes.push(node);
    node.words = draw(p.children, `${path}/c`, owner);
    const ref = p.ref as { current: unknown } | undefined;
    if (ref && typeof ref === 'object' && owner) {
      const known = owner.nodes.get(path) ?? { props: p, scrolled: [], focused: 0 };
      known.props = p;
      owner.nodes.set(path, known);
      ref.current = Object.assign(known, {
        focus: () => void (known.focused += 1),
        scrollIntoView: (how: unknown) => void known.scrolled.push(how),
        contains: () => true,
        querySelector: () => null,
      });
    }
    return node.words;
  };
  const flush = () => {
    for (let i = 0; i < 50; i += 1) {
      changed = false;
      nodes = [];
      live = new Set();
      after = [];
      draw({ type: component, props }, '', null);
      for (const [key, gone] of places) {
        if (live.has(key)) continue;
        for (const c of gone.cells) c.clean?.();
        places.delete(key);
      }
      for (const effect of after) effect();
      if (!changed) return;
    }
    throw new Error('It never stops drawing itself again');
  };
  const all = (type: unknown): Node[] => {
    flush();
    return nodes.filter((n) => n.type === type);
  };
  flush();
  return {
    all,
    /** Everything it says now. */
    words: () => all(component)[0]!.words,
    /** Lets the requests under way be answered, and draws again after each. */
    settle: async () => {
      for (let i = 0; i < 40; i += 1) {
        await new Promise((done) => setTimeout(done, 0));
        flush();
      }
    },
    /** The button with these words (or this label); a press does what its `onClick` does, or nothing where it is disabled. */
    button: (name: string | RegExp) => {
      const is = (s: unknown) => typeof s === 'string' && (typeof name === 'string' ? s === name : name.test(s));
      const found = all('button').filter((n) => is(n.words) || is(n.props['aria-label']));
      if (found.length !== 1) throw new Error(`${found.length} buttons say ${name}`);
      return found[0]!;
    },
    async press(name: string | RegExp) {
      const { props: p } = this.button(name);
      if (!p.disabled) (p.onClick as ((e: object) => void) | undefined)?.({ stopPropagation() {}, preventDefault() {} });
      // As the browser does: what the press changed is drawn before any request is answered.
      flush();
      await this.settle();
    },
  };
}
