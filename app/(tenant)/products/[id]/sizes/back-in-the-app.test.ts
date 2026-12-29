import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import type { ProductSizes, Size } from '../../../lib/api-types';
import { run } from '../../../lib/run-component';

/**
 * Review, 29 Dec 2026 — the owner looks at WhatsApp and comes back: `LiveRefresh` reads the page again, and both sizes screens get new
 * `sizes`. A new version made a new empty screen, and the typed counts were gone with no word. Run for real: what is typed stays, what
 * is not typed follows the shop, and a number both people changed is named before the next Save.
 */
const server = vi.hoisted(() => ({ productSizes: vi.fn(), saveSizeGrid: vi.fn(), me: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', async (real) => ({ ...(await real<object>()), useRouter: () => router }));
vi.mock('react', async (real) => (await import('../../../lib/run-component')).withHooks(await real()));
vi.mock('next-intl', async (real) => {
  const intl = await real<typeof import('next-intl')>();
  return { ...intl, useLocale: () => 'en', useTranslations: (namespace: string) => intl.createTranslator({ locale: 'en', messages: en, namespace: namespace as never }) };
});
vi.mock('../../../lib/api', async (real) => ({ ...(await real<object>()), api: server }));
vi.mock('../../../lib/screen-guard', () => ({ guardScreen: () => Promise.resolve() }));
vi.mock('next-intl/server', () => ({ getTranslations: () => Promise.resolve((key: string) => key) }));
vi.mock('../../../components/SessionProvider', () => ({ useWritable: () => true }));

const { ApiError } = await import('../../../lib/api');
const { SizesGrid } = await import('./SizesGrid');
const { PortionsList } = await import('./PortionsList');
const { default: ProductSizesPage } = await import('./page');
const { LoadErrorBanner } = await import('../../../components/LoadErrorBanner');
const { LeaveAsk } = await import('../../../components/LeaveAsk');

const size = (option1: string, o: Partial<Size>): Size => ({ id: `v-${option1}`, productId: 'p1', option1, option2: null, priceMinor: null, sku: null, barcode: null, active: true, stock: 0, ...o });
const shirt = (version: string, stock: Record<string, number>): ProductSizes => ({
  product: { id: 'p1', name: 'Shirt', priceMinor: '45000' },
  axes: [{ name: 'Size', values: Object.keys(stock) }],
  variants: Object.entries(stock).map(([name, n]) => size(name, { stock: n })),
  version,
});
const dish = (version: string, prices: Record<string, number>): ProductSizes => ({
  product: { id: 'p1', name: 'Biryani', priceMinor: '34000' },
  axes: [{ name: 'Size', values: Object.keys(prices) }],
  variants: Object.entries(prices).map(([name, n]) => size(name, { priceMinor: String(n * 100) })),
  version,
});

function open(Screen: typeof SizesGrid | typeof PortionsList, sizes: ProductSizes) {
  const props = { sizes };
  const page = run(Screen as (p: { sizes: ProductSizes }) => unknown, props);
  const box = (label: string) => page.all('input').find((n) => n.props['aria-label'] === label)!.props as { value: string; onChange: (e: object) => void };
  return {
    page,
    value: (label: string) => box(label).value,
    type: (label: string, value: string) => box(label).onChange({ target: { value } }),
    /** The page is read again, with these sizes. */
    back: async (now: ProductSizes) => {
      props.sizes = now;
      await page.settle();
    },
    asks: () => page.all(LeaveAsk)[0]!.props.when,
    alert: () => page.all('p').filter((n) => n.props.role === 'alert').map((n) => n.words).join(' '),
  };
}
const n30 = '30, how many';
const n32 = '32, how many';

beforeEach(() => {
  server.productSizes.mockReset();
  server.saveSizeGrid.mockReset();
});

/** QA, 29 Dec 2026 — four things Save did or left out with no word. */
describe('what Save does is said', () => {
  const field = (s: ReturnType<typeof open>, id: string) => s.page.all('input').find((n) => n.props.id === id)!.props as { onChange: (e: object) => void };
  const status = (s: ReturnType<typeof open>) => s.page.all('p').filter((n) => n.props.role === 'status').map((n) => n.words).join(' ');

  it('a size typed and not added is not "saved": nothing is sent, and it is named', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9 }));
    s.type(n30, '8');
    field(s, 'szg-add-0').onChange({ target: { value: 'UK 10' } });
    await s.page.press('Save');
    expect(server.saveSizeGrid).not.toHaveBeenCalled();
    expect(s.alert()).toContain('“UK 10” is not added yet.');
  });

  it('a blank box says what happens to the pieces on it; one with none says no more', () => {
    const s = open(SizesGrid, shirt('v1', { '30': 5, '32': 4, '34': 0 }));
    s.type('34, how many', '');
    expect(status(s)).not.toContain('Stock does not count');
    s.type(n30, '');
    expect(status(s)).toContain('5 pieces on it stay on the shelf, but Stock does not count them while the size is off.');
  });

  it('the first colour of a product counted by size says it takes the pieces there are', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 6, '32': 5 }));
    await s.page.press('Add another option, like Colour');
    await s.page.press('White');
    expect(status(s)).toContain('The 11 pieces you have go to White.');
    await s.page.press('Black');
    expect(status(s)).not.toContain('go to');
    // Taken out again, it is said no more.
    const other = open(SizesGrid, shirt('v1', { '30': 6 }));
    await other.page.press('Add another option, like Colour');
    await other.page.press('White');
    (other.page.all('button').find((b) => b.props['aria-label'] === 'Remove White')!.props as { onClick: () => void }).onClick();
    expect(status(other)).not.toContain('go to');
  });

  it('review: a size typed after a save is not under "All changes saved"', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9 }));
    s.type(n30, '12');
    server.saveSizeGrid.mockResolvedValue(shirt('v2', { '30': 12 }));
    await s.page.press('Save');
    expect(s.page.words()).toContain('All changes saved');
    field(s, 'szg-add-0').onChange({ target: { value: 'UK 10' } });
    expect(s.page.words()).not.toContain('All changes saved');
    expect(s.page.words()).toContain('“UK 10” is not added yet.');
  });

  it('review: the own new name, saved with its answer lost, is not somebody else’s', async () => {
    const named = (version: string, name: string, stock: number) => ({ ...shirt(version, { '30': stock }), axes: [{ name, values: ['30'] }] });
    const s = open(SizesGrid, named('v1', 'Size', 9));
    field(s, 'szg-name-0').onChange({ target: { value: 'Waist ' } });
    s.type(n30, '8');
    server.saveSizeGrid.mockRejectedValue(Object.assign(new ApiError(409, 'changed'), { field: 'version', body: { current: named('v2', 'Waist', 7) } }));
    await s.page.press('Save');
    expect(s.alert()).not.toContain('renamed');
    expect(s.alert()).toContain('Size 30 is now 7.');
  });

  it('review: the sign-in could not be renewed: that is said, not the internet', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9 }));
    s.type(n30, '12');
    server.saveSizeGrid.mockRejectedValue(new ApiError(503, 'Your sign-in could not be checked just now', 'session_not_renewed'));
    await s.page.press('Save');
    expect(s.alert()).toContain('Your sign-in could not be checked');
  });

  it('after a save the page the router keeps is read again, so browser Forward does not bring the old count', async () => {
    router.refresh.mockClear();
    const s = open(SizesGrid, shirt('v1', { '30': 9 }));
    s.type(n30, '12');
    server.saveSizeGrid.mockResolvedValue(shirt('v2', { '30': 12 }));
    await s.page.press('Save');
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('no answer is not "nothing was changed"', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9 }));
    s.type(n30, '12');
    server.saveSizeGrid.mockRejectedValue(new TypeError('Failed to fetch'));
    await s.page.press('Save');
    expect(s.alert()).toBe('Could not save the sizes. What you typed is kept. Check the internet, then save again.');
  });
});

