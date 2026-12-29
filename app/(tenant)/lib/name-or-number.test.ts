import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clientNameLabel, initials } from './appointment-display';
import { greetByName, isNumberAlone, numberBeside, queueName } from './name-or-number';

/**
 * Owner, 2026-12-29 — a customer who is a number alone is shown by that number wherever they are named: never "No name",
 * never "Customer". `nameOrNumber` itself is tested with the till (appointments/new/walk-in-sale.test.ts); these are the
 * places QA found after it, and what goes round the name.
 */
const src = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');

describe('what goes round the name', () => {
  it('a booking: the name, then the number, then the screen’s own "No name"; nothing at all when the name is withheld', () => {
    expect(clientNameLabel({ customerName: 'Farah' }, 'No name')).toBe('Farah');
    expect(clientNameLabel({ customerName: null, customerNumber: '+919845012010' }, 'No name')).toBe('+91 98450 12010');
    expect(clientNameLabel({ customerName: null }, 'नाम नहीं')).toBe('नाम नहीं');
    expect(clientNameLabel({}, 'No name')).toBeNull();
  });

  it('the number is written once: beside a name, not beside itself', () => {
    expect(numberBeside('Farah', '+919845012002')).toBe('+919845012002');
    expect(numberBeside(null, '+919845012010')).toBeNull();
    expect(numberBeside(' ', '+919845012010')).toBeNull();
    expect(numberBeside('Farah', null)).toBeNull();
  });

  it('the avatar of a number is "#", not two of its digits; a name with a digit in it keeps its own', () => {
    expect(initials('+91 98450 12010')).toBe('#');
    expect(initials('+919845012010')).toBe('#');
    expect(initials('Table 4')).toBe('T4');
    expect(initials('Farah Khan')).toBe('FK');
    expect(initials(null)).toBe('?');
    expect(isNumberAlone('+919845012010')).toBe(true);
    expect(isNumberAlone('Test 9845012010')).toBe(false);
    expect(isNumberAlone('12')).toBe(false);
  });

  it('a message greets by a name or by nobody: never by a phone number, and with no gap where the name was', () => {
    const hi = (name: string) => `Hi ${name}, we miss you at Kurta Corner!`;
    expect(greetByName('Farah', hi)).toBe('Hi Farah, we miss you at Kurta Corner!');
    expect(greetByName('+919845012010', hi)).toBe('Hi, we miss you at Kurta Corner!');
    expect(greetByName(null, (n) => `नमस्ते ${n},`)).toBe('नमस्ते,');
  });
});

