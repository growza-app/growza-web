/** The parts of a click this reads, so the rule is tested without a browser. */
export interface LinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: unknown;
}
interface LinkLike {
  href: string;
  target: string;
  hasAttribute(name: string): boolean;
}

/** The link a click would leave this page by, or null: a new tab, a download, a call and a link to this same page all keep it open. */
export function leavingLink<L extends LinkLike = HTMLAnchorElement>(e: LinkClick, here: string): L | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const from = e.target as { closest?: (selector: string) => L | null } | null;
  const link = from?.closest?.('a[href]') ?? null;
  if (!link || link.hasAttribute('download') || (link.target !== '' && link.target !== '_self')) return null;
  const [to, now] = [new URL(link.href), new URL(here)];
  if (!/^https?:$/.test(to.protocol) || (to.origin === now.origin && to.pathname === now.pathname && to.search === now.search)) return null;
  return link;
}