describe('the grid', () => {
  it('nothing typed: it shows what is there now', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    await s.back(shirt('v2', { '30': 7, '32': 5, '34': 2 }));
    expect([s.value(n30), s.value(n32), s.value('34, how many')]).toEqual(['7', '5', '2']);
    expect(s.asks()).toBe(false);
    expect(s.alert()).toBe('');
  });

  it('a count typed stays, over the new number of the other size', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    await s.back(shirt('v2', { '30': 9, '32': 4 }));
    expect([s.value(n30), s.value(n32)]).toEqual(['8', '4']);
    expect(s.asks()).toBe(true);
    expect(s.alert()).toBe('');
  });

  it('a count both changed is named, and Save sends the number it was typed over', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    // A sale moves a count and not the version.
    await s.back(shirt('v1', { '30': 7, '32': 5 }));
    expect(s.value(n30)).toBe('8');
    expect(s.alert()).toBe('Size 30 is now 7. Look again before you save.');
    // The same page read once more says nothing new, and takes nothing away.
    await s.back(shirt('v1', { '30': 7, '32': 5 }));
    expect(s.alert()).toBe('Size 30 is now 7. Look again before you save.');
    server.saveSizeGrid.mockResolvedValue(shirt('v1', { '30': 8, '32': 5 }));
    await s.page.press('Save');
    expect(JSON.stringify(server.saveSizeGrid.mock.calls[0])).toContain('"seen":[{"variantId":"v-30","stock":7');
  });

  it('a second look away does not take back what the first one said', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    await s.back(shirt('v1', { '30': 7, '32': 5 }));
    await s.back(shirt('v1', { '30': 7, '32': 4 }));
    expect(s.alert()).toBe('Size 30 is now 7. Look again before you save.');
    s.type(n32, '6');
    expect(s.alert()).toBe('');
    s.type(n30, '8');
    await s.back(shirt('v1', { '30': 7, '32': 3 }));
    expect(s.alert()).toBe('Size 32 is now 3. Look again before you save.');
    await s.back(shirt('v1', { '30': 2, '32': 3 }));
    expect(s.alert()).toBe('Size 32 is now 3. Size 30 is now 2. Look again before you save.');
  });

  const listed = (version: string, name: string, order: string[], extra: Partial<Size> = {}): ProductSizes => ({ ...shirt(version, { '30': 9, '32': 5, '34': 1 }), axes: [{ name, values: order }], variants: ['30', '32', '34'].map((o) => size(o, { stock: 9, ...extra })) });
  const KEPT = 'Someone changed these sizes while you were editing. What you typed is kept. Look again before you save.';
  const optionName = (s: ReturnType<typeof open>, value: string) => (s.page.all('input').find((n) => n.props.value === 'Size')!.props.onChange as (e: object) => void)({ target: { value } });

  it('an option both renamed is said before Save goes over the other name; a name only one changed is not', async () => {
    const s = open(SizesGrid, listed('v1', 'Size', ['30', '32', '34']));
    optionName(s, 'Waist');
    await s.back(listed('v2', 'Inches', ['30', '32', '34']));
    expect(s.alert()).toBe(`Someone else renamed Size to Inches. ${KEPT}`);
    expect(s.page.all('input').some((n) => n.props.value === 'Waist')).toBe(true);

    const one = open(SizesGrid, listed('v1', 'Size', ['30', '32', '34']));
    one.type(n30, '8');
    await one.back(listed('v2', 'Inches', ['30', '32', '34']));
    expect(one.alert()).toBe('');
    expect(one.page.all('input').some((n) => n.props.value === 'Inches')).toBe(true);
  });

  const none: ProductSizes = { ...shirt('v0', {}), axes: [] };
  const names = (s: ReturnType<typeof open>) => s.page.all('input').filter((n) => String(n.props.id).startsWith('szg-name-')).map((n) => n.props.value);

  it('no sizes yet, nothing typed: the other person’s name and sizes are shown, and there is nothing to save', async () => {
    const s = open(SizesGrid, none);
    await s.back(listed('v1', 'Inches', ['34', '30', '32']));
    expect(names(s)[0]).toBe('Inches');
    expect(s.value('34, how many')).toBe('9');
    expect(s.asks()).toBe(false);
    expect(s.alert()).toBe('');
  });

  it('no sizes yet, a name typed: it stays, and the other person’s is not gone over with no word', async () => {
    const s = open(SizesGrid, none);
    optionName(s, 'Waist');
    await s.back(listed('v1', 'Inches', ['34', '30', '32']));
    expect(names(s)[0]).toBe('Waist');
    expect(s.alert()).toBe(KEPT);
  });

  it('what was said goes when it is over: the other person counted the same, or put the name back', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    s.type(n32, '6');
    await s.back(shirt('v1', { '30': 7, '32': 4 }));
    expect(s.alert()).toBe('Size 30 is now 7. Size 32 is now 4. Look again before you save.');
    await s.back(shirt('v1', { '30': 8, '32': 4 }));
    expect(s.alert()).toBe('Size 32 is now 4. Look again before you save.');
    await s.back(shirt('v1', { '30': 8, '32': 6 }));
    expect(s.alert()).toBe('');
    expect(s.asks()).toBe(false);

    const named = open(SizesGrid, listed('v1', 'Size', ['30', '32', '34']));
    optionName(named, 'Waist');
    await named.back(listed('v2', 'Inches', ['30', '32', '34']));
    expect(named.alert()).toBe(`Someone else renamed Size to Inches. ${KEPT}`);
    await named.back(listed('v3', 'Waist', ['30', '32', '34']));
    expect(named.alert()).toBe('');
  });

  it('another error above Save is not taken away by a refresh', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    server.saveSizeGrid.mockRejectedValue(new TypeError('fetch failed'));
    await s.page.press('Save');
    const failed = s.alert();
    expect(failed).not.toBe('');
    server.productSizes.mockResolvedValue(shirt('v1', { '30': 9, '32': 4 }));
    await s.back(shirt('v1', { '30': 9, '32': 4 }));
    expect(s.alert()).toBe(failed);
  });

  it('a second option just opened, still empty, stays open with the text in its box', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    await s.page.press(en.products.sizes.addSecond);
    const colour = () => s.page.all('input').find((n) => n.props.id === 'szg-add-1');
    (colour()!.props.onChange as (e: object) => void)({ target: { value: 'Navy' } });
    await s.back(shirt('v2', { '30': 7, '32': 5 }));
    expect(colour()?.props.value).toBe('Navy');
    expect(s.value(n30)).toBe('7');
  });

  it('"Now 7" beside a box stays on the next refresh, while the box is not 7', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    await s.back(shirt('v1', { '30': 7, '32': 5 }));
    s.type(n32, '6');
    expect(s.page.words()).toContain('Now 7');
    await s.back(shirt('v1', { '30': 7, '32': 5, '34': 1 }));
    expect(s.page.words()).toContain('Now 7');
    s.type(n30, '7');
    await s.back(shirt('v1', { '30': 4, '32': 5, '34': 1 }));
    expect(s.value(n30)).toBe('4');
    expect(s.page.words()).not.toContain('Now 7');
  });

  it('after a save: the counts typed next stay, and a page read before the save does not bring the old number back', async () => {
    const s = open(SizesGrid, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    const saved = shirt('v2', { '30': 8, '32': 5 });
    server.saveSizeGrid.mockResolvedValue(saved);
    server.productSizes.mockResolvedValue(shirt('v2', { '30': 8, '32': 5 }));
    await s.page.press('Save');
    await s.back(shirt('v1', { '30': 9, '32': 5 }));
    expect(s.value(n30)).toBe('8');
    s.type(n32, '6');
    server.productSizes.mockResolvedValue(shirt('v3', { '30': 3, '32': 5 }));
    await s.back(shirt('v3', { '30': 3, '32': 5 }));
    expect([s.value(n30), s.value(n32)]).toEqual(['3', '6']);
  });
});

