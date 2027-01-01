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
    expect(words(panel)).toContain('2 dishes have plates left out: an ingredient had no price.');
    expect(findAll(panel, (n) => n.props.href === '#fc2-attention-h')).toHaveLength(1);
  });

  it('with every dish left out, it does not say no dish has a recipe', () => {
    const panel = findAll(page({ ...report, costliest: [] }).tree, (n) => n.props.id === 'fc2-panel')[0]!;
    expect(words(panel)).not.toContain(en.moneyReports.foodCost.clean.noDishes);
    expect(words(panel)).toContain('left out');
  });

  it('every new word is in Hindi too', () => {
    for (const k of ['leftOutDish', 'dishesLeftOut', 'seeLeftOut', 'notCountedPrice', 'notCountedRecipe', 'notCountedOff', 'soldBeforePrice', 'archivedNoPrice', 'notCounted', 'spentNote', 'countedOnly', 'salesCounted', 'foodCounted']) {
      expect((hi.moneyReports.foodCost.clean as Record<string, unknown>)[k], k).toBeTruthy();
    }
  });
});

describe('QA round 5 — sold while Inventory was off is its own reason', () => {
  const off = { ...report, days: [{ ...report.days[0]!, noPriceSalesMinor: 0, noRecipeSalesMinor: 550_000, stockOffSalesMinor: 48_000 }] };

  it('on the top card and on the day, never under “no recipe”', async () => {
    const screen = page(off);
    const said = '₹5,500 not counted: no recipe · ₹480 not counted: sold while inventory was off';
    expect(tile(screen.tree, 'is-sales')).toContain(said);
    (findAll(screen.tree, (n) => n.props.id === 'fc2-tab-days')[0]!.props.onClick as () => void)();
    await screen.settle();
    expect(words(findAll(screen.tree, (n) => n.type === 'tr')[1])).toContain(said);
  });
});

describe('QA round 5 — plates sold before their item had a price', () => {
  const beans = { materialId: 'm3', name: 'Beans' };
  const attention = (noPrice: object) => words(findAll(page({ ...report, noPrice: { ...report.noPrice, ...noPrice } }).tree, classed('fc2-attention'))[0]);

  it('names the item and the plates, and never says a price will count them', () => {
    const said = attention({ dishes: 1, items: [], fixableDishes: 0, stuckDishes: 1, soldUnpriced: [beans] });
    expect(said).toContain('1 dish has plates sold before Beans had a price, so they are not counted. A price added now does not change them.');
    expect(said).not.toMatch(/give it one|add a price to count/i);
    expect(said).toContain('Filter Coffee QA · 4 plates · ₹480 not counted');
  });

  it('with both kinds, “add a price” counts only the dishes a price brings back', () => {
    const said = attention({ dishes: 3, fixableDishes: 2, stuckDishes: 1, soldUnpriced: [beans] });
    expect(said).toContain('2 items have no price. Set the price on the item to count 2 more dishes.');
    expect(said).toContain('sold before Beans had a price');
  });
});

describe('round 6 — the before-price line promises only what is true', () => {
  const attention = (noPrice: object) => words(findAll(page({ ...report, noPrice: { ...report.noPrice, ...noPrice } }).tree, classed('fc2-attention'))[0]);

  it('names the items, and says a stock-in price does not count plates already sold', () => {
    const said = attention({});
    expect(said).toContain('Set the price on the item to count 2 more dishes. A price from stock in counts only plates sold from then on.');
    expect(said).toContain('Coffee powder');
    expect(said).not.toContain('add a price to count');
    expect(hi.moneyReports.foodCost.clean.noPriceRow).toContain('स्टॉक');
  });

  it('an item archived with no price says that, never “sold before it had a price”', () => {
    const said = attention({ dishes: 1, items: [], fixableDishes: 0, stuckDishes: 0, soldUnpriced: [], archivedDishes: 1, archivedUnpriced: [{ materialId: 'm4', name: 'Ghee' }] });
    expect(said).toContain('1 dish has plates that used Ghee, archived with no price, so they are not counted.');
    expect(said).not.toMatch(/had a price|give it one/i);
    expect(said).toContain('Filter Coffee QA · 4 plates · ₹480 not counted');
  });
});

describe('QA round 6 — each line lists only the dishes it is about', () => {
  it('the pizza left out for archived Oregano is under the Oregano line, the coffee under the Decoction line', () => {
    const noPrice = {
      ...report.noPrice, dishes: 2, items: [], fixableDishes: 0, stuckDishes: 1, soldUnpriced: [{ materialId: 'm5', name: 'Decoction' }],
      archivedDishes: 1, archivedUnpriced: [{ materialId: 'm6', name: 'Oregano' }],
      left: [
        { name: 'Farmhouse Pizza', qty: 1, salesMinor: 30000, fixable: false, stuck: false, archived: true },
        { name: 'Cold Coffee', qty: 1, salesMinor: 15000, fixable: false, stuck: true, archived: false },
      ],
    };
    const rows = findAll(findAll(page({ ...report, noPrice }).tree, classed('fc2-attention'))[0], (n) => n.type === 'li').map((li) => words(li));
    const decoction = rows.find((w) => w.includes('before Decoction had a price'))!;
    const oregano = rows.find((w) => w.includes('used Oregano, archived'))!;
    expect(decoction).toContain('Cold Coffee · 1 plate · ₹150 not counted');
    expect(decoction).not.toContain('Farmhouse Pizza');
    expect(oregano).toContain('Farmhouse Pizza · 1 plate · ₹300 not counted');
    expect(oregano).not.toContain('Cold Coffee');
  });

  it('a dish out for two reasons: each line shows only its own plates and ₹, never the whole twice', () => {
    const noPrice = {
      ...report.noPrice, dishes: 1, items: [{ materialId: 'm7', name: 'Milk' }], fixableDishes: 1, stuckDishes: 1, soldUnpriced: [{ materialId: 'm5', name: 'Decoction' }],
      archivedDishes: 0, archivedUnpriced: [],
      left: [{
        name: 'Filter Coffee', qty: 4, salesMinor: 48000, fixable: true, stuck: true, archived: false,
        parts: { fixable: { qty: 2, salesMinor: 24000 }, stuck: { qty: 2, salesMinor: 24000 }, archived: { qty: 0, salesMinor: 0 } },
      }],
    };
    const rows = findAll(findAll(page({ ...report, noPrice }).tree, classed('fc2-attention'))[0], (n) => n.type === 'li').map((li) => words(li));
    const price = rows.find((w) => w.includes('Set the price on the item'))!;
    const before = rows.find((w) => w.includes('before Decoction had a price'))!;
    expect(price).toContain('Filter Coffee · 2 plates · ₹240 not counted');
    expect(before).toContain('Filter Coffee · 2 plates · ₹240 not counted');
    expect(rows.join(' ')).not.toContain('₹480 not counted');
  });
});
