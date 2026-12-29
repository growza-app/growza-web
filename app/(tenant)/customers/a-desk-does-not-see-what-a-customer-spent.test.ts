import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mayExportCustomers, seesCost } from '../lib/nav-policy';
import type { Areas, PageGrid } from '../lib/areas';
import { formatMoney } from '../lib/format';
import { callListSort, cardRowShown, historySumsShown, orderForViewer, spentWords } from '../lib/customer-spend';

/**
 * Owner, 29 Dec 2026 — "hide Total spent from the cashier". What a customer has spent is the sales, and it is shown to whoever is
 * sent the sales: one rule, the one that keeps a product's cost from the desk (`seesCost`, the API's `viewerSeesCost`).
 *
 * For anyone else there is no Total spent column, no "Spent the most" order, no amount on a phone's card and no lifetime total or
 * average on the customer's card — decided from the session, so an older API that still sends the figure is hidden too. The API
 * leaves it out as well (growza: `a-desk-cannot-take-the-customer-list.integration.test.ts`).
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const list = read('CustomersClient.tsx');
const card = read('../components/ClientProfileCard.tsx');
const shopWith = (pages: PageGrid): Areas => ({ bookings: false, services: false, shop: true, stock: true, pages });

/** The retail vertical's own roles, as `/me` sends their pages (retail.v1.json `role_templates`). */
const MANAGER: PageGrid = { bookings: 'manage', clients: 'manage', services: 'manage', offers: 'manage', staff: 'manage', attendance: 'manage', reports: 'manage', settings: 'manage' };
const DESK: PageGrid = { bookings: 'manage', clients: 'manage', services: 'view', attendance: 'view' };

describe('who is shown what a customer has spent', () => {
  it('the owner, a manager, and a role the owner opened Reports to — as before', () => {
    expect(seesCost('owner')).toBe(true);
    expect(seesCost(null)).toBe(true);
    expect(seesCost('manager', [], shopWith(MANAGER))).toBe(true);
    expect(seesCost('manager')).toBe(true);
    expect(seesCost('receptionist', [], shopWith({ ...DESK, reports: 'view' }))).toBe(true);
  });

  it('not a cashier on the shop’s Desk role, nor a front desk from before roles', () => {
    expect(seesCost('receptionist', [], shopWith(DESK))).toBe(false);
    expect(seesCost('receptionist', [])).toBe(false);
    expect(seesCost('receptionist')).toBe(false);
  });

  it('the one login the two rules part on: a receptionist with the owner’s Sales tab sees the spend and still has no Export', () => {
    expect(seesCost('receptionist', ['sales'])).toBe(true);
    expect(mayExportCustomers('receptionist')).toBe(false);
    // Everyone who is drawn Export is shown the spend, so the file's Total spent column is never empty.
    for (const [role, areas] of [['owner', undefined], ['manager', undefined], ['manager', shopWith(MANAGER)], ['receptionist', shopWith({ ...DESK, reports: 'view' })]] as const) {
      expect(mayExportCustomers(role, areas)).toBe(true);
      expect(seesCost(role, [], areas)).toBe(true);
    }
  });
});

describe('the order of the list', () => {
  it('"spent the most" is the spend: for a viewer without it the list opens last seen first, whichever way was asked', () => {
    expect(orderForViewer('spent', 'desc', false)).toEqual({ sort: 'recent', direction: 'desc' });
    expect(orderForViewer('spent', 'asc', false)).toEqual({ sort: 'recent', direction: 'desc' });
  });

  it('every other order is the viewer’s own, and the owner keeps "spent" both ways', () => {
    expect(orderForViewer('name', 'asc', false)).toEqual({ sort: 'name', direction: 'asc' });
    expect(orderForViewer('visits', 'desc', false)).toEqual({ sort: 'visits', direction: 'desc' });
    expect(orderForViewer('spent', 'asc', true)).toEqual({ sort: 'spent', direction: 'asc' });
    expect(orderForViewer('spent', 'desc', true)).toEqual({ sort: 'spent', direction: 'desc' });
  });

  it('a drifted band opens biggest spender first only for whoever sees the spend', () => {
    expect(callListSort(true)).toBe('spent');
    expect(callListSort(false)).toBe('recent');
  });
});