describe('a line of the walk-in queue', () => {
  it('a client on file who is a number alone is shown by it; without it (withheld, erased, an older API) and for anybody else, the queue’s own name', () => {
    expect(queueName({ customerName: 'Walk-in', customerNumber: '+919845012060' })).toBe('+91 98450 12060');
    expect(queueName({ customerName: 'Walk-in' })).toBe('Walk-in');
    expect(queueName({ customerName: 'Meera' })).toBe('Meera');
    expect(queueName({ customerName: null })).toBe('');
  });

  it('every place that names somebody waiting uses it', () => {
    for (const [file, times] of [
      ['appointments/BookingsList.tsx', 6], ['appointments/new/PayFlow.tsx', 2], ['components/home/GiveToStaffSheet.tsx', 1],
      ['components/home/RightNow.tsx', 1], ['components/home/NewTokenSheet.tsx', 1], ['components/home/OwnerHome.tsx', 1], ['components/home/TokenBoard.tsx', 1], ['appointments/new/DeskUnpaid.tsx', 1],
    ] as const) {
      const text = src(file);
      expect(text.match(/queueName\((?:w|x|tk|token|entry|alert\.entry)\)/g) ?? [], file).toHaveLength(times);
      expect(text, file).not.toMatch(/[{(`\s](?:w|tk|token|entry|alert\.entry)\.customerName\b/);
    }
  });

  // Review, 2026-12-29 — the API sends a token's `customerPhone` to every login; only `customerNumber` follows the owner's rule.
  it('no token is named by its `customerPhone`: that is sent to a login that may not open Clients too', () => {
    for (const file of ['components/home/TokenBoard.tsx', 'appointments/new/DeskUnpaid.tsx']) expect(src(file), file).not.toMatch(/nameOrNumber\(queueName\(|\bx\.customerPhone/);
  });

  it('paying their token, the number stands for the name and is never sent as one', () => {
    const sheet = src('components/NewVisitSheet.tsx');
    expect(sheet).toContain("{ kind: 'existing', id: token.customerId, name: token.customerNumber || token.guestOnFile ? null : token.customerName,");
    expect(sheet).toContain("return nameOrNumber(client.name, client.phone, '');");
  });
});

describe('every screen that names a customer', () => {
  const screens: Array<[string, RegExp, number]> = [
    ['reports/RestaurantReports.tsx', /nameOrNumber\(g\.name, g\.phone, t\('(hidden|guest)'\)\)/g, 7],
    ['reports/SalonReports.tsx', /nameOrNumber\(g\.name, g\.phone, t\('hidden'\)\)/g, 3],
    ['reports/GrowthLists.tsx', /nameOrNumber\(r\.name, r\.phone, t\('hidden'\)\)/g, 2],
    ['reports/MissYouSheet.tsx', /nameOrNumber\(g\.name, g\.phone, t\('guest'\)\)/g, 1],
    ['reports/GuestMessageSheet.tsx', /nameOrNumber\(g\.name, g\.phone, labels\.guest\)/g, 1],
    ['components/home/DaySummarySheet.tsx', /nameOrNumber\(c\.name, c\.phone, t\.unnamed\)/g, 3],
    ['components/home/TokenBoard.tsx', /queueName\(x\) \|\| w\.noName/g, 1],
    ['orders/returns/ReturnsClient.tsx', /nameOrNumber\(r\.customerName, r\.customerPhone, ''\)/g, 1],
    ['orders/OrdersClient.tsx', /rows\[0\]\?\.who\?\.phone, t\('list\.thisClient'\)\)/g, 1],
    ['orders/[id]/AttachClientSheet.tsx', /nameOrNumber\(c\.name, c\.waPhone, t\('list\.noName'\)\)/g, 1],
    ['components/NewVisitSheet.tsx', /nameOrNumber\((c\.name, c\.waPhone|selected\.name, selected\.phone), nv\.noName\)/g, 3],
    ['appointments/new/DeskUnpaid.tsx', /queueName\(x\) \|\| nv\.noName|nameOrNumber\(a\.customerName, a\.customerNumber, nv\.noName\)/g, 2],
    ['search/SearchClient.tsx', /nameOrNumber\((c\.name, c\.phone|b\.customerName, b\.customerNumber), t\('unknown'\)\)/g, 2],
    ['documents/[id]/page.tsx', /nameOrNumber\(doc\.customerName, doc\.customerNumber, ''\)/g, 1],
  ];
  it.each(screens)('%s shows the number where there is no name', (file, call, times) => {
    expect(src(file).match(call) ?? []).toHaveLength(times);
  });

  it('none of them still goes from the name straight to a word', () => {
    for (const [file] of screens) expect(src(file), file).not.toMatch(/(?:g|r|c|b|x)\.(?:name|customerName) \?\? (?:t\('(?:hidden|guest|unknown|list\.noName)'\)|t\.unnamed|labels\.guest|nv\.noName)/);
  });

  it('no screen writes "No name" in English for itself', () => {
    expect(src('lib/appointment-display.ts')).not.toMatch(/return [^\n]*'No name'/);
  });

  it('the messages of What to do and the salon’s overdue list greet by `greetByName`', () => {
    expect(src('reports/TodoTab.tsx')).toMatch(/greetByName\(client\.name, \(name\) => t\(`\$\{kind\}\.text`/);
    expect(src('reports/SalonReports.tsx')).toContain("greetByName(g.name, (name) => t('overdueHello', { name }))");
  });
});

describe('what is shown for a missing name is never saved as one', () => {
  const root = resolve(__dirname, '..');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
  const FALLBACK = /noName|unnamed|nameOrNumber\(|displayPhone\(|walkInGuest|clientNameLabel\(|t\('(?:hidden|guest|unknown|customer)'\)|'No name'|'नाम नहीं'|'बिना नाम'/;

  it('no request to the API carries a fallback, in either language', () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(root, f), 'utf8');
      // Every call that can write a customer's name, with its whole argument list.
      for (const m of text.matchAll(/api\s*\.(?:addToQueue|createBooking|createWalkIn|recordCounterSale|createCustomer|updateCustomer|assignClientToSale|attachOrderClient|confirmAppointment)\(/g)) {
        let end = m.index + m[0].length;
        for (let depth = 1; depth > 0 && end < text.length; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
        if (FALLBACK.test(text.slice(m.index, end))) bad.push(`${f}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('nor does a client made on a screen, which a request is built from later', () => {
    const bad = files.filter((f) => new RegExp(`kind: '(?:new|named|existing)',[^}\\n]*\\bname: [^,}\\n]*(?:${FALLBACK.source})`).test(readFileSync(join(root, f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
