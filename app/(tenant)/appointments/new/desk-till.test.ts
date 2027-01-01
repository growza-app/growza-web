import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

/**
 * Jira GRW-572 — the till in three panels on a wide desk.
 *
 * It is `PayFlow` with room, not a third form: one state, one `pay()`, the same two writes. These pin the
 * seams that make that true, and the width rule that keeps phones and narrow laptops exactly as they were.
 */
const here = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const wrapper = here('./NewBookingClient.tsx');
const flow = here('./PayFlow.tsx');
const grid = here('./DeskServiceGrid.tsx');
const unpaid = here('./DeskUnpaid.tsx');
const css = here('../../styles/79-desk-till.css');
const globals = here('../../globals.css');

describe('the wide till', () => {
  it('is asked for only at the desktop tier, and decided in the same effect as the phone rule', () => {
    // Prod QA 2026-10-24 — followed on change, still decided together in one update.
    expect(wrapper).toContain("const wideMq = window.matchMedia('(min-width: 1101px)');");
    expect(wrapper).toContain("const phoneMq = window.matchMedia('(max-width: 860px)');");
    expect(wrapper).toMatch(/setWide\(wideMq\.matches\);\s*setLayout\(phoneMq\.matches/);
    expect(wrapper).toMatch(/if \(quick && layout === 'desk' && wide\) \{\s*return <PayFlow [^>]*wide \/>;/);
    // A booking settles on the wide till too, at the same width, and on the phone's flow below it.
    expect(wrapper).toMatch(/wide=\{wide && layout === 'desk'\}/);
    expect(css).toMatch(/^@media \(min-width: 1101px\) \{/m);
    expect(css).not.toMatch(/max-width: 860px/);
    expect(globals.indexOf('79-desk-till.css')).toBeGreaterThan(globals.indexOf('73-pay-flow.css'));
  });

  it('has three panels and no second save path', () => {
    for (const cls of ['pf-wide-left', 'pf-wide-mid', 'pf-wide-right']) expect(flow + grid).toContain(cls);
    expect(flow).toMatch(/<DeskUnpaid location=\{location\} timezone=\{timezone\}/);
    expect(flow).toMatch(/<DeskServiceGrid\s+services=\{ranked_all\}\s+countOf=\{countOf\}\s+onMore=\{addOne\}\s+onLess=\{oneLess\}/);
    // A package is lines with a `pkg`, sent as its legs plus the offer id; its legs never count on a tile.
    // Owner, 2026-10-15 — a bill may carry several packages: each leg names its own offer, nothing at the request level.
    expect(flow).toMatch(/\.\.\.\(l\.pkg \? \{ offerId: l\.pkg\.id \} : \{\}\)/);
    expect(flow).not.toMatch(/offerId: pkgOnBill/);
    // Owner, 2026-10-14 — nor does a product line (serviceId '') count on a service's tile.
    expect(flow).toMatch(/const countOf = \(serviceId: string\) => lines\.filter\(\(l\) => l\.serviceId === serviceId && !l\.pkg && !l\.product\)\.length;/);
    expect(flow).toMatch(/const amounts = spread\(baseAmounts\.map/);
    // Owner, 2026-11-15 — and the discount's % label ("Discount 10%") rides along.
    expect(flow).toMatch(/<BillRows\s+lines=\{lines\}\s+listMinor=\{listMinor\}\s+totalMinor=\{totalMinor\}\s+onLess=\{oneLess\}\s+onPrice=\{openRowKeypad\}\s+offLabel=/);
    // The payment tiles are one element drawn in two places; neither the grid nor the list writes anything.
    expect((flow.match(/\{payTiles\}/g) ?? []).length).toBe(2);
    for (const src of [grid, unpaid]) {
      expect(src).not.toMatch(/recordCounterSale|checkout\(/);
    }
    // The list opens the same addresses the token board and Bookings use.
    expect(unpaid).toMatch(/payTokenHref\(x\)/);
    expect(unpaid).toMatch(/payVisitHref\(\{ appointmentId: a\.id, startAt: a\.startAt \}, timezone\)/);
  });

  it('searches the way every other box does: by spelling, and by price', async () => {
    // The grid must go through lib/service-match, which is what answers "300" with the ₹300 service.
    expect(grid).toMatch(/matchItems\(\s*pool\.map\(\(s\) => \(\{ item: s, text: \[s\.name, s\.categoryName \?\? ''\], priceMinor: asMinor\(s\.priceMinor\) \}\)\)/);
    expect(grid).toMatch(/priceMinor: asMinor\(o\.comboPriceMinor\)/);
    expect(grid).not.toMatch(/toLowerCase\(\)\.includes/);
    const { matchItems, asMinor } = await import('../../lib/service-match');
    const menu = [
      { id: 'a', name: 'Haircut', priceMinor: '30000' },
      { id: 'b', name: 'Beard Trim', priceMinor: '15000' },
      { id: 'c', name: 'Gold Facial', priceMinor: '120000' },
    ];
    const find = (q: string) => matchItems(menu.map((s) => ({ item: s, text: [s.name], priceMinor: asMinor(s.priceMinor) })), q).map((s) => s.name);
    expect(find('300')).toEqual(['Haircut']);
    expect(find('1200')).toEqual(['Gold Facial']);
    expect(find('haircat')).toEqual(['Haircut']);
  });

  it('has the category chips the phone sheet has, under the search, with a count each', () => {
    expect(grid).toMatch(/const pool = kind \? services\.filter\(\(s\) => s\.categoryName === kind\) : services;/);
    expect(grid).toMatch(/className="pf-chips pf-wide-kinds"/);
    expect(grid).toMatch(/\{nv\.allServices\}/);
    expect(css).toMatch(/\.pf-wide-kinds \.pf-chip \{\s*min-height: 32px;/);
    // Owner, 2026-10-14 — one line that scrolls sideways, never a second row that pushes the tiles down.
    expect(css).toMatch(/\.pf-wide-kinds \{\s*flex-wrap: nowrap;\s*overflow-x: auto;/);
    expect(css).not.toMatch(/\.pf-wide-tabs,\s*\.pf-wide-kinds \{/);
    expect(grid).toMatch(/row\.addEventListener\('wheel', wheel, \{ passive: false \}\);/);
  });

  it('has no Simple / Full switch: it sells packages and adds clients itself (owner, 2026-10-14)', () => {
    const wideHeader = flow.slice(flow.indexOf('<div className="pf pf-wide">'), flow.indexOf('<div className="pf-wide-grid">'));
    expect(wideHeader).not.toMatch(/FormModeSwitch/);
    expect(wideHeader).toMatch(/<span className="pf-head-gap" aria-hidden="true" \/>\s*<\/header>/);
    // The phone keeps it: three taps still cannot sell a package.
    expect((flow.match(/<FormModeSwitch now="simple"/g) ?? []).length).toBe(1);
  });

  it('opens the whole bill as a card from a View details link (owner, 2026-10-14)', () => {
    const wide = flow.slice(flow.indexOf('<div className="pf pf-wide">'), flow.indexOf('/* ---------- ① What did they get? ---------- */', flow.indexOf('<div className="pf pf-wide">')));
    expect(wide).toMatch(/className="pf-wide-link" onClick=\{\(\) => setBillOpen\(true\)\}/);
    expect(wide).toMatch(/\{t\('onBill', \{ count: itemsOnBill\(lines\) \}\)\} · \{t\('viewDetails'\)\}/);
    expect(wide).toMatch(/\{billOpen && lines\.length > 0 \? \(\s*<BillCard/);
  });

  it('prices one row from a tap on its amount, and says the total can be changed (owner, 2026-10-14)', () => {
    const bill = here('./BillCard.tsx');
    expect(bill).toMatch(/export const lineMinor = \(l: BillLine\): number => l\.paidMinor \?\? l\.priceMinor;/);
    // Owner, 2026-12-29 — a row of two or more says "one": the figure typed is the price of one piece (`row-price.test.ts`).
    expect(bill).toMatch(/className="pf-bill-amount pf-bill-amount-tap" aria-label=\{t\(r\.count > 1 && \(r\.even \|\| r\.first\.product\) \? 'desk\.priceForOne' : 'desk\.priceFor', \{ name: r\.name \}\)\} onClick=\{\(\) => onPrice\(r\.key\)\}/);
    // Owner, 2026-12-29 — the row's figure is what EACH piece costs (it was the row's total, spread over its lines, from
    // 2026-10-14 until then); a package row sets the package price; the whole-bill override clears.
    // Done with the figure the keypad opened on writes nothing; a service row of unlike pieces still takes a total (`row-price.ts`).
    expect(flow).toMatch(/const setRowPrice = \(key: string, minor: number\) => \{[\s\S]{0,200}?if \(rowPiece\(lines, key\)\?\.nowMinor === minor\) return;\s*setLines\(\(prev\) => priceRow\(prev, key, minor\)\);\s*setOverride\(null\);\s*\};/);
    expect(flow).toMatch(/const out = lines\.map\(\(l\) => lineMinor\(l\)\);/);
    // Both bills offer it: the Desk's panel and card, and the phone's card.
    expect((flow.match(/onPrice=\{openRowKeypad\}/g) ?? []).length).toBe(3);
    expect(flow).toMatch(/className="pf-wide-total-edit">\s*<IconEdit \/>\s*\{t\('changeTotal'\)\}/);
    expect(en.payFlow.desk.priceFor).toMatch(/\{name\}/);
    expect(hi.payFlow.desk.priceFor).toMatch(/\{name\}/);
    expect(en.payFlow.desk.priceForOne).toMatch(/\{name\}/);
    expect(hi.payFlow.desk.priceForOne).toMatch(/\{name\}/);
  });

  it('keeps the phone keyboard rule: the search box lives in the grid file, not in PayFlow', () => {
    // Jira GRW-648 — a checkbox (the reward switch) raises no keyboard; a text field is what this forbids.
    for (const tag of flow.match(/<input[\s\S]*?\/>/g) ?? []) expect(tag).toMatch(/type="checkbox"/);
    expect((grid.match(/<input/g) ?? []).length).toBe(1);
    expect(grid).not.toMatch(/autoFocus/);
  });

  it('says it in both languages', () => {
    const e = en.payFlow.desk as Record<string, string>;
    const h = hi.payFlow.desk as Record<string, string>;
    expect(Object.keys(h).sort()).toEqual(Object.keys(e).sort());
    expect(e.search).toMatch(/\{count\}/);
    expect(h.search).toMatch(/\{count\}/);
  });
});

/** Owner, 2026-10-14 — three tabs, always: Services · Packages · Products. */
describe('the desk grid shows what a till sells', () => {
  it('Products is the third tab: the same tiles, how many are left instead of minutes, one line per unit on the bill', () => {
    const grid = here('DeskServiceGrid.tsx');
    expect(grid).toMatch(/onClick=\{\(\) => setTab\('products'\)\}>\s*\{t\(counted \? 'desk\.products' : 'desk\.menu'\)\}/);
    // QA round 3 (#11) — "N left" is what the till lets go: the stock less what is expired or held.
    // Jira GRW-804 (FR-2) — with no internet (asOf set) a tile at 0 says "0 left (as of 9:10 am)" instead.
    expect(grid).toMatch(/\{p\.stock <= 0 && asOf === null \? t\('outOfStock'\) : t\('left', \{ n: leftToSell\(p\) \}\)\}/);
    expect(flow).toMatch(/products=\{products\}\s+productCountOf=\{productCountOf\}\s+onMoreProduct=\{addSaying\}\s+onLessProduct=\{\(id\) => oneLess\(`p:\$\{id\}`\)\}/);
    // Grouped for the route: which, how many, what the line came to — and never among the service legs.
    expect(flow).toMatch(/const legs = lines\.flatMap\(\(l, i\) => \(l\.product \? \[\] : \[\{ serviceId: l\.serviceId, paidAmountMinor: amounts\[i\]!, \.\.\.\(l\.pkg \? \{ offerId: l\.pkg\.id \} : \{\}\) \}\]\)\);/);
    // Jira GRW-806 — and a booking paid with no internet, kept on the phone (`keepBooking`): three.
    expect((flow.match(/\.\.\.soldProducts,/g) ?? []).length).toBe(3);
    // Jira GRW-576 — a walk-in can buy a product alone (sent with noStylist); settling a booking or token still needs a service.
    expect(flow).toMatch(/const hasService = \(visit \|\| token\) \? lines\.some\(\(l\) => !l\.product\) : lines\.length > 0;/);
    expect(flow).toMatch(/stylistId && legs\.length > 0/);
    expect(flow).toMatch(/\{lines\.length > 0 \? t\('needService'\) : t\('pickOne'\)\}/);
    // A row across the menu, not the desks' vertical `.pf-wide-tabs` list (#250) the grid once borrowed.
    expect(grid).toMatch(/className="pf-chips pf-wide-menu-tabs" role="tablist"/);
    expect(grid).not.toMatch(/pf-wide-tabs"/);
    expect(grid).not.toMatch(/\{packages\.length > 0 \? \(\s*<div className="pf-chips pf-wide-tabs"/);
    expect(grid).toMatch(/packages\.length === 0 \? t\('desk\.noPackages'\) : t\('desk\.noMatch'\)/);
    for (const m of [en, hi]) {
      const desk = (m as { payFlow: { desk: Record<string, string> } }).payFlow.desk;
      expect(desk.products).toBeTruthy();
      expect(desk.soon).toBeTruthy();
      expect(desk.noPackages).toBeTruthy();
    }
  });
});