describe('an amount is never "₹NaN"', () => {
  it('a row without the figure is a dash', () => {
    for (const none of [undefined, null, '', 'abc']) {
      expect(spentWords(none, formatMoney)).toBe('—');
      expect(spentWords(none, formatMoney)).not.toContain('NaN');
    }
  });

  it('a row with it reads as it always did — zero included, which means "never spent"', () => {
    expect(spentWords('299800', formatMoney)).toBe(formatMoney('299800'));
    expect(spentWords(299800, formatMoney)).toBe(formatMoney('299800'));
    expect(spentWords('0', formatMoney)).toBe(formatMoney('0'));
  });
});

describe('the Customers screen', () => {
  it('asks the one rule, from the session', () => {
    expect(list).toMatch(/const seesSpend = useSeesCost\(\);/);
    expect(read('../components/SessionProvider.tsx')).toMatch(/export function useSeesCost\(\): boolean \{\s*const session = useSession\(\);\s*return seesCost\(/);
  });

  it('draws the Total spent heading and its cell together or not at all, so the table has no gap', () => {
    expect(list).toMatch(/\{seesSpend \? <SortableTh col="spent" label=\{t\('colTotalSpent'\)\} sort=\{sort\} direction=\{direction\} onSort=\{setSortColumn\} numeric \/> : null\}/);
    expect(list).toMatch(/\{seesSpend \? <td>\{spentWords\(c\.totalSpentMinor, formatMoney\)\}<\/td> : null\}/);
    // Nowhere is the figure drawn without asking.
    expect(list.match(/c\.totalSpentMinor/g)).toHaveLength(4);
    expect(list).not.toMatch(/formatMoney\(c\.totalSpentMinor\)/);
  });

  it('on a wide desk the table is one column fewer, and its sheet — which counts columns — is told so', () => {
    expect(list).toMatch(/<div className=\{`card cust-desk-table\$\{seesSpend \? '' : ' cust-desk-nospend'\}`\}>/);
    const css = read('../styles/79-desk-clients.css');
    const own = css.slice(css.indexOf('Owner, 29 Dec 2026'));
    const table = String.raw`\.cust-desk-table\.cust-desk-nospend:not\(:has\(th:nth-child\(6\)\)\)`;
    // The bold was Total spent's: a shop's Phone (now second from last) is not drawn as the figure.
    expect(own).toMatch(new RegExp(String.raw`${table} tbody td:nth-last-child\(2\) \{\s*font-weight: inherit;`));
    // A shop's three columns: Last seen is the third, at its own width and not Total spent's.
    expect(own).toMatch(new RegExp(String.raw`${table}:not\(:has\(th:nth-child\(5\)\)\) th:nth-child\(3\) \{\s*width: 8\.5rem;`));
    // Five columns where bookings are taken: "Last booking" stays folded away, as in the six.
    expect(own).toMatch(new RegExp(String.raw`${table}:has\(th:nth-child\(5\)\) th:nth-child\(3\),\s*${table}:has\(th:nth-child\(5\)\) td:nth-child\(3\) \{\s*display: none;`));
    // After every rule it answers.
    expect(css.indexOf('Owner, 29 Dec 2026')).toBeGreaterThan(css.lastIndexOf('Laptop sweep 2026-11-22'));
  });

  it('a phone’s card (344px) has no amount beside the name and does not read one out', () => {
    expect(list).toMatch(/\{seesSpend \? <span className="cust-card-amt">\{spentWords\(c\.totalSpentMinor, formatMoney\)\}<\/span> : null\}/);
    // The name may be written either way (a walk-in with no name reads as its number, `nameOrNumber`): what is pinned is that the
    // amount is read out only behind `seesSpend`, and that the other arm is the name alone.
    const name = String.raw`(?:c\.name \?\? t\('unnamed'\)|nameOrNumber\(c\.name, c\.waPhone, t\('unnamed'\)\))`;
    expect(list).toMatch(new RegExp(String.raw`aria-label=\{seesSpend \? ` + '`' + String.raw`\$\{${name}\}, \$\{t\('spent', \{ amount: spentWords\(c\.totalSpentMinor, formatMoney\) \}\)\}` + '`' + String.raw` : \(?${name}\)?\}`));
    expect(list.match(/t\('spent', \{ amount: /g)).toHaveLength(1);
    // The name takes the line: it is the flexible one, the amount was the fixed one.
    const css = read('../styles/32-customers.css');
    expect(css).toMatch(/\.cust-card-name \{\s*flex: 1;/);
    expect(css).toMatch(/\.cust-card-amt \{\s*flex: none;/);
  });

  it('the Filter menu’s "Spent the most" is not offered', () => {
    expect(list).toMatch(/\)\.filter\(\(order\) => seesSpend \|\| order\.key !== 'spent'\)\.map\(\(order\) => \(/);
  });

  it('never orders by spend on its own: arriving by a link, going Back, or picking a band', () => {
    expect(list).toMatch(/const arrived = orderForViewer\(initialSort \?\? 'recent', initialDirection \?\? 'desc', seesSpend\);/);
    expect(list).toMatch(/useState<CustomerSort>\(arrived\.sort\)/);
    expect(list).toMatch(/useState<SortDirection>\(arrived\.direction\)/);
    expect(list).toMatch(/const next = orderForViewer\(\(params\.get\('sort'\) \?\? 'recent'\) as CustomerSort, params\.get\('dir'\) === 'asc' \? 'asc' : 'desc', seesSpend\);/);
    expect(list).not.toMatch(/setSort\('spent'\)/);
    expect(list.match(/callListSort\(seesSpend\)/g)).toHaveLength(2);
  });
});

describe('the customer card', () => {
  it('draws the lifetime total only for whoever sees the spend; Visits then takes the whole line', () => {
    expect(card).toMatch(/const seesSpend = useSeesCost\(\);/);
    expect(card).toMatch(/\{seesSpend \? \(\s*<div>\s*<span>\{c\.totalSpent\}<\/span>\s*<strong>\{profile \? spentWords\(profile\.lifetimeSpendMinor, formatMoney\) : '—'\}<\/strong>\s*<\/div>\s*\) : null\}/);
    expect(card.match(/c\.totalSpent\b/g)).toHaveLength(1);
    expect(card).not.toMatch(/formatMoney\(String\(profile\.lifetimeSpendMinor\)\)/);
    // The two figures share the line as equals, so one alone fills it.
    expect(read('../styles/65-narrower-viewports.css')).toMatch(/\.cpc-summary \{ display: flex; gap: 10px; \}\s*\.cpc-summary > div \{\s*flex: 1;/);
  });

  it('leaves out the average made from it, also when an older API still sends the row', () => {
    expect(cardRowShown('avgSpend', false)).toBe(false);
    expect(cardRowShown('spent', false)).toBe(false);
    expect(cardRowShown('avgSpend', true)).toBe(true);
    for (const kept of ['lastVisit', 'favourite', 'topProvider', 'interval', 'cancelRate', 'since', 'nextVisit']) expect(cardRowShown(kept, false)).toBe(true);
    expect(card).toMatch(/if \(!cardRowShown\(row\.label, seesSpend\)\) return false;/);
  });

  it('keeps what the desk needs: the last bills with what was paid, and the points', () => {
    expect(card).toMatch(/<strong>\{formatMoney\(String\(visit\.amountMinor\)\)\}<\/strong>/);
    expect(card).toMatch(/<strong>\{c\.pointsCount\(rewards\.balance\)\}<\/strong>/);
  });

  it('the types say the figure may be absent, so no screen can draw it without asking', () => {
    expect(read('../lib/api-types.ts')).toMatch(/totalSpentMinor\?: string;/);
    expect(read('../lib/report-types.ts')).toMatch(/visits: number;\s*\/\*\*[^\n]*\*\/\s*lifetimeSpendMinor\?: number;\s*rows: ClientProfileRow\[\];/);
  });
});

/**
 * Re-review, 29 Dec 2026 — the card's "View bookings" opens Bookings on that one customer (`?customerId=`, lib/areas.ts). Under
 * its figures it said "₹X scheduled" and "₹X collected": over one person's whole history, what that person has spent.
 */
describe('Bookings opened on one customer', () => {
  const bookings = read('../appointments/BookingsList.tsx');

  it('a login that does not see the sales reads counts there, not the two sums', () => {
    expect(historySumsShown(false, true)).toBe(false);
    expect(bookings).toMatch(/const seesSpend = useSeesCost\(\);\s*const sumsShown = anyPricesShown && historySumsShown\(seesSpend, Boolean\(customerId\) \|\| q !== ''\);/);
    // …and so does the search box: a name typed over a year's list is that one customer's list too.
    expect(bookings).toMatch(/const inView = bookings\.filter\(\(b\) => matchesStaff\(b\) && matchesQuery\(b\)\);/);
    expect(bookings).toMatch(/\{sumsShown\s*\? t\('kpiScheduledSub', \{ amount: formatMoney\(String\(scheduledMinor\)\) \}\)\s*: `\$\{countIn\('confirmed'\)\}/);
    expect(bookings).toMatch(/\{sumsShown\s*\? t\('kpiCollectedSub', \{ amount: formatMoney\(String\(collectedMinor\)\) \}\)\s*: t\('bookingCount', \{ count: countIn\('completed'\) \}\)\}/);
    // The two sums are drawn nowhere else.
    expect(bookings.match(/scheduledMinor\)/g)).toHaveLength(1);
    expect(bookings.match(/collectedMinor\)/g)).toHaveLength(1);
  });

  it('the owner, a manager and a role with Reports keep the sums on a customer’s history', () => {
    expect(historySumsShown(true, true)).toBe(true);
  });

  it('the ordinary day or range list keeps its sums for everyone who had them, and each booking keeps its own amount', () => {
    expect(historySumsShown(false, false)).toBe(true);
    expect(historySumsShown(true, false)).toBe(true);
    // The Amount column and a row's price are the bill, not the total: still decided by `anyPricesShown` / `pricesShown` alone.
    expect(bookings).toContain('{anyPricesShown && <th>{hc.colAmount}</th>}');
    expect(bookings).toMatch(/\{pricesShown\(b\) \? formatMoney\(String\(bookingTotalMinor\(b\)\)\) : '—'\}/);
  });
});

/**
 * Re-review, 29 Dec 2026 — the first page of Customers is asked for on the server. With an API from before the fix, a link with
 * `?sort=spent` handed a desk that page biggest spender first, before the screen had settled the order.
 */
describe('the first page, asked for on the server', () => {
  const page = read('page.tsx');

  it('settles the order by the same rule as the screen, before it asks', () => {
    expect(page).toMatch(/const seesSpend = viewer \? seesCost\(\(viewer\.member\?\.role as MemberRole \| undefined\) \?\? null, viewer\.reportTabs, areasOf\(viewer\)\) : true;/);
    expect(page).toMatch(/const \{ sort, direction \} = orderForViewer\(askedSort, askedDirection, seesSpend\);/);
    expect(page.indexOf('orderForViewer(askedSort')).toBeLessThan(page.indexOf('api.customers({ status, sort, direction, limit: 20, offset: 0, location })'));
    expect(page.indexOf('api.customers({ status, sort, direction, limit: 20, offset: 0, location })')).toBeGreaterThan(0);
  });

  it('nothing reaches the API or the screen but the settled order', () => {
    expect(page).not.toMatch(/sort: askedSort|initialSort=\{askedSort\}|direction: askedDirection|initialDirection=\{askedDirection\}/);
    expect(page).toMatch(/initialSort=\{sort\}\s*initialDirection=\{direction\}/);
  });
});

describe('the line under the page title promises only what the login is shown (release test, 29 Dec 2026)', () => {
  it('a login with no spend is not told "how much they spent"', () => {
    expect(list).toContain("const subtitle = t(seesSpend ? 'subtitle' : 'subtitleNoSpend', { noun: lower });");
    expect(list).not.toMatch(/subtitle=\{t\('subtitle'/);
    expect(list.match(/subtitle=\{subtitle\}/g)).toHaveLength(3);
    for (const [lang, word] of [['en', /spent/i], ['hi', /खर्च/]] as const) {
      const words = JSON.parse(read(`../../../messages/${lang}.json`)).customers as Record<string, string>;
      expect(words.subtitle, lang).toMatch(word);
      expect(words.subtitleNoSpend, lang).toContain('{noun}');
      expect(words.subtitleNoSpend, lang).not.toMatch(word);
    }
  });
});