describe('Portions', () => {
  it('nothing typed: it shows what is there now', async () => {
    const s = open(PortionsList, dish('v1', { Half: 200, Full: 340 }));
    await s.back(dish('v2', { Half: 210, Full: 340 }));
    expect(s.value('Price of Half')).toBe('210');
    expect(s.asks()).toBe(false);
    expect(s.alert()).toBe('');
  });

  it('a price typed stays, and the other person’s is shown and named', async () => {
    const s = open(PortionsList, dish('v1', { Half: 200, Full: 340 }));
    s.type('Price of Full', '360');
    await s.back(dish('v2', { Half: 210, Full: 340 }));
    expect([s.value('Price of Half'), s.value('Price of Full')]).toEqual(['210', '360']);
    expect(s.alert()).toBe('Size Half now sells for ₹210. Look again before you save.');
    await s.back(dish('v3', { Half: 210, Full: 340, Quarter: 110 }));
    expect(s.alert()).toBe('Size Half now sells for ₹210. Size Quarter now sells for ₹110. Look again before you save.');
    server.saveSizeGrid.mockResolvedValue(dish('v4', { Half: 210, Full: 360, Quarter: 110 }));
    await s.page.press('Save');
    expect(server.saveSizeGrid.mock.calls[0]![1]).toMatchObject({ version: 'v3' });
  });

  it('after a save: the price typed next stays, and an old page brings nothing back', async () => {
    const s = open(PortionsList, dish('v1', { Half: 200, Full: 340 }));
    s.type('Price of Half', '210');
    server.saveSizeGrid.mockResolvedValue(dish('v2', { Half: 210, Full: 340 }));
    server.productSizes.mockResolvedValue(dish('v2', { Half: 210, Full: 340 }));
    await s.page.press('Save');
    s.type('Price of Full', '360');
    await s.back(dish('v1', { Half: 200, Full: 340 }));
    expect([s.value('Price of Half'), s.value('Price of Full')]).toEqual(['210', '360']);
    expect(s.alert()).toBe('');
  });
});

