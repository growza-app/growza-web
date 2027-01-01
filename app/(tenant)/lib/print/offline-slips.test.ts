import { describe, expect, it } from 'vitest';
import { dishWords, nextSlipNumber, offlineKot, offlineSlips, slipJobsOf, slipSent, type SlipLine, type SlipSent } from './offline-slips';
import { kotTicket } from './ticket';

/** Jira GRW-808 — the slips a till prints with no internet: one per station, numbered, the dish with its size, large; Copy when printed again. */

const kitchen = {
  stations: [
    { id: 'st-bar', name: 'Bar', sortOrder: 2 },
    { id: 'st-oven', name: 'Oven', sortOrder: 1 },
  ],
  categoryStation: { 'cat-pizza': 'st-oven', 'cat-drinks': 'st-bar' },
};
const pizza: SlipLine = { ref: 0, categoryId: 'cat-pizza', name: 'Pizza (Large)', qty: 1, addons: ['Extra cheese'], note: 'Well done' };
const coffee: SlipLine = { ref: 1, categoryId: 'cat-drinks', name: 'Cold Coffee', qty: 2 };
const naan: SlipLine = { ref: 2, categoryId: 'cat-bread', name: 'Butter Naan', qty: 3 };

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const copy = { title: 'KITCHEN SLIP', added: 'ADDED', cancelled: 'CANCELLED', packed: 'PACK IT', reprint: 'REPRINT', copyWord: 'COPY', kotNo: (n: number) => `Slip ${n}`, token: (n: number | string) => `Token #${n}`, items: (n: number) => `${n} items` };

describe('offlineSlips — FR-1 · BR-1: one slip per station, by the till copy', () => {
  it('AC-1 — a Large pizza for the Oven and a coffee for the Bar: two slips; the pizza is on the Oven slip only', () => {
    const slips = offlineSlips([pizza, coffee], kitchen);
    expect(slips.map((s) => s.station?.name)).toEqual(['Oven', 'Bar']);
    expect(slips[0]!.lines.map((l) => l.name)).toEqual(['Pizza (Large)']);
    expect(slips[1]!.lines.map((l) => l.name)).toEqual(['Cold Coffee']);
  });

  it('a dish of a category with no station goes to the default Kitchen, first', () => {
    const slips = offlineSlips([pizza, naan, coffee], kitchen);
    expect(slips.map((s) => s.station)).toEqual([{ id: null, name: 'Kitchen' }, { id: 'st-oven', name: 'Oven' }, { id: 'st-bar', name: 'Bar' }]);
  });

  it('three stations, one dish each: three slips', () => {
    expect(offlineSlips([pizza, coffee, naan], kitchen)).toHaveLength(3);
  });

  it('no copy of the kitchen, or no stations: one slip with no station, as a branch without stations', () => {
    expect(offlineSlips([pizza, coffee], null)).toEqual([{ station: null, lines: [pizza, coffee] }]);
    expect(offlineSlips([pizza, coffee], { stations: [], categoryStation: {} })).toEqual([{ station: null, lines: [pizza, coffee] }]);
  });

  it('a station removed since the copy was made: its dishes go to the default Kitchen (negative case)', () => {
    const slips = offlineSlips([pizza], { stations: [{ id: 'st-bar', name: 'Bar', sortOrder: 1 }], categoryStation: { 'cat-pizza': 'st-oven' } });
    expect(slips.map((s) => s.station)).toEqual([{ id: null, name: 'Kitchen' }]);
  });

  it('no dishes, or only 0 of one: no slip', () => {
    expect(offlineSlips([], kitchen)).toEqual([]);
    expect(offlineSlips([{ ...pizza, qty: 0 }], kitchen)).toEqual([]);
  });
});

