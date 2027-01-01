import { describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { classed, findAll, mount, words } from '../../lib/test-support/hooks';
import { FoodCostClean } from './FoodCostClean';

/** Jira GRW-808, QA round 2 and owner D-B — Inventory › Reports: every ₹ beside the ratio says what it covers. */
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('../../lib/test-support/hooks')).hooks }));
vi.mock('next-intl', async (original) => {
  const actual = await original<typeof import('next-intl')>();
  const messages = (await import('../../../../messages/en.json')).default;
  return { ...actual, useLocale: () => 'en', useTranslations: (namespace: string) => actual.createTranslator({ locale: 'en', messages, namespace: namespace as never }) };
});

const rupees = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;
const f = { money: rupees, rupees: (m: number) => rupees(Math.round(m / 100) * 100), count: String, day: (d: string) => d, when: (d: string) => d } as never;
const report = {
  window: {}, tracking: true, anySales: true,
  totals: { salesMinor: 767_400, costedSalesMinor: 169_400, foodMinor: 44_700, foodCostPct: 26.4, coveredPct: 22, givenFreeMinor: 0, freeBills: 0, wastedMinor: 0, lostMinor: 0, foundMinor: 0 },
  days: [{ dateISO: '2027-01-01', salesMinor: 767_400, costedSalesMinor: 169_400, noPriceSalesMinor: 598_000, noRecipeSalesMinor: 0, foodMinor: 44_700, foodCostPct: 26.4, givenFreeMinor: 0 }],
  costliest: [{ name: 'Pizza', qty: 4, salesMinor: 169_400, foodMinor: 44_700, foodCostPct: 26.4 }],
  noRecipe: { dishes: 0, salesMinor: 0, pctOfSales: 0, names: [], stillMissing: [] },
  noPrice: { dishes: 2, salesMinor: 598_000, names: ['Filter Coffee QA'], items: [{ materialId: 'm1', name: 'Coffee powder' }, { materialId: 'm2', name: 'Sugar' }], left: [{ name: 'Filter Coffee QA', qty: 4, salesMinor: 48_000 }] },
};
const used = [29_400, 15_300, 3_744].map((valueMinor, i) => ({ materialId: `u${i}`, name: `item ${i}`, unit: 'g', qty: 1000, valueMinor, unpriced: false }));
const loss = { window: {}, used, totals: { wastedMinor: 0, lostMinor: 0, foundMinor: 0, entries: 0, unpricedEntries: 0 }, byDay: [], byItem: [], entries: [], moreEntries: 0 };

const page = (r: unknown = report, l: unknown = loss) =>
  mount(() => FoodCostClean({ r: r as never, loss: l as never, f, timezone: 'Asia/Kolkata', judged: false, report: { dates: {}, todayISO: '2027-01-01' } as never }));
const tile = (tree: unknown, kind: string) => words(findAll(tree, classed(kind))[0]);

describe('bug 1 — a Days row adds up', () => {
  it('Sales beside Food is the counted sales, and the rest is named', async () => {
    const screen = page();
    (findAll(screen.tree, (n) => n.props.id === 'fc2-tab-days')[0]!.props.onClick as () => void)();
    await screen.settle();
    const row = words(findAll(screen.tree, (n) => n.type === 'tr')[1]);
    expect(row).toContain('₹1,694');
    expect(row).toContain('₹447');
    expect(row).not.toContain('7,674');
    expect(row).toContain('₹5,980 not counted: no price');
    expect(words(findAll(screen.tree, (n) => n.type === 'thead'))).toContain('Food in counted dishes');
  });

  it('the top card follows the same rule', () => {
    const { tree } = page();
    expect(tile(tree, 'is-sales')).toContain('₹1,694');
    expect(tile(tree, 'is-sales')).toContain('₹5,980 not counted: no price');
    expect(tile(tree, 'is-sales')).not.toContain('7,674');
  });

  it('a day with nothing left out says nothing', () => {
    const whole = { ...report, totals: { ...report.totals, salesMinor: 169_400 }, noPrice: { dishes: 0, salesMinor: 0, names: [], items: [], left: [] } };
    expect(words(page(whole).tree)).not.toContain('not counted:');
  });
});

describe('owner D-B — “Spent on ingredients” is every priced use', () => {
  it('₹484, not the counted dishes’ ₹447, and each figure says which it is', () => {
    const { tree } = page();
    expect(tile(tree, 'is-spent')).toContain('₹484');
    expect(tile(tree, 'is-spent')).toContain('Every ingredient used that has a price');
    expect(words(findAll(tree, classed('fc2-hero'))[0])).toContain('Counted dishes only: ₹447 of ingredients for ₹1,694 of sales.');
  });
});

describe('bug 2 — the dishes left out are named', () => {
  it('each with its plates and ₹ under “Needs attention”', () => {
    expect(words(findAll(page().tree, classed('fc2-attention'))[0])).toContain('Filter Coffee QA · 4 plates · ₹480 not counted');
  });

  it('and the Dishes tab says they are left out, why, and where they are listed', () => {
    const panel = findAll(page().tree, (n) => n.props.id === 'fc2-panel')[0]!;
    expect(words(panel)).toContain('2 dishes have plates left out: an ingredient has no price.');
    expect(findAll(panel, (n) => n.props.href === '#fc2-attention-h')).toHaveLength(1);
  });

  it('with every dish left out, it does not say no dish has a recipe', () => {
    const panel = findAll(page({ ...report, costliest: [] }).tree, (n) => n.props.id === 'fc2-panel')[0]!;
    expect(words(panel)).not.toContain(en.moneyReports.foodCost.clean.noDishes);
    expect(words(panel)).toContain('left out');
  });

  it('every new word is in Hindi too', () => {
    for (const k of ['leftOutDish', 'dishesLeftOut', 'seeLeftOut', 'notCountedPrice', 'notCountedRecipe', 'notCounted', 'spentNote', 'countedOnly', 'salesCounted', 'foodCounted']) {
      expect((hi.moneyReports.foodCost.clean as Record<string, unknown>)[k], k).toBeTruthy();
    }
  });
});
