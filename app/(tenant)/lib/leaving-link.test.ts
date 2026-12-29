import { describe, expect, it } from 'vitest';
import { leavingLink, type LinkClick } from './leaving-link';

/** QA, 29 Dec 2026 — which clicks take the person off a page with typed changes, so the question is asked for those and no others. */
const HERE = 'http://shop.localhost:3000/products/p1/sizes';
const click = (href: string | null, over: Partial<LinkClick> = {}, attrs: Record<string, string> = {}): LinkClick => {
  const a = href === null ? null : { href: new URL(href, HERE).href, target: attrs.target ?? '', hasAttribute: (n: string) => n in attrs };
  return { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target: { closest: () => a }, ...over };
};

describe('leavingLink', () => {
  it('a bottom tab, a menu link and the link back to the product leave the page', () => {
    for (const href of ['/', '/orders', '/products', '/products/p1/codes']) expect(leavingLink(click(href), HERE), href).not.toBeNull();
  });

  it('a click that is not on a link, or on a link to this page, does not', () => {
    expect(leavingLink(click(null), HERE)).toBeNull();
    expect(leavingLink(click('/products/p1/sizes#grid'), HERE)).toBeNull();
  });

  it('a new tab, a download and a call keep the page open', () => {
    for (const over of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) expect(leavingLink(click('/orders', over), HERE)).toBeNull();
    expect(leavingLink(click('/orders', {}, { target: '_blank' }), HERE)).toBeNull();
    expect(leavingLink(click('/file.csv', {}, { download: '' }), HERE)).toBeNull();
    expect(leavingLink(click('tel:+919876543210'), HERE)).toBeNull();
  });
});