describe('FR-2 — the slip says the till token, its number, where it goes, when, the dish with its size, add-ons, note and qty', () => {
  it('the size is on the dish; a name that has it already is not said twice', () => {
    expect(dishWords({ name: 'Pizza', size: 'Large' })).toBe('Pizza (Large)');
    expect(dishWords({ name: 'Pizza (Large)', size: 'Large' })).toBe('Pizza (Large)');
  });

  it('numbers run A-K1, A-K2 … per till letter, branch and day', () => {
    const store = memory();
    expect(nextSlipNumber('A', 'b1', '2026-12-29', store)).toBe('A-K1');
    expect(nextSlipNumber('A', 'b1', '2026-12-29', store)).toBe('A-K2');
    expect(nextSlipNumber('B', 'b1', '2026-12-29', store)).toBe('B-K1');
    expect(nextSlipNumber('A', 'b1', '2026-12-30', store)).toBe('A-K1');
  });

  it('a device that cannot keep the count still numbers the slip', () => {
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => undefined };
    expect(nextSlipNumber('A', 'b1', '2026-12-29', broken)).toMatch(/^A-K\d+$/);
  });

  for (const width of ['58', '80'] as const) {
    it(`${width} mm — every part is on the paper: token, number, Takeaway, time, the dish large, add-on, note; no price, no phone`, () => {
      const [oven] = offlineSlips([pizza], kitchen);
      const ticket = kotTicket(offlineKot(oven!, { number: 'A-K12', offlineToken: 'A12', destination: 'TAKEAWAY', when: '29 Dec, 7:42 pm', takenBy: 'Meena' }), copy);
      const text = ticket.lines.map((l) => (l.kind === 'text' ? l.text : l.kind === 'pair' ? `${l.left} ${l.right}` : '')).join('\n');
      expect(text).toContain('KITCHEN SLIP');
      expect(text).toContain('OVEN');
      expect(text).toContain('Token #A12');
      expect(text).toContain('A-K12');
      expect(text).toContain('TAKEAWAY');
      expect(text).toContain('29 Dec, 7:42 pm');
      expect(text).toContain('1 x Pizza (Large)');
      expect(text).toContain('+ Extra cheese');
      expect(text).toContain('> Well done');
      expect(text).not.toMatch(/₹|\d{10}/);
      expect(text).not.toMatch(/KOT/);
      // UI — the dish and its quantity are double size: read from a metre.
      const dish = ticket.lines.find((l) => l.kind === 'text' && l.text === '1 x Pizza (Large)');
      expect(dish).toMatchObject({ size: 2, bold: true });
    });
  }

  it('FR-10 — printed again, it says COPY across the top', () => {
    const [oven] = offlineSlips([pizza], kitchen);
    const ticket = kotTicket({ ...offlineKot(oven!, { number: 'A-K12', offlineToken: 'A12', destination: 'TAKEAWAY', when: 'now' }), copy: true }, copy);
    expect(ticket.lines[0]).toMatchObject({ kind: 'text', text: '** COPY **' });
  });
});

describe('FR-4 · FR-5 — what the server is told of each slip', () => {
  it('printed: its station, its lines, its number and when', () => {
    const [oven] = offlineSlips([pizza], kitchen);
    expect(slipSent(oven!, 'A-K12', { printedAt: new Date('2026-12-29T14:12:00Z') })).toEqual({ station: 'st-oven', lineIds: [0], printedAt: '2026-12-29T14:12:00.000Z', number: 'A-K12' });
  });

  it('"No, the kitchen did not get it": no time, said no', () => {
    const [bar] = offlineSlips([coffee], kitchen);
    expect(slipSent(bar!, 'A-K13', 'no')).toEqual({ station: 'st-bar', lineIds: [1], printedAt: null, number: 'A-K13', said: 'no' });
  });

  it('the default Kitchen is "kitchen"; a branch with no stations says none', () => {
    expect(slipSent(offlineSlips([naan], kitchen)[0]!, 'A-K1', 'no').station).toBe('kitchen');
    expect(slipSent(offlineSlips([naan], null)[0]!, 'A-K1', 'no').station).toBeNull();
  });

  it('each job tells what became of every slip so far, numbered in turn', () => {
    const told: SlipSent[][] = [];
    const jobs = slipJobsOf([pizza, coffee], kitchen, { letter: 'A', branch: 'b1', day: '2026-12-29', when: 'now', destination: 'TAKEAWAY', offlineToken: 'A12', takenBy: null }, (s) => told.push(s), memory());
    expect(jobs.map((j) => j.kot.tillSlip)).toEqual(['A-K1', 'A-K2']);
    expect(jobs.map((j) => j.stationId)).toEqual(['st-oven', 'st-bar']);
    jobs[1]!.told('no');
    jobs[0]!.told({ printedAt: new Date('2026-12-29T14:12:00Z') });
    expect(told.at(-1)!.map((s) => [s.number, s.printedAt, s.said ?? null])).toEqual([
      ['A-K1', '2026-12-29T14:12:00.000Z', null],
      ['A-K2', null, 'no'],
    ]);
  });

  it('a table round has no till token: none is printed', () => {
    const [job] = slipJobsOf([pizza], kitchen, { letter: 'A', branch: 'b1', day: 'd', when: 'now', destination: 'DINE-IN · T4', offlineToken: null, takenBy: null }, () => undefined, memory());
    const text = kotTicket(job!.kot, copy).lines.map((l) => (l.kind === 'text' ? l.text : '')).join('\n');
    expect(text).not.toContain('Token');
    expect(text).toContain('DINE-IN · T4');
  });
});
