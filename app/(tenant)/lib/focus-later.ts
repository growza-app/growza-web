import { isTypingTarget } from './barcode-scan';

/**
 * Jira GRW-773 · GRW-774 — a focus asked for now and given one frame later, once React has drawn the row it points at
 * ("Stock came in": a product just picked, or the product a Save refused).
 *
 * A frame can come late: on a slow phone, or in a browser that draws nothing until the page changes again. Given then, the
 * focus took the cursor out of the field the person had moved into meanwhile, and what they typed next went into
 * "How many" instead (spec 11 at 344px: the price, or the GST, landed in the count and the Save bar never showed the total).
 * So a late focus is given only while nobody has moved into another field since it was asked for.
 */
export function mayFocusLate(asked: unknown, now: unknown, target: unknown): boolean {
  return now === target || now === asked || !isTypingTarget(now);
}

/** What `focusLater` reads from the page: the focused element, and the next frame. */
export type FocusLaterEnv = {
  active: () => unknown;
  frame: (run: () => void) => void;
};

const pageEnv = (): FocusLaterEnv => ({
  active: () => document.activeElement,
  frame: (run) => {
    requestAnimationFrame(() => run());
  },
});

/** Focus (and scroll to the middle) what `find` returns on the next frame — unless the person has moved into another field by then. */
export function focusLater(find: () => HTMLElement | null, env: FocusLaterEnv = pageEnv()): void {
  const asked = env.active();
  env.frame(() => {
    const el = find();
    if (!el || !mayFocusLate(asked, env.active(), el)) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}
