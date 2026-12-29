import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mayExportCustomers } from '../lib/nav-policy';
import { API_MESSAGES_HI, localiseApiMessage } from '../lib/api-messages';
import type { Areas, PageGrid } from '../lib/areas';
import { customersFile, customersFileLine, everyRow, exportRefusal, NO_EXPORT_WORDS } from './customers-file';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/**
 * Retail QA, 29 Dec 2026 — a cashier on the shop's Desk role opened Customers, pressed Export, and the browser saved
 * `clients.csv` with every customer's name, phone and total spent.
 *
 * Export is the owner's and a manager's, and a role's only when the owner has opened Reports to it in "Who sees what". The
 * button is not drawn for anyone else, and the file is asked of a read the API refuses them (growza:
 * `a-desk-cannot-take-the-customer-list.integration.test.ts`), so hiding the button is not the only thing in the way.
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const list = read('CustomersClient.tsx');
const shopWith = (pages: PageGrid): Areas => ({ bookings: false, services: false, shop: true, stock: true, pages });

/** The retail vertical's own roles, as `/me` sends their pages (retail.v1.json `role_templates`). */
const MANAGER: PageGrid = { bookings: 'manage', clients: 'manage', services: 'manage', offers: 'manage', staff: 'manage', attendance: 'manage', reports: 'manage', settings: 'manage' };
const DESK: PageGrid = { bookings: 'manage', clients: 'manage', services: 'view', attendance: 'view' };
const STAFF: PageGrid = { attendance: 'view' };

describe('who is drawn Export on Customers', () => {
  it('the owner, and a session that cannot say who it is (read as the owner, as everywhere)', () => {
    expect(mayExportCustomers('owner')).toBe(true);
    expect(mayExportCustomers(null)).toBe(true);
    expect(mayExportCustomers(undefined)).toBe(true);
  });

  it('a manager: on the shop’s Manager role, and from before roles', () => {
    expect(mayExportCustomers('manager', shopWith(MANAGER))).toBe(true);
    expect(mayExportCustomers('manager')).toBe(true);
  });

  it('not a cashier on the Desk role — the login that walked away with the list', () => {
    expect(mayExportCustomers('receptionist', shopWith(DESK))).toBe(false);
  });

  it('not the Staff role, and not a front desk or a stylist from before roles', () => {
    expect(mayExportCustomers('staff', shopWith(STAFF))).toBe(false);
    expect(mayExportCustomers('receptionist')).toBe(false);
    expect(mayExportCustomers('staff')).toBe(false);
  });

  it('a desk the owner has opened Reports to in "Who sees what" — at See is enough, as the API asks', () => {
    expect(mayExportCustomers('receptionist', shopWith({ ...DESK, reports: 'view' }))).toBe(true);
    expect(mayExportCustomers('receptionist', shopWith({ ...DESK, reports: 'manage' }))).toBe(true);
  });

  it('needs Clients as well as Reports, and a stylist-like role never gets it whatever its pages say', () => {
    expect(mayExportCustomers('receptionist', shopWith({ reports: 'view' }))).toBe(false);
    expect(mayExportCustomers('manager', shopWith({ ...MANAGER, reports: 'none' }))).toBe(false);
    expect(mayExportCustomers('staff', shopWith(MANAGER))).toBe(false);
  });

  it('a salon’s receptionist given the Sales register is still not drawn it: that grant is the register, not this file', () => {
    // `mayExportCustomers` takes no report tabs at all, so the `sales` tab cannot reach it.
    expect(mayExportCustomers.length).toBe(2);
  });
});