/**
 * The page itself, read again: each read gives what the server page answers then, and a screen of another kind in that place is a new,
 * empty one, as in React.
 */
describe('the page read again while the screen is open', () => {
  const down = () => Promise.reject(new TypeError('fetch failed'));
  const kitchen = { capabilities: { sizes: true, stockCounted: false } };
  const retail = { capabilities: { sizes: true, stockCounted: true } };
  const read = async (me: () => Promise<unknown>, sizes: () => Promise<ProductSizes>) => {
    server.me.mockImplementation(me);
    server.productSizes.mockImplementation(sizes);
    const page = (await ProductSizesPage({ params: Promise.resolve({ id: 'p1' }) })) as ReactElement<{ children: ReactElement<{ children: ReactElement | ReactElement[] }>[] }>;
    return [page.props.children[1]!.props.children].flat()[0]!;
  };
  const Place = ({ now }: { now: ReactElement }) => now;
  async function openPage(me: object, sizes: ProductSizes) {
    const props = { now: await read(() => Promise.resolve(me), () => Promise.resolve(sizes)) };
    const page = run(Place, props, { inside: [props.now.type, SizesGrid, PortionsList] });
    const box = (label: string) => page.all('input').find((n) => n.props['aria-label'] === label)?.props as { value: string; onChange: (e: object) => void } | undefined;
    return {
      page,
      value: (label: string) => box(label)?.value,
      type: (label: string, value: string) => box(label)!.onChange({ target: { value } }),
      again: async (...how: Parameters<typeof read>) => {
        props.now = await read(...how);
        await page.settle();
      },
    };
  }
  const NOT_READ = 'Could not read the newest numbers. These are the ones from before.';

  it('a new version is not a new screen: the typed count stays', async () => {
    const s = await openPage(retail, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    await s.again(() => Promise.resolve(retail), () => Promise.resolve(shirt('v2', { '30': 9, '32': 4 })));
    expect([s.value(n30), s.value(n32)]).toEqual(['8', '4']);
  });

  it('the sizes cannot be read: the typed count stays, with a line that says so until they are read', async () => {
    const s = await openPage(retail, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    expect(s.page.words()).not.toContain(NOT_READ);
    await s.again(() => Promise.resolve(retail), down);
    expect(s.value(n30)).toBe('8');
    expect(s.page.words()).toContain(NOT_READ);
    await s.again(() => Promise.resolve(retail), () => Promise.resolve(shirt('v2', { '30': 9, '32': 4 })));
    expect([s.value(n30), s.value(n32)]).toEqual(['8', '4']);
    expect(s.page.words()).not.toContain(NOT_READ);
  });

  it('the same on Portions, with the shop’s /me down too', async () => {
    const s = await openPage(kitchen, dish('v1', { Half: 200, Full: 340 }));
    s.type('Price of Full', '360');
    await s.again(down, down);
    expect(s.value('Price of Full')).toBe('360');
    expect(s.page.words()).toContain(NOT_READ);
  });

  it('after a save the sizes are asked for once more; that failing says the same', async () => {
    const s = await openPage(retail, shirt('v1', { '30': 9, '32': 5 }));
    s.type(n30, '8');
    const saved = shirt('v2', { '30': 8, '32': 5 });
    server.saveSizeGrid.mockResolvedValue(saved);
    await s.page.press('Save');
    s.type(n32, '6');
    const reads = vi.fn().mockResolvedValueOnce(saved).mockImplementation(down);
    await s.again(() => Promise.resolve(retail), reads);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(s.value(n32)).toBe('6');
    expect(s.page.words()).toContain(NOT_READ);
    await s.again(() => Promise.resolve(retail), () => Promise.resolve({ ...saved }));
    expect(s.value(n32)).toBe('6');
    expect(s.page.words()).not.toContain(NOT_READ);
  });

  it('only /me cannot be read: Portions stay Portions, and the grid stays the grid', async () => {
    const portions = await openPage(kitchen, dish('v1', { Half: 200, Full: 340 }));
    portions.type('Price of Full', '360');
    await portions.again(down, () => Promise.resolve(dish('v1', { Half: 200, Full: 340 })));
    expect(portions.value('Price of Full')).toBe('360');
    expect(portions.value('Half, how many')).toBeUndefined();

    const grid = await openPage(retail, shirt('v1', { '30': 9, '32': 5 }));
    grid.type(n30, '8');
    await grid.again(down, () => Promise.resolve(shirt('v1', { '30': 9, '32': 5 })));
    expect(grid.value(n30)).toBe('8');
  });

  it('nothing shown yet and the sizes cannot be read: the error page', async () => {
    const first = await read(() => Promise.resolve(retail), down);
    const page = run(Place, { now: first }, { inside: [first.type] });
    expect(page.all(LoadErrorBanner)).toHaveLength(1);
  });
});
