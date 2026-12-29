import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Blind QA, 29 Dec 2026 — the delete was refused, the question came back with the new number, and a second tap 300 ms later deleted with
 * it. Nobody can read that fast: after a refusal the yes takes no tap for a second.
 *
 * There is no DOM in these tests, so `react` is four small functions here: state, a ref and an effect, kept from one `render` to the next.
 */
const hooks = vi.hoisted(() => {
  type Cell = { value?: unknown; deps?: readonly unknown[]; clean?: (() => void) | void };
  const cells: Cell[] = [];
  let at = 0;
  let after: Array<() => void> = [];
  const cell = (first: () => unknown) => {
    const i = at++;
    return (cells[i] ??= { value: first() });
  };
  return {
    start: () => ((at = 0), (after = [])),
    flush: () => after.forEach((run) => run()),
    reset: () => (cells.length = 0),
    react: {
      useState: (first: unknown) => {
        const c = cell(() => first);
        return [c.value, (v: unknown) => (c.value = v)];
      },
      useRef: (first: unknown) => cell(() => ({ current: first })).value,
      useEffect: (run: () => void | (() => void), deps: readonly unknown[]) => {
        const c = cell(() => undefined);
        if (c.deps && c.deps.every((d, i) => Object.is(d, deps[i]))) return;
        after.push(() => {
          c.clean?.();
          c.deps = deps;
          c.clean = run();
        });
      },
    },
  };
});
vi.mock('react', () => hooks.react);
const { useReadFirst } = await import('./use-read-first');

const render = (words: string, busy = false) => {
  hooks.start();
  const got = useReadFirst(words, busy);
  hooks.flush();
  return got;
};

beforeEach(() => {
  vi.useFakeTimers();
  hooks.reset();
});
afterEach(() => vi.useRealTimers());

describe('after a refusal the new numbers are read before a yes counts', () => {
  it('a question just opened is not held, nor when its sizes arrive', () => {
    expect(render('9').held).toBe(false);
    expect(render('9 S (5), M (4)').held).toBe(false);
  });

  it('refused: a tap 300 ms after the new number is ignored, one after a second counts', () => {
    render('8').lookAgain();
    expect(render('8', true).held, 'from the refusal on').toBe(true);
    expect(render('5').held).toBe(true);
    vi.advanceTimersByTime(300);
    expect(render('5').held).toBe(true);
    vi.advanceTimersByTime(700);
    expect(render('5').held).toBe(false);
  });

  it('the time does not run while the list is being read, and starts again when the sizes come', () => {
    render('9').lookAgain();
    render('9', true);
    vi.advanceTimersByTime(5000);
    expect(render('9').held).toBe(true);
    vi.advanceTimersByTime(900);
    expect(render('9 S (6), M (3)').held).toBe(true);
    vi.advanceTimersByTime(900);
    expect(render('9 S (6), M (3)').held).toBe(true);
    vi.advanceTimersByTime(100);
    expect(render('9 S (6), M (3)').held).toBe(false);
  });

  it('refused a second time with the same words: held again; opened new: not held', () => {
    render('9').lookAgain();
    render('9');
    vi.advanceTimersByTime(1000);
    const read = render('9');
    expect(read.held).toBe(false);
    read.lookAgain();
    const again = render('9');
    expect(again.held).toBe(true);
    again.fresh();
    expect(render('9').held).toBe(false);
  });
});

describe('the four questions use it', () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const list = read('./ProductsList.tsx');
  const bulk = read('./BulkEditProductsModal.tsx');
  const dialog = read('../components/ConfirmDialog.tsx');

  it('a product and a category: each refusal starts it, each new question is free of it', () => {
    for (const asks of ['askProductAgain', 'askCategoryAgain']) expect(list).toMatch(new RegExp(`const ${asks} = async \\(gone: \\w+, refusal: unknown\\) => \\{\\s*readFirst\\.lookAgain\\(\\);`));
    expect(list.match(/held=\{readFirst\.held \|\| \(lost && reading\)\}/g)).toHaveLength(2);
    expect(list.match(/readFirst\.fresh\(\);/g)).toHaveLength(2);
  });

  it('"Edit / Delete": a row, everything shown, a category', () => {
    expect(bulk).toContain('latest.current.lookAgain();');
    for (const asks of ['askShownAgain', 'askCategoryAgain']) expect(bulk).toMatch(new RegExp(`const ${asks} = async \\([^)]*\\) => \\{\\s*readFirst\\.lookAgain\\(\\);`));
    expect(bulk.match(/busy \|\| readFirst\.held \? undefined : void/g)).toHaveLength(2);
    expect(bulk.match(/readFirst\.fresh\(\);/g)).toHaveLength(3);
  });

  it('the button keeps the focus: `aria-disabled`, never `disabled`; the dialog that lost it to `busy` starts from Cancel again', () => {
    expect(dialog).toContain('aria-disabled={held || undefined}');
    expect(dialog).toContain('onClick={held ? undefined : onConfirm}');
    expect(dialog).toContain('if (held && !busy && !dialogRef.current?.contains(document.activeElement)) cancelRef.current?.focus();');
    const bar = bulk.slice(bulk.indexOf('className="bulk-confirm-bar"'), bulk.indexOf('banner banner-danger'));
    expect(bar).not.toMatch(/\sdisabled=/);
  });
});