describe('the Customers screen asks before drawing Export', () => {
  it('reads the one rule from the session', () => {
    expect(list).toMatch(/const mayExport = useMayExportCustomers\(\);/);
    expect(read('../components/SessionProvider.tsx')).toMatch(/return mayExportCustomers\(\(session\?\.role \?\? null\) as MemberRole \| null, session\?\.areas\);/);
  });

  it('gates every place Export is drawn: the wide desk, the tablet toolbar and the phone’s Filter menu', () => {
    // Two buttons and one menu line call the export; each sits inside a `mayExport ?` and nowhere else.
    expect(list.match(/void exportCsv\(\)/g)).toHaveLength(3);
    expect(list.match(/\{mayExport \? \(/g)).toHaveLength(3);
    expect(list.match(/\{mayExport \? \(\s*<button type="button" className="btn btn-ghost" onClick=\{\(\) => void exportCsv\(\)\}/g)).toHaveLength(2);
    expect(list).toMatch(/\{mayExport \? \(\s*<>\s*<span className="dropdown-sep cust-filter-export-sep" aria-hidden="true" \/>\s*<button\s*type="button"\s*role="menuitem"\s*className="dropdown-item dropdown-item-plain cust-filter-item cust-filter-export"/);
  });

  it('asks the file’s own read, never the list a desk may open', () => {
    expect(list).toMatch(/await everyRow\(\(offset\) => api\.customersExport\(/);
    expect(list).not.toMatch(/api\.customers\(\{ \.\.\.shown\.current/);
    const client = read('../lib/api.ts');
    expect(client).toMatch(/customersExport: \(args: CustomerListArgs = \{\}\) => get<CustomerPage>\(`\/api\/v1\/customers\/export\$\{customerListQuery\(args\)\}`\)/);
  });

  it('says a refusal in the API’s own plain words, in Hindi on a Hindi page', () => {
    const sentence = 'Your role cannot download this list. Ask the owner.';
    expect(API_MESSAGES_HI[sentence]).toBeTruthy();
    expect(localiseApiMessage(sentence, 'hi')).toBe('आपका रोल यह सूची डाउनलोड नहीं कर सकता। मालिक से कहें।');
    expect(localiseApiMessage(sentence, 'en')).toBe(sentence);
  });
});

describe('the file, in the business’s own words', () => {
  const cells = { name: 'Gurpreet Sandhu', phone: '98220 10000', lastDate: '12 Dec 2026', lastService: '', visits: '4', spent: '₹6,450', lastSeen: '17 days ago (Came recently)' };

  it('a shop saves customers.csv, says "Last order", and has no "Last service" column (a bill carries none)', () => {
    const file = customersFile(true);
    expect(file.fileName).toBe('customers.csv');
    const header = customersFileLine(file, { name: 'Name', phone: 'Phone', lastDate: file.lastDate, lastService: file.lastService ?? '', visits: 'Total visits', spent: 'Total spent', lastSeen: 'Last seen' });
    expect(header).toEqual(['Name', 'Phone', 'Last order', 'Total visits', 'Total spent', 'Last seen']);
    // A person's row has the same number of cells as the heading row.
    expect(customersFileLine(file, cells)).toEqual(['Gurpreet Sandhu', '98220 10000', '12 Dec 2026', '4', '₹6,450', '17 days ago (Came recently)']);
  });

  it('a salon keeps the file it had: clients.csv and its seven columns', () => {
    const file = customersFile(false);
    expect(file.fileName).toBe('clients.csv');
    const header = customersFileLine(file, { name: 'Name', phone: 'Phone', lastDate: file.lastDate, lastService: file.lastService ?? '', visits: 'Total visits', spent: 'Total spent', lastSeen: 'Last seen' });
    expect(header).toEqual(['Name', 'Phone', 'Last booking', 'Last service', 'Total visits', 'Total spent', 'Last seen']);
    expect(customersFileLine(file, { ...cells, lastService: 'Haircut' })).toHaveLength(7);
  });

  it('the screen takes the name and the headings from here, by whether the business is a shop', () => {
    expect(list).toMatch(/const file = customersFile\(useAreas\(\)\.shop\);/);
    expect(list).toMatch(/a\.download = file\.fileName;/);
    expect(list).not.toContain("'clients.csv'");
    expect(list).not.toContain("'Last booking'");
  });
});

/**
 * Code review, 29 Dec 2026 — a receptionist or a stylist with no role is stopped by the API's route list before the export's own
 * rule, with a bare `{ error: 'forbidden' }`. On this route that is the same refusal, so the screen says the same sentence.
 */
describe('a refusal with no sentence still says why', () => {
  const inHindi = (sentence: string) => localiseApiMessage(sentence, 'hi');
  const asIs = (sentence: string) => sentence;

  it('a 403 that carries the sentence shows it as it came (already in the page’s language)', () => {
    expect(exportRefusal({ status: 403, message: 'आपका रोल यह सूची डाउनलोड नहीं कर सकता। मालिक से कहें।', body: { error: 'forbidden', detail: NO_EXPORT_WORDS } }, inHindi)).toBe('आपका रोल यह सूची डाउनलोड नहीं कर सकता। मालिक से कहें।');
    // Another refusal's own words (the grid's) are not replaced.
    expect(exportRefusal({ status: 403, message: 'Your role does not let you do this.', body: { error: 'capability_denied', detail: 'Your role does not let you do this.' } }, asIs)).toBe('Your role does not let you do this.');
  });

  it('a bare 403 says the export’s sentence, not "You don’t have access" — in Hindi on a Hindi page', () => {
    expect(exportRefusal({ status: 403, message: 'You do not have access to this.', body: { error: 'forbidden' } }, asIs)).toBe(NO_EXPORT_WORDS);
    expect(exportRefusal({ status: 403, message: 'x', body: { error: 'forbidden' } }, inHindi)).toBe('आपका रोल यह सूची डाउनलोड नहीं कर सकता। मालिक से कहें।');
    expect(exportRefusal({ status: 403, message: 'x', body: null }, asIs)).toBe(NO_EXPORT_WORDS);
    expect(exportRefusal({ status: 403, message: 'x' }, asIs)).toBe(NO_EXPORT_WORDS);
  });

  it('anything that is not a refusal is left to "Could not make the file"', () => {
    expect(exportRefusal({ status: 500, message: 'Something went wrong.', body: { error: 'internal' } }, asIs)).toBeNull();
    expect(exportRefusal({ status: 400, message: 'bad', body: { error: 'bad' } }, asIs)).toBeNull();
    expect(list).toMatch(/const refused = e instanceof ApiError \? exportRefusal\(e, \(sentence\) => localiseApiMessage\(sentence, document\.documentElement\.lang\)\) : null;/);
    expect(list).toMatch(/setExportFailed\(refused \?\? t\('exportFailed'\)\);/);
  });
});

/**
 * Code review, 29 Dec 2026 — the file is read a page at a time while the shop goes on selling. A customer seen at the till between
 * two pages moves up the list, off a page not yet read: the file was saved without them and nobody was told.
 */
describe('the file is every row of the list, or no file', () => {
  type Person = { id: string };
  const people = (from: number, to: number): Person[] => Array.from({ length: to - from }, (_unused, i) => ({ id: `c${from + i}` }));
  /** A list of `total` people in pages of 100; `missing` are left out of what the pages hand back on the given reads. */
  const listOf = (total: number, lose: (read: number) => number) => {
    let reads = 0;
    const calls: number[] = [];
    const readPage = async (offset: number) => {
      if (offset === 0) reads += 1;
      calls.push(offset);
      const all = people(0, total);
      // The lost rows slid onto pages already read: every page is full, the last one repeats people the first carried.
      const lost = lose(reads);
      const page = offset === 0 ? all.slice(0, 100) : [...all.slice(100 - lost, 100), ...all.slice(100 + lost, 200)].slice(0, 100);
      return { rows: page.slice(0, Math.min(100, total - offset)), total };
    };
    return { readPage, calls, reads: () => reads };
  };

  it('a list that holds still is read once, a page at a time, each person once', async () => {
    const l = listOf(150, () => 0);
    const rows = await everyRow(l.readPage);
    expect(rows).toHaveLength(150);
    expect(new Set(rows!.map((r) => r.id)).size).toBe(150);
    expect(l.calls).toEqual([0, 100]);
  });

  it('a row lost between two pages: everything is read once more, and the file is whole', async () => {
    // First read: 3 people moved onto page 1 after it was read, so page 2 repeats 3 and ends 3 short of the list.
    const l = listOf(150, (read) => (read === 1 ? 3 : 0));
    const rows = await everyRow(l.readPage);
    expect(l.reads()).toBe(2);
    expect(rows).toHaveLength(150);
  });

  it('still short on the second read: no rows at all, so no short file is saved', async () => {
    const l = listOf(150, () => 3);
    expect(await everyRow(l.readPage)).toBeNull();
    // Twice, and not a third time.
    expect(l.reads()).toBe(2);
  });

  /** Pages of 100 over lists that change between reads: `lists[n]` is the list as it stands for the n-th request. */
  const moving = (lists: Person[][]) => {
    let request = 0;
    const offsets: number[] = [];
    const readPage = async (offset: number) => {
      const now = lists[Math.min(request, lists.length - 1)]!;
      request += 1;
      offsets.push(offset);
      return { rows: now.slice(offset, offset + 100), total: now.length };
    };
    return { readPage, offsets };
  };

  it('the count can be right and the file wrong: a count that changes between two pages is read again', async () => {
    const before = people(0, 150);
    // After page 1: c120 is seen at the till and moves to the top, and c5 is erased. Still 149 rows, and page 2 has no c120.
    const after = [before[120]!, ...before.filter((p) => p.id !== 'c120' && p.id !== 'c5')];
    expect(after).toHaveLength(149);
    const l = moving([before, after]);
    const rows = await everyRow(l.readPage);
    // Read again from the top, on the list as it now stands: c120 is in the file and the erased c5 is not.
    expect(l.offsets).toEqual([0, 100, 0, 100]);
    expect(rows!.map((r) => r.id).sort()).toEqual(after.map((r) => r.id).sort());
  });

  it('someone handed back twice says the list moved: the read stops there and starts again', async () => {
    const before = people(0, 250);
    // After page 1 a new customer goes to the top: everyone slides down one, and page 2 begins with c99 again.
    const after = [{ id: 'new' }, ...before];
    const l = moving([before, after, after, after, after]);
    const rows = await everyRow(l.readPage);
    // Page 3 of the spoiled read is never asked for.
    expect(l.offsets).toEqual([0, 100, 0, 100, 200]);
    expect(rows).toHaveLength(251);
  });

  it('a list that will not hold still twice gives no file', async () => {
    const a = people(0, 150);
    const b = people(0, 149);
    expect(await everyRow(moving([a, b, a, b]).readPage)).toBeNull();
  });

  it('an empty list is a whole (empty) file, not a failure', async () => {
    expect(await everyRow(async () => ({ rows: [] as Person[], total: 0 }))).toEqual([]);
  });

  it('the screen saves nothing and says so, in English and Hindi', () => {
    expect(list).toMatch(/const everyone = await everyRow\(/);
    expect(list).toMatch(/if \(everyone\) writeCsv\(everyone\);\s*else setExportFailed\(t\('exportListChanged'\)\);/);
    expect(en.customers.exportListChanged).toBe('The list changed while the file was being made. Press Export again.');
    expect(hi.customers.exportListChanged).toBeTruthy();
    expect(hi.customers.exportListChanged).not.toBe(en.customers.exportListChanged);
  });
});

/**
 * Code review, 29 Dec 2026 — the API answers a desk for a year of the diary at a time. Bookings' From/To has no limit of its own,
 * so a wider pair of dates is refused, and the screen says the API's sentence, not "Could not load… Refresh to try again".
 */
describe('Bookings says why a pair of dates was refused', () => {
  const page = read('../appointments/page.tsx');
  const bookings = read('../appointments/BookingsList.tsx');
  const sentence = 'Your role can open up to 366 days at a time. Choose dates closer together.';

  it('keeps the refusal’s own sentence and hands it to the list in the page’s language', () => {
    expect(page).toMatch(/refused: error instanceof ApiError && error\.status === 403 && typeof \(error\.body as \{ detail\?: unknown \} \| null\)\?\.detail === 'string' \? error\.message : null,/);
    expect(page).toMatch(/loadRefused=\{appointmentsResult\.refused \? localiseApiMessage\(appointmentsResult\.refused, locale\) : undefined\}/);
    expect(bookings).toMatch(/\{loadRefused \? <strong>\{loadRefused\}<\/strong> : <><strong>\{te\('bookingsUnavailable'\)\}<\/strong> \{te\('bookingsUnavailableHelp'\)\}<\/>\}/);
  });

  it('the sentence is in the Hindi dictionary', () => {
    expect(API_MESSAGES_HI[sentence]).toBeTruthy();
    expect(localiseApiMessage(sentence, 'hi')).not.toBe(sentence);
    expect(localiseApiMessage(sentence, 'en')).toBe(sentence);
  });
});
