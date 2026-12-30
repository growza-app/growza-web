/*
 * Next runs this before its own scripts. Jira GRW-800 — a step between two entries of one page is not for the router (`lib/back-closes.ts`),
 * and the browser calls what listens on the window in the order it came: only what is here comes before the router's own listener.
 */
declare global {
  interface Window {
    growzaFirstPop?: ((e: PopStateEvent) => void) | null;
    /** The address before this pop: during one, `location` is where it landed already. The router writes through here too. */
    growzaAddress?: string;
  }
}
const { history } = window;
const noted = () => void (window.growzaAddress = window.location.href);
for (const name of ['pushState', 'replaceState'] as const) {
  const write = history[name].bind(history);
  history[name] = (...entry) => {
    write(...entry);
    noted();
  };
}
noted();
window.growzaFirstPop = null;
window.addEventListener('popstate', (e) => {
  window.growzaFirstPop?.(e);
  noted();
});

export {};
