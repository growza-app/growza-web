/**
 * Jira GRW-808 — React's hooks, run without a DOM (this repo has no test renderer): a component is called as a function, its state and effects
 * are kept here, and the elements it returns are read as a tree. A test puts `hooks` in place of React's with `vi.mock('react', …)`.
 */
type Slot = { value?: unknown; deps?: readonly unknown[] | undefined; cleanup?: void | (() => void) };
let slots: Slot[] = [];
let cursor = 0;
let dirty = false;
let effects: Array<() => void> = [];

const changed = (a?: readonly unknown[], b?: readonly unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const slot = (): [Slot, boolean] => {
  const i = cursor++;
  const fresh = !slots[i];
  slots[i] ??= {};
  return [slots[i]!, fresh];
};
const memo = <T>(make: () => T, deps: readonly unknown[]): T => {
  const [s, fresh] = slot();
  if (fresh || changed(s.deps, deps)) Object.assign(s, { value: make(), deps });
  return s.value as T;
};

export const hooks = {
  useState<T>(initial: T | (() => T)) {
    const [s, fresh] = slot();
    if (fresh) {
      const set = (next: T | ((was: T) => T)) => {
        const now = (s.value as [T, unknown])[0];
        const value = typeof next === 'function' ? (next as (was: T) => T)(now) : next;
        if (Object.is(value, now)) return;
        s.value = [value, set];
        dirty = true;
      };
      s.value = [typeof initial === 'function' ? (initial as () => T)() : initial, set];
    }
    return s.value as [T, (next: T | ((was: T) => T)) => void];
  },
  useRef: <T>(initial: T) => memo(() => ({ current: initial }), []),
  useCallback: <T>(fn: T, deps: readonly unknown[]) => memo(() => fn, deps),
  useMemo: memo,
  useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
    const [s, fresh] = slot();
    if (!fresh && !changed(s.deps, deps)) return;
    s.deps = deps;
    effects.push(() => {
      s.cleanup?.();
      s.cleanup = fn();
    });
  },
};

export function mount<T>(component: () => T) {
  slots = [];
  let tree: T;
  const render = () => {
    cursor = 0;
    dirty = false;
    effects = [];
    tree = component();
    for (const run of effects) run();
  };
  render();
  return {
    get tree() {
      return tree;
    },
    /** Lets promises run and draws again, until nothing changes any more. */
    async settle() {
      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
        if (dirty) render();
      }
    },
    unmount() {
      for (const s of slots) s.cleanup?.();
      slots = [];
    },
  };
}

export type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && 'props' in x;

/** Every element under (and with) `at` that `match` keeps. */
export function findAll(at: unknown, match: (n: Node) => boolean, out: Node[] = []): Node[] {
  if (Array.isArray(at)) for (const x of at) findAll(x, match, out);
  else if (isNode(at)) {
    if (match(at)) out.push(at);
    findAll(at.props.children, match, out);
  }
  return out;
}
/** The words under `at`, as they would be read. */
export function textOf(at: unknown): string {
  if (typeof at === 'string' || typeof at === 'number') return String(at);
  if (Array.isArray(at)) return at.map(textOf).join('');
  if (!isNode(at)) return '';
  const inside = textOf(at.props.children);
  return typeof at.type === 'string' && !['span', 'strong', 'a', 'b'].includes(at.type) ? ` ${inside} ` : inside;
}
export const words = (at: unknown): string => textOf(at).replace(/\s+/g, ' ').trim();
export const classed = (name: string) => (n: Node) => typeof n.props.className === 'string' && n.props.className.split(' ').includes(name);
