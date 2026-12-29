import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { run } from '../lib/run-component';
import type { Product, ProductCategory } from '../lib/api-types';

/**
 * Review, 29 Dec 2026 — the Stock list and "Edit / Delete", run for real against a small shop whose connection fails: what they say, what
 * they send, and when they ask the router for the page again. In the installed Next a `router.refresh()` that gets no answer becomes a
 * full page load: with no connection the person lands on the offline page, and the words and every unsaved change are gone.
 */
const refresh = vi.hoisted(() => vi.fn());
vi.mock('react', async (real) => (await import('../lib/run-component')).withHooks(await real()));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: () => {}, replace: () => {} }), usePathname: () => '/stock', useSearchParams: () => new URLSearchParams() }));
vi.mock('next-intl', async (real) => {
  const intl = await real<typeof import('next-intl')>();
  return { ...intl, useLocale: () => 'en', useTranslations: (namespace: string) => intl.createTranslator({ locale: 'en', messages: en, namespace: namespace as never }) };
});
vi.mock('../../shared/a11y/useDialog', () => ({ useDialog: () => {} }));
vi.mock('./shelf-fresh', () => ({ firstShelfOfLoad: () => true, takeSheet: () => null }));

const { ProductsList } = await import('./ProductsList');
const { BulkEditProductsModal } = await import('./BulkEditProductsModal');
const { ConfirmDialog } = await import('../components/ConfirmDialog');
const { ProductCategoriesDropdown } = await import('./DeskProductCategories');
const { ProductSheet } = await import('./ProductSheet');
const { SizeStockRows } = await import('./SizeStockRows');
const { PageHeader } = await import('../components/PageHeader');
const { ExpiringBatches } = await import('./ExpiringBatches');
const { MenuKebab } = await import('./MenuKebab');

// Many draws: over vitest's 5 s on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
const product = (i: number, categoryId: string | null = null): Product =>
  ({ id: `p${i}`, name: `Flask ${i}`, priceMinor: '100', currency: 'INR', stock: 2, stockAllSizes: 2, costMinor: '50', active: true, categoryId, categoryName: categoryId && 'Bottles', variantCount: 0, shelfKey: (i + 1).toString(16).padStart(12, '0'), sold: 0, sku: null, barcode: null }) as unknown as Product;

/** `ok`; `late`: it is deleted, and the answer is lost; `never`: the request does not arrive; `changed`: refused, the shelf holds other pieces. The reads fail while `offline`. */
type How = 'ok' | 'late' | 'never' | 'changed' | 'refused';
let shop: { products: Product[]; categories: ProductCategory[] };
let next: How[];
let offline: boolean;
/** The connection is there and the shop is not: every read is a 502, and no `online` comes. */
let down: boolean;
let deletes: string[][];
/** Held requests, in the order they are sent: `lost` or `ok` when the test lets each go. A read's answer is the shop as it was asked. */
let heldReads: Array<Promise<'ok' | 'lost'>>;
let heldDelete: Promise<void> | null;
/** The browser says the connection is back. */
let listening: Set<() => void>;
const connectionBack = async (screen: { settle: () => Promise<void> }) => {
  offline = false;
  for (const l of [...listening]) l();
  await screen.settle();
};
const hold = <T,>() => {
  let go = (_: T) => {};
  const held = new Promise<T>((done) => (go = done));
  return { held, go };
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const answer = async (input: string, init: RequestInit = {}): Promise<Response> => {
  const url = new URL(input, 'http://localhost');
  const lost = () => new TypeError('Failed to fetch');
  if ((init.method ?? 'GET') === 'DELETE') {
    const how = next.shift() ?? (offline ? 'never' : 'ok');
    const id = url.pathname.split('/').pop()!;
    const ids = url.searchParams.get('ids')?.split(',') ?? [id];
    deletes.push(ids);
    if (heldDelete) await heldDelete;
    if (how === 'never') throw lost();
    if (how === 'refused') return json({ error: 'Not allowed here' }, 403);
    if (how === 'changed') return json({ error: 'Changed', code: url.pathname.includes('product-categories') ? 'category_changed' : 'product_changed' }, 409);
    if (url.pathname.includes('product-categories')) {
      if (!shop.categories.some((c) => c.id === id)) return json({ error: 'Category not found' }, 404);
      shop.categories = shop.categories.filter((c) => c.id !== id);
      const withThem = url.searchParams.get('deleteProducts') === 'true';
      shop.products = withThem ? shop.products.filter((p) => p.categoryId !== id) : shop.products.map((p) => (p.categoryId === id ? { ...p, categoryId: null } : p));
      if (how === 'late') throw lost();
      return json({ released: 0 });
    }
    const gone = ids.filter((x) => !shop.products.some((p) => p.id === x));
    if (gone.length > 0) return url.searchParams.has('ids') ? json({ error: 'Some are gone', field: 'ids', productIds: gone }, 400) : json({ error: 'Product not found' }, 404);
    shop.products = shop.products.filter((p) => !ids.includes(p.id));
    if (how === 'late') throw lost();
    return url.searchParams.has('ids') ? json({ ok: true, deleted: ids.length }) : new Response(null, { status: 204 });
  }
  if (url.pathname.endsWith('/products/all') && heldReads.length > 0) {
    const then = shop.products;
    if ((await heldReads.shift()) === 'lost') throw lost();
    return json(then);
  }
  if (offline) throw lost();
  if (down && (init.method ?? 'GET') === 'GET') return json({ error: 'Bad gateway' }, 502);
  if (init.method === 'POST' && url.pathname.endsWith('/product-categories')) {
    const made = { id: 'c2', name: 'Lunch boxes', count: 0, sort: 1 } as unknown as ProductCategory;
    shop.categories = [...shop.categories, made];
    return json(made);
  }
  if (init.method === 'POST' && url.pathname.endsWith('/barcodes')) return json({ products: 1, sizes: 0 });
  if (url.pathname.endsWith('/sizes')) return json({ axes: [{ name: 'Size' }], variants: [{ id: 'v1', option1: 'S', option2: null, stock: shop.products[0]!.stock, active: true }] });
  if (url.pathname.endsWith('/products/all')) return json(shop.products);
  if (url.pathname.endsWith('/product-categories')) return json(shop.categories);
  return json([]);
};

beforeEach(() => {
  refresh.mockClear();
  [next, offline, down, deletes, heldReads, heldDelete, listening] = [[], false, false, [], [], null, new Set()];
  vi.stubGlobal('fetch', answer);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener: (type: string, l: () => void) => void (type === 'online' && listening.add(l)), removeEventListener: (_: string, l: () => void) => void listening.delete(l), location: { pathname: '/stock' }, setTimeout, clearTimeout });
  vi.stubGlobal('document', { querySelector: () => null, activeElement: null, documentElement: { lang: 'en' }, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => vi.unstubAllGlobals());

const open = (products: Product[], categories: ProductCategory[] = []) => {
  shop = { products, categories };
  const props = { branchId: 'b', products, categories, counted: true, canStockTake: true, heading: 'Stock', initialFilter: 'all', initialDates: null } as unknown as Parameters<typeof ProductsList>[0];
  return run(ProductsList, props, { inside: [BulkEditProductsModal, ConfirmDialog] });
};
type Screen = ReturnType<typeof open>;
const editDelete = async (screen: Screen) => {
  const tool = screen.all(MenuKebab).flatMap((k) => k.props.items as { label: string; onSelect: () => void }[]).find((i) => i.label === t('bulkTable.open'))!;
  tool.onSelect();
  await screen.settle();
};
/** The X of "Edit / Delete", or its Done. */
const closeEdit = async (screen: Screen) => {
  (screen.all('button').find((n) => String(n.props.className).includes('bulk-edit-close'))!.props.onClick as () => void)();
  await screen.settle();
};
/** What the bar under the tools says: the note, the refusal, the open question. */
const said = (screen: Screen) => screen.all('div').filter((n) => /^banner|bulk-confirm-bar/.test(String(n.props.className ?? ''))).map((n) => n.words).join(' | ');
const shelf = (n: number, categoryId: string | null = null) => Array.from({ length: n }, (_, i) => product(i, categoryId));
const bottles = (count: number) => [{ id: 'c1', name: 'Bottles', count, sort: 0 } as unknown as ProductCategory];

/** A question that was asked again takes no yes for a second (use-read-first.ts). */
const readIt = async (screen: Screen) => {
  await new Promise((done) => setTimeout(done, 1050));
  await screen.settle();
};

/** Filters, and the trash of the category. */
const askCategory = async (screen: Screen, count: number) => {
  if (screen.all(ProductCategoriesDropdown).length === 0) (screen.all('button').find((n) => String(n.props.className).startsWith('prd-filter-btn'))!.props.onClick as () => void)();
  (screen.all(ProductCategoriesDropdown)[0]!.props.onDelete as (c: ProductCategory) => void)(bottles(count)[0]!);
};

describe('no connection: the page is not asked for again, so what the screen says and what was typed stay', () => {
  it('"Delete all shown", the second hundred lost: the first leave the list, the typed price stays, no refresh', async () => {
    const screen = open(shelf(150));
    await editDelete(screen);
    const price = screen.all('input').find((n) => n.props.value === '1')!;
    (price.props.onChange as (e: object) => void)({ target: { value: '9' } });
    const last = screen.all('input').filter((n) => n.props.value === '1').at(-1)!;
    (last.props.onChange as (e: object) => void)({ target: { value: '7' } });
    await screen.press('Delete all 150 shown');
    [next, offline] = [['ok', 'never'], true];
    await screen.press('Yes, delete 150');
    expect(said(screen)).toContain('100 items deleted. We got no answer. These may already be deleted.');
    expect(refresh).not.toHaveBeenCalled();
    screen.button('Yes, delete 50');
    expect(screen.all('input').some((n) => n.props.value === '7')).toBe(true);
  });

  it('the same with none deleted; with a connection the list is read, and the page is when it closes', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete all 3 shown');
    offline = true;
    await screen.press('Yes, delete 3');
    expect(refresh).not.toHaveBeenCalled();
    offline = false;
    next = ['never'];
    await screen.press('Yes, delete 3');
    await screen.press('Cancel');
    await closeEdit(screen);
    expect(refresh).toHaveBeenCalled();
  });

  it('some shown are already gone, and the read after it fails', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    shop.products = shop.products.slice(1);
    offline = true;
    next = ['ok'];
    await screen.press('Delete all 3 shown');
    await screen.press('Yes, delete 3');
    expect(said(screen)).toContain('Somebody already deleted 1 of these items.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a row and a category of "Edit / Delete": gone already, and the read after it fails', async () => {
    const screen = open(shelf(3, 'c1'), bottles(3));
    offline = true;
    shop = { products: [], categories: [] };
    await editDelete(screen);
    next = ['ok'];
    await screen.press('Delete Flask 0');
    await screen.press('Delete permanently');
    expect(said(screen)).toContain('Somebody already deleted Flask 0.');
    const select = screen.all('select').find((n) => n.props['aria-label'] === t('cols.category') && n.props.value === 'all')!;
    (select.props.onChange as (e: object) => void)({ target: { value: 'c1' } });
    await screen.press('Delete Bottles and its 2 items');
    next = ['ok'];
    await screen.press('Yes, delete 2');
    expect(said(screen)).toContain('Somebody already deleted the category Bottles.');
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('the same on the Stock list', () => {
  it('a product and a category gone already, and the read after it fails: the notice stays, no refresh', async () => {
    const screen = open(shelf(3, 'c1'), bottles(3));
    shop = { products: [], categories: [] };
    offline = true;
    await screen.press(/^Flask 0/);
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(0, 'c1'));
    next = ['ok'];
    await screen.press('Delete permanently');
    expect(screen.words()).toContain('Somebody already deleted Flask 0.');
    await askCategory(screen, 2);
    next = ['ok'];
    await screen.press('Delete Bottles & 2 items');
    expect(screen.words()).toContain('Somebody already deleted the category Bottles.');
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('an item is counted once', () => {
  it('150 shown, the first hundred lost and never sent; then they go and the rest is lost: 100, not 200', async () => {
    const screen = open(shelf(150));
    await editDelete(screen);
    await screen.press('Delete all 150 shown');
    offline = true;
    await screen.press('Yes, delete 150');
    offline = false;
    next = ['ok', 'never'];
    await screen.press('Yes, delete 150');
    expect(said(screen)).toContain("100 items deleted. That didn't work.");
    screen.button('Yes, delete 50');
    // 150 rows drawn many times: near vitest's 5 s on a busy machine.
  }, 30_000);

  it('30 shown, two lost answers: 30, not 60', async () => {
    const screen = open(shelf(30));
    await editDelete(screen);
    await screen.press('Delete all 30 shown');
    offline = true;
    await screen.press('Yes, delete 30');
    offline = false;
    next = ['late'];
    await screen.press('Yes, delete 30');
    expect(said(screen)).toBe('30 items deleted.');
  });
});

describe('deleted by this person, and the answer was lost: the next try does not put it on somebody else', () => {
  it('a row of "Edit / Delete"', async () => {
    const screen = open(shelf(2));
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    [next, down] = [['late'], true];
    await screen.press('Delete permanently');
    expect(said(screen)).toContain(t('deleteNoAnswer'));
    down = false;
    await screen.press('Delete permanently');
    expect(said(screen)).toBe('Deleted Flask 0.');
    expect(deletes).toEqual([['p0'], ['p0']]);
  });

  it('a category there, with its items', async () => {
    const screen = open([...shelf(3, 'c1'), product(9)], bottles(3));
    await editDelete(screen);
    (screen.all('select')[0]!.props.onChange as (e: object) => void)({ target: { value: 'c1' } });
    await screen.press('Delete Bottles and its 3 items');
    [next, down] = [['late'], true];
    await screen.press('Yes, delete 3');
    down = false;
    await screen.press('Yes, delete 3');
    expect(said(screen)).toBe('Deleted Bottles and its 3 items.');
  });

  it('a product, and a category, on the Stock list', async () => {
    const screen = open([...shelf(3, 'c1'), product(9)], bottles(3));
    await screen.press(/^Flask 9/);
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(9));
    [next, down] = [['late'], true];
    await screen.press('Delete permanently');
    down = false;
    await screen.press('Delete permanently');
    expect(screen.words()).toContain('Deleted Flask 9.');
    expect(screen.words()).not.toContain('Somebody');

    await askCategory(screen, 3);
    [next, down] = [['late'], true];
    await screen.press('Delete Bottles & 3 items');
    down = false;
    await screen.press('Delete Bottles & 3 items');
    expect(screen.words()).toContain('Deleted Bottles and its 3 items.');
    expect(screen.words()).not.toContain('Somebody');
  });

  it('"Delete category only", and the answer was lost: its items are still there, and it does not say they went', async () => {
    const screen = open(shelf(3, 'c1'), bottles(3));
    await askCategory(screen, 3);
    [next, down] = [['never', 'late'], true];
    await screen.press('Delete Bottles & 3 items');
    await screen.press('Delete category only (keep 3 items)');
    down = false;
    await screen.press('Delete category only (keep 3 items)');
    expect(screen.words()).toContain('Deleted the category Bottles.');
    expect(screen.words()).not.toContain('its 3 items.');
    expect(shop.products).toHaveLength(3);
  });

  it('it is still known after "Edit / Delete" is closed and opened again; one never asked for is somebody else’s', async () => {
    const screen = open(shelf(2));
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    [next, offline] = [['late'], true];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    await closeEdit(screen);
    expect(screen.all(BulkEditProductsModal)).toHaveLength(0);
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    offline = false;
    await screen.press('Delete permanently');
    expect(said(screen)).toBe('Deleted Flask 0.');
    shop.products = [];
    await screen.press('Delete Flask 1');
    await screen.press('Delete permanently');
    expect(said(screen)).toBe('Somebody already deleted Flask 1.');
  });
});

/** Review, 29 Dec 2026 — "Deleted Flask 9." for a delete somebody else made, after this person's lost one was refused as changed. */
describe('on the Stock list, a refusal that reads the list again settles what was unsure', () => {
  const askProduct = async (screen: Screen, i: number) => {
    await screen.press(new RegExp(`^Flask ${i}`));
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(i));
    await screen.settle();
  };

  it('a product: lost, then "has changed", then somebody else deletes it', async () => {
    const screen = open(shelf(2));
    await askProduct(screen, 0);
    next = ['never', 'changed'];
    await screen.press('Delete permanently');
    await readIt(screen);
    await screen.press('Delete permanently');
    expect(screen.words()).toContain(t('changedLookAgain'));
    await screen.press('Cancel');
    shop.products = shop.products.slice(1);
    await askProduct(screen, 0);
    await screen.press('Delete permanently');
    expect(screen.words()).toContain('Somebody already deleted Flask 0.');
  });

  it('that read is of the products only: a category deleted here, its answer lost, is still this person’s', async () => {
    const screen = open([...shelf(2, 'c1'), product(9)], bottles(2));
    await askCategory(screen, 2);
    [next, offline] = [['late'], true];
    await screen.press('Delete Bottles & 2 items');
    await screen.press('Cancel');
    offline = false;
    await askProduct(screen, 9);
    next = ['changed'];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    await askCategory(screen, 2);
    await screen.press(/^Delete (Bottles|category$)/);
    expect(screen.words()).toContain('Deleted the category Bottles.');
    expect(screen.words()).not.toContain('Somebody');
  });

  it('a category: the same', async () => {
    const screen = open(shelf(2, 'c1'), bottles(2));
    await askCategory(screen, 2);
    next = ['never', 'changed'];
    await screen.press('Delete Bottles & 2 items');
    await readIt(screen);
    await screen.press('Delete Bottles & 2 items');
    expect(screen.words()).toContain(t('categories.changedLookAgain'));
    await screen.press('Cancel');
    shop = { products: [], categories: [] };
    await askCategory(screen, 2);
    await screen.press('Delete Bottles & 2 items');
    expect(screen.words()).toContain('Somebody already deleted the category Bottles.');
  });
});

/** Review, 29 Dec 2026 — "These counts may be out of date" was said in "Edit / Delete" only: closed, the old counts stood there unsaid. */
describe('"Edit / Delete" closed after a read that failed', () => {
  const old = t('shelfMayBeOld');
  const failedRead = async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete all 3 shown');
    offline = true;
    next = ['late'];
    await screen.press('Yes, delete 3');
    expect(said(screen)).toContain(old);
    return screen;
  };
  const rows = (screen: Screen) => screen.words().match(/Flask \d/g)?.length ?? 0;

  it('the list is read again, and shows what is there', async () => {
    const screen = await failedRead();
    offline = false;
    await closeEdit(screen);
    expect(rows(screen)).toBe(0);
    expect(screen.words()).not.toContain(old);
  });

  it('that fails too: the Stock list says so, also after a question is opened and closed, and until a read is OK', async () => {
    const screen = await failedRead();
    await closeEdit(screen);
    expect(screen.all(BulkEditProductsModal)).toHaveLength(0);
    expect(rows(screen)).toBeGreaterThan(0);
    expect(said(screen)).toBe(`${old}${t('sizesList.retry')}`);
    expect(refresh).not.toHaveBeenCalled();
    await screen.press(/^Flask 1/);
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(1));
    await screen.press('Cancel');
    expect(said(screen)).toBe(`${old}${t('sizesList.retry')}`);
    await editDelete(screen);
    await screen.press('Delete Flask 1');
    offline = false;
    await screen.press('Delete permanently');
    await closeEdit(screen);
    expect(screen.words()).not.toContain(old);
    expect(rows(screen)).toBe(0);
  });

  it('a stock save that lands during that read: the answer is not used, and the list is read once more', async () => {
    const screen = await failedRead();
    offline = false;
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const body = answer(input, init);
      if (input.includes('/products/all')) await held;
      return body;
    });
    await closeEdit(screen);
    await screen.press(/^Flask 1/);
    (screen.all(ProductSheet)[0]!.props.onSaved as (p: Product) => void)({ ...product(1), stock: 9 });
    await screen.settle();
    shop.products = [{ ...product(1), stock: 9 }];
    release();
    await screen.settle();
    expect(rows(screen)).toBe(1);
    expect(screen.words()).not.toContain(old);
  });

  it('closed with nothing read: nothing is read', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    shop.products = [];
    await closeEdit(screen);
    expect(rows(screen)).toBeGreaterThan(0);
    expect(said(screen)).toBe('');
  });
});

/**
 * Blind QA, 29 Dec 2026 — the answer of a delete was lost and the person tapped Cancel, or Done, instead of trying again: "Ghost ball,
 * 4 left" and "Products 4" stayed though 3 were left, with no word that the counts may be old, also with the connection back.
 */
describe('a delete with no answer, and the person does not try again: the list is read again', () => {
  const old = t('shelfMayBeOld');
  const has = (screen: Screen, i: number) => screen.words().includes(`Flask ${i}`);
  const askProduct = async (screen: Screen, i: number, categoryId: string | null = null) => {
    await screen.press(new RegExp(`^Flask ${i}`));
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(i, categoryId));
    await screen.settle();
  };
  const inEdit = (screen: Screen) => screen.all(BulkEditProductsModal)[0]!.words;
  const lose = async (screen: Screen, yes: string, how: How[] = ['late']) => {
    [next, offline] = [how, true];
    await screen.press(yes);
  };

  it('the product’s question: Cancel reads the list, says it is deleted, and closes its sheet', async () => {
    const screen = open(shelf(4));
    await askProduct(screen, 0);
    await lose(screen, 'Delete permanently');
    offline = false;
    await screen.press('Cancel');
    expect(said(screen)).toBe('Deleted Flask 0.');
    expect(screen.all(ProductSheet)).toHaveLength(0);
    expect(screen.words().match(/Flask \d/g)).toEqual(['Flask 0', 'Flask 1', 'Flask 2', 'Flask 3']);
    expect(deletes).toHaveLength(1);
  });

  it('with no connection it says the counts may be old; when the connection is back it is read, and the words go', async () => {
    const screen = open(shelf(4));
    await askProduct(screen, 0);
    await lose(screen, 'Delete permanently');
    await screen.press('Cancel');
    expect(said(screen)).toBe(`${old}${t('sizesList.retry')}`);
    expect(has(screen, 0)).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    await connectionBack(screen);
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('the request never arrived: the product stays, and nothing is said of it', async () => {
    const screen = open(shelf(2));
    await askProduct(screen, 0);
    await lose(screen, 'Delete permanently', ['never']);
    offline = false;
    await screen.press('Cancel');
    expect(has(screen, 0)).toBe(true);
    expect(said(screen)).toBe('');
  });

  it('a category, with the list filtered to it: it goes, its items go, and the filter lets go of it', async () => {
    const screen = open([...shelf(3, 'c1'), product(9)], bottles(3));
    await askCategory(screen, 3);
    (screen.all(ProductCategoriesDropdown)[0]!.props.onToggle as (id: string) => void)('c1');
    await screen.settle();
    expect(has(screen, 9)).toBe(false);
    await lose(screen, 'Delete Bottles & 3 items');
    offline = false;
    await screen.press('Cancel');
    expect(said(screen)).toBe('Deleted Bottles and its 3 items.');
    expect(has(screen, 9)).toBe(true);
    expect(has(screen, 1)).toBe(false);
  });

  it('a row of "Edit / Delete": Cancel reads it there; Done with the question still open reads it on the Stock list', async () => {
    for (const leave of ['Cancel', 'Done']) {
      const screen = open(shelf(4));
      await editDelete(screen);
      await screen.press('Delete Flask 0');
      await lose(screen, 'Delete permanently');
      offline = false;
      if (leave === 'Cancel') {
        await screen.press('Cancel');
        expect(said(screen)).toBe('Deleted Flask 0.');
        expect(inEdit(screen)).toContain('3 shown · 3 total');
      }
      await closeEdit(screen);
      expect(has(screen, 1)).toBe(true);
      expect(screen.words().replace('Deleted Flask 0.', '')).not.toContain('Flask 0');
      expect(screen.words()).not.toContain(old);
    }
  });

  it('a row, with no connection at Cancel: said there; the connection back reads it there, and a typed price stays', async () => {
    const screen = open(shelf(4));
    await editDelete(screen);
    const price = screen.all('input').filter((n) => n.props.value === '1').at(-1)!;
    (price.props.onChange as (e: object) => void)({ target: { value: '7' } });
    await screen.press('Delete Flask 0');
    await lose(screen, 'Delete permanently');
    await screen.press('Cancel');
    expect(inEdit(screen)).toContain(old);
    await connectionBack(screen);
    expect(said(screen)).toBe('Deleted Flask 0.');
    expect(screen.all('input').some((n) => n.props.value === '7')).toBe(true);
  });

  it('the connection comes back while another question is open: nothing moves under it until it is closed', async () => {
    const screen = open(shelf(4));
    await askProduct(screen, 0);
    await lose(screen, 'Delete permanently');
    await screen.press('Cancel');
    await askProduct(screen, 1);
    await connectionBack(screen);
    expect(screen.words()).toContain('Delete Flask 1?');
    expect(has(screen, 0)).toBe(true);
    await screen.press('Cancel');
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('a category of "Edit / Delete": Cancel', async () => {
    const screen = open([...shelf(3, 'c1'), product(9)], bottles(3));
    await editDelete(screen);
    (screen.all('select')[0]!.props.onChange as (e: object) => void)({ target: { value: 'c1' } });
    await screen.press('Delete Bottles and its 3 items');
    await lose(screen, 'Yes, delete 3');
    offline = false;
    await screen.press('Cancel');
    expect(said(screen)).toBe('Deleted Bottles and its 3 items.');
    expect(inEdit(screen)).toContain('1 shown · 1 total');
  });

  it('a part of "Delete all shown", then Done: the Stock list says the counts may be old until the connection is back', async () => {
    const screen = open(shelf(150));
    await editDelete(screen);
    await screen.press('Delete all 150 shown');
    await lose(screen, 'Yes, delete 150', ['ok', 'late']);
    await closeEdit(screen);
    expect(said(screen)).toBe(`${old}${t('sizesList.retry')}`);
    await connectionBack(screen);
    expect(said(screen)).toBe('50 items deleted.');
    expect(screen.words()).not.toMatch(/Flask \d/);
  }, 30_000);

  it('Done while a row’s delete is on its way, and its answer is lost: read then', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    const { held, go } = hold<void>();
    [heldDelete, next] = [held, ['late']];
    await screen.press('Delete permanently');
    await closeEdit(screen);
    expect(has(screen, 0)).toBe(true);
    go();
    await screen.settle();
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('asked about again before that read is answered: it says deleted, not that somebody else did it', async () => {
    const screen = open(shelf(3));
    await askProduct(screen, 0);
    next = ['late'];
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(0));
    await screen.settle();
    go('ok');
    await screen.settle();
    await screen.press('Delete permanently');
    expect(screen.words()).toContain('Deleted Flask 0.');
    expect(screen.words()).not.toContain('Somebody');
  });

  it('a read sent before a second lost delete does not settle that one', async () => {
    const screen = open(shelf(3));
    await askProduct(screen, 0);
    next = ['never', 'late'];
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    await askProduct(screen, 1);
    await screen.press('Delete permanently');
    expect(screen.words()).toContain(t('deleteNoAnswer'));
    go('ok');
    await screen.settle();
    expect(said(screen)).toBe('Deleted Flask 1.');
  });
});

/** Blind QA, 29 Dec 2026 — "These counts may be out of date" stayed over a count that was right, until Stock was left. */
describe('a good read takes the out of date line away', () => {
  const old = t('shelfMayBeOld');
  const cut = async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete all 3 shown');
    [next, offline] = [['never'], true];
    await screen.press('Yes, delete 3');
    return screen;
  };

  it('"Edit / Delete" opened again with a connection: read at once; one product deleted, Done, and no line', async () => {
    const screen = await cut();
    await closeEdit(screen);
    expect(said(screen)).toBe(`${old}${t('sizesList.retry')}`);
    offline = false;
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    await screen.press('Delete permanently');
    await closeEdit(screen);
    expect(said(screen)).toBe('');
    expect(screen.words()).not.toContain('Flask 0');
  });

  it('opened while there was still none: the good delete there reads the list, and the line goes', async () => {
    const screen = await cut();
    await closeEdit(screen);
    await editDelete(screen);
    expect(said(screen)).toContain(old);
    await screen.press('Delete Flask 0');
    offline = false;
    await screen.press('Delete permanently');
    expect(said(screen)).not.toContain(old);
    await closeEdit(screen);
    expect(said(screen)).toBe('');
  });

  it('an older read that fails after a good one says nothing', async () => {
    const screen = await cut();
    const { held, go } = hold<'lost'>();
    heldReads = [held];
    await closeEdit(screen);
    offline = false;
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    await screen.press('Delete permanently');
    await closeEdit(screen);
    go('lost');
    await screen.settle();
    expect(said(screen)).toBe('');
  });
});

/** Code review, 29 Dec 2026 — of the read above: what it left as it was, what it took away, and what never asked for it again. */
describe('that read, and the rest of the screen', () => {
  const old = t('shelfMayBeOld');
  const again = t('sizesList.retry');
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const askProduct = async (screen: Screen, i: number) => {
    await screen.press(new RegExp(`^Flask ${i}`));
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(i));
    await screen.settle();
  };
  const loseRow = async (screen: Screen, i: number, how: How = 'never') => {
    await screen.press(`Delete Flask ${i}`);
    [next, offline] = [[how], true];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
  };
  /** What has the focus: a field of the dialog, or nothing. */
  const focusOn = (field: boolean) => void ((document as unknown as { activeElement: unknown }).activeElement = field ? { matches: (to: string) => to.includes('input') } : null);
  const leaveField = async (screen: Screen) => {
    focusOn(false);
    (screen.all('div').find((n) => n.props.className === 'bulk-edit-modal')!.props.onBlur as (() => void) | undefined)?.();
    await wait(350);
    await screen.settle();
  };

  it('the open sheet and the opened sizes get the new counts too', async () => {
    const screen = open([{ ...product(0), variantCount: 1 } as Product, product(1)]);
    const bar = screen.all('button').find((n) => n.props['aria-expanded'] === false && /size/i.test(n.words))!;
    (bar.props.onClick as () => void)();
    await screen.settle();
    expect(screen.words()).toContain('S:2');
    await askProduct(screen, 0);
    next = ['never'];
    shop.products = shop.products.map((p, i) => (i === 0 ? { ...p, stock: 5, stockAllSizes: 5 } : p));
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    expect((screen.all(ProductSheet)[0]!.props.product as Product).stock).toBe(5);
    expect(screen.words()).toContain('S:5');
  });

  it('a 502, with no "online" to come: "Try again" reads the list, there and in "Edit / Delete"', async () => {
    for (const edit of [false, true]) {
      const screen = open(shelf(3));
      if (edit) {
        await editDelete(screen);
        await screen.press('Delete Flask 0');
      } else await askProduct(screen, 0);
      [next, down] = [['late'], true];
      await screen.press('Delete permanently');
      await screen.press('Cancel');
      expect(said(screen)).toBe(old + again);
      await screen.press(again);
      expect(said(screen)).toBe(old + again);
      down = false;
      await screen.press(again);
      expect(said(screen)).toBe('Deleted Flask 0.');
    }
  });

  it('"Try again" is on the line of an open question too', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete all 3 shown');
    offline = true;
    await screen.press('Yes, delete 3');
    expect(said(screen)).toContain(old + again);
  });

  it('the connection comes back while a read of "Edit / Delete" is on its way, and that read fails: it is read once more', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    next = ['late'];
    const { held, go } = hold<'lost'>();
    heldReads = [held];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    await connectionBack(screen);
    go('lost');
    await screen.settle();
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('a price being typed when the connection comes back: the read waits until the field is left, and never takes a field away', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await loseRow(screen, 0, 'late');
    focusOn(true);
    await connectionBack(screen);
    expect(said(screen)).toBe(old + again);
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await leaveField(screen);
    const price = screen.all('input').filter((n) => n.props.type === 'number').at(-1)!;
    expect(price.props.disabled).toBe(false);
    expect(screen.button('Delete Flask 1').props.disabled).toBe(true);
    (price.props.onChange as (e: object) => void)({ target: { value: '1500' } });
    go('ok');
    await screen.settle();
    expect(said(screen)).toBe('Deleted Flask 0.');
    expect(screen.all('input').some((n) => n.props.value === '1500')).toBe(true);
  });

  it('from one field to the next is still typing', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await loseRow(screen, 0, 'late');
    focusOn(true);
    await connectionBack(screen);
    (screen.all('div').find((n) => n.props.className === 'bulk-edit-modal')!.props.onBlur as (() => void) | undefined)?.();
    await wait(350);
    await screen.settle();
    expect(said(screen)).toBe(old + again);
  });

  it('the page is not asked for again while "Edit / Delete" is open; it is, once, when it closes', async () => {
    const screen = open(shelf(4));
    await editDelete(screen);
    await loseRow(screen, 0, 'late');
    await connectionBack(screen);
    await screen.press('Delete Flask 1');
    await screen.press('Delete permanently');
    expect(said(screen)).toBe('Deleted Flask 1.');
    expect(refresh).not.toHaveBeenCalled();
    await closeEdit(screen);
    expect(refresh).toHaveBeenCalledTimes(1);
    await editDelete(screen);
    await closeEdit(screen);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('closed with no connection: not asked for, that would be a full page load', async () => {
    const screen = open(shelf(4));
    await editDelete(screen);
    await screen.press('Delete Flask 1');
    await screen.press('Delete permanently');
    vi.stubGlobal('navigator', { onLine: false });
    await closeEdit(screen);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a barcode made: the list it reads takes the out of date line away', async () => {
    const screen = open(shelf(3));
    await askProduct(screen, 0);
    [next, down] = [['late'], true];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    expect(said(screen)).toContain(old);
    down = false;
    const row = screen.all(MenuKebab).flatMap((k) => k.props.items as { label: string; onSelect: () => void }[]).filter((i) => i.label === t('rowMenu.generate')).at(-1)!;
    row.onSelect();
    await screen.settle();
    expect(said(screen)).not.toContain(old);
    expect(screen.all(ProductSheet)).toHaveLength(0);
  });

  it('a category added while the read is on its way stays', async () => {
    const screen = open([...shelf(2, 'c1'), product(9)], bottles(2));
    await askProduct(screen, 9);
    next = ['never'];
    await screen.press('Delete permanently');
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    const before = shop.categories;
    await screen.press('Cancel');
    (screen.all('button').find((n) => String(n.props.className).startsWith('prd-filter-btn'))!.props.onClick as () => void)();
    const names = () => (screen.all(ProductCategoriesDropdown)[0]!.props.categories as ProductCategory[]).map((c) => c.name);
    await (screen.all(ProductCategoriesDropdown)[0]!.props.onAdd as (name: string) => Promise<void>)('Lunch boxes');
    await screen.settle();
    expect(before).toHaveLength(1);
    expect(names()).toContain('Lunch boxes');
    go('ok');
    await screen.settle();
    expect(names()).toContain('Lunch boxes');
  });

  /** Every product of the shop but the first is as it was; the first now has `n`. */
  const nowLeft = (n: number) => void (shop.products = shop.products.map((p, i) => (i === 0 ? { ...p, stock: n, stockAllSizes: n } : p)));
  const typeIn = (screen: Screen, has: string, value: string) => (screen.all('input').find((n) => String(n.props.className).includes(has))!.props.onChange as (e: object) => void)({ target: { value } });
  const bar = (screen: Screen) => said(screen).split(' | ').filter((l) => l.includes(old));

  it('"Edit / Delete": a category added or renamed, a save, and one that is refused: the line stays until a read is good', async () => {
    const screen = open(shelf(3, 'c1'), bottles(3));
    await editDelete(screen);
    await loseRow(screen, 0, 'late');
    offline = false;
    down = true;
    const acts: Record<string, () => Promise<void>> = {
      add: async () => {
        await screen.press(t('bulkTable.addCategoryBtn'));
        typeIn(screen, 'bulk-add-cat-input', 'Lunch boxes');
        await screen.press(t('categories.add'));
        expect(shop.categories).toHaveLength(2);
      },
      'add refused': async () => {
        await screen.press(t('bulkTable.addCategoryBtn'));
        typeIn(screen, 'bulk-add-cat-input', 'Lunch bags');
        offline = true;
        await screen.press(t('categories.add'));
        offline = false;
        expect(said(screen)).toContain("That didn't work.");
        await screen.press(t('categories.cancel'));
      },
      rename: async () => {
        (screen.all('select')[0]!.props.onChange as (e: object) => void)({ target: { value: 'c1' } });
        await screen.press('Rename Bottles');
        typeIn(screen, 'bulk-add-cat-input', 'Flasks');
        await screen.press(t('bulkTable.renameSave'));
      },
      save: async () => {
        const price = screen.all('input').filter((n) => n.props.type === 'number').at(-1)!;
        (price.props.onChange as (e: object) => void)({ target: { value: '1500' } });
        await screen.press(t('bulkTable.saveChanges', { count: 1 }));
      },
    };
    for (const [name, act] of Object.entries(acts)) {
      await act();
      expect(bar(screen), name).toHaveLength(1);
      expect(bar(screen)[0], name).toContain(again);
    }
    down = false;
    await screen.press(again);
    expect(said(screen)).not.toContain(old);
    expect(said(screen)).toContain('Deleted Flask 0.');
  });

  it('an iPhone leaves the focus in the field when a button is tapped: Cancel and "Try again" read at once, and the line stays until the answer', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await screen.press('Delete Flask 0');
    focusOn(true);
    [next, offline] = [['late'], true];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    expect(said(screen)).toBe(old + again);
    offline = false;
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await screen.press(again);
    expect(heldReads).toHaveLength(0);
    expect(said(screen)).toBe(old + again);
    go('ok');
    await screen.settle();
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('a question asked and closed again: the line does not go before the read has answered', async () => {
    const screen = open(shelf(3));
    await editDelete(screen);
    await loseRow(screen, 0, 'never');
    offline = false;
    await screen.press('Delete all 3 shown');
    expect(said(screen)).toContain(old);
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await screen.press('Cancel');
    expect(said(screen)).toContain(old);
    go('ok');
    await screen.settle();
    expect(said(screen)).toBe('');
  });

  it('the size rows of the open sheet are read again too', async () => {
    shop = { products: [{ ...product(0), variantCount: 1 } as Product, product(1)], categories: [] };
    const props = { branchId: 'b', products: shop.products, categories: [], counted: true, canStockTake: true, heading: 'Stock', initialFilter: 'all', initialDates: null } as unknown as Parameters<typeof ProductsList>[0];
    const screen = run(ProductsList, props, { inside: [BulkEditProductsModal, ConfirmDialog, ProductSheet, SizeStockRows] });
    await screen.press(/^Flask 0/);
    await screen.press(t('form.part.stock'));
    const inSheet = () => screen.all(SizeStockRows)[0]!.words;
    expect(inSheet()).toContain('2');
    (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(0));
    await screen.settle();
    next = ['never'];
    nowLeft(6);
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    expect(inSheet()).toContain('6');
  });

  it('"Edit / Delete": Enter in the name of a new category does nothing while a read or a row’s delete is on its way', async () => {
    const screen = open(shelf(3), bottles(0));
    await editDelete(screen);
    await screen.press(t('bulkTable.addCategoryBtn'));
    typeIn(screen, 'bulk-add-cat-input', 'Lunch boxes');
    const enter = async () => {
      (screen.all('input').find((n) => String(n.props.className).includes('bulk-add-cat-input'))!.props.onKeyDown as (e: object) => void)({ key: 'Enter', preventDefault() {} });
      await screen.settle();
    };
    await screen.press('Delete Flask 0');
    next = ['changed'];
    const { held, go } = hold<'ok'>();
    heldReads = [held];
    await screen.press('Delete permanently');
    await enter();
    expect(screen.button(t('categories.add')).props.disabled).toBe(true);
    expect(shop.categories).toHaveLength(1);
    go('ok');
    await screen.settle();
    await enter();
    expect(shop.categories).toHaveLength(2);
    expect(screen.all('option').some((o) => o.words.startsWith('Lunch boxes'))).toBe(true);
  });

  it('the Stock list: "Try again" waits for its read', async () => {
    const screen = open(shelf(3));
    await askProduct(screen, 0);
    [next, down] = [['late'], true];
    await screen.press('Delete permanently');
    await screen.press('Cancel');
    const { held, go } = hold<'lost'>();
    heldReads = [held];
    down = false;
    await screen.press(again);
    expect(screen.button(again).props['aria-disabled']).toBe(true);
    go('lost');
    await screen.settle();
    expect(screen.button(again).props['aria-disabled']).toBe(false);
    await screen.press(again);
    expect(said(screen)).toBe('Deleted Flask 0.');
  });

  it('a late answer about a product deleted meanwhile does not put it back; a new product is added', async () => {
    const screen = open(shelf(2));
    await screen.press(/^Flask 0/);
    const { onSaved, onDelete } = screen.all(ProductSheet)[0]!.props as { onSaved: (p: Product) => void; onDelete: (p: Product) => void };
    onDelete(product(0));
    await screen.settle();
    await screen.press('Delete permanently');
    onSaved({ ...product(0), stock: 1 });
    await screen.settle();
    expect(screen.words().replace('Deleted Flask 0.', '')).not.toContain('Flask 0');
    await screen.press(/^Flask 1/);
    (screen.all(ProductSheet)[0]!.props.onSaved as (p: Product) => void)({ ...product(1), stock: 7 });
    (screen.all(ProductSheet)[0]!.props.onClose as () => void)();
    await screen.settle();
    expect(screen.words()).toContain('7 left');
    // Add is in the header's `actions`, which are not drawn here.
    type El = { props?: { className?: string; onClick?: () => void; children?: unknown } } | null;
    const inside = (el: unknown): El[] => (Array.isArray(el) ? el.flatMap(inside) : el && typeof el === 'object' ? [el as El, ...inside((el as El)?.props?.children)] : []);
    inside(screen.all(PageHeader)[0]!.props.actions).find((el) => el?.props?.className === 'btn')!.props!.onClick!();
    await screen.settle();
    (screen.all(ProductSheet)[0]!.props.onSaved as (p: Product) => void)(product(5));
    await screen.settle();
    expect(screen.words().match(/Flask 5/g)!.length).toBeGreaterThan(1);
  });

  it('a throw-away on the Expired list while a read is owed for a lost delete: "Deleted …" is said; one sent before it does not settle it', async () => {
    for (const midway of [false, true]) {
      shop = { products: shelf(2), categories: [] };
      const props = { branchId: 'b', products: shop.products, categories: [], counted: true, canStockTake: true, heading: 'Stock', initialFilter: 'all', initialDates: 'expired' } as unknown as Parameters<typeof ProductsList>[0];
      const screen = run(ProductsList, props, { inside: [ConfirmDialog] });
      const expired = () => screen.all(ExpiringBatches)[0]!.props as { onOpen: (id: string) => void; onShelfChanged: () => void };
      expired().onOpen('p0');
      (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(product(0));
      await screen.settle();
      [next, down] = [['late'], true];
      await screen.press('Delete permanently');
      await screen.press('Cancel');
      expect(said(screen)).toBe(old + again);
      down = false;
      if (midway) {
        const { held, go } = hold<'ok'>();
        heldReads = [held];
        await screen.press(again);
        shop.products = [{ ...product(1), stock: 1, stockAllSizes: 1 }];
        expired().onShelfChanged();
        go('ok');
      } else expired().onShelfChanged();
      await screen.settle();
      expect(said(screen)).toBe('Deleted Flask 0.');
      if (!midway) continue;
      expired().onOpen('p1');
      expect((screen.all(ProductSheet)[0]!.props.product as Product).stock).toBe(1);
    }
  });
});

/**
 * Black-box QA, 29 Dec 2026 — the server deleted it, the answer was lost, and the open question said "That didn't work. Please try again."
 * for good, also with the connection back. It now says that it may be deleted, reads the list by itself, and closes or asks again.
 */
describe('a delete with no answer, and its question still open', () => {
  const again = t('sizesList.retry');
  type Ask = { opens: (screen: Screen) => Promise<void>; yes: string; gone: string; words: string };
  const asks: Record<string, Ask> = {
    'the product sheet': {
      opens: async (screen) => {
        await screen.press(/^Flask 0/);
        (screen.all(ProductSheet)[0]!.props.onDelete as (p: Product) => void)(shop.products[0]!);
        await screen.settle();
      },
      yes: 'Delete permanently',
      gone: 'Deleted Flask 0.',
      words: t('deleteNoAnswer'),
    },
    'the row trash': {
      opens: async (screen) => {
        await editDelete(screen);
        await screen.press('Delete Flask 0');
      },
      yes: 'Delete permanently',
      gone: 'Deleted Flask 0.',
      words: t('deleteNoAnswer'),
    },
    'a category of the list': { opens: (screen) => askCategory(screen, 3), yes: 'Delete Bottles & 3 items', gone: 'Deleted Bottles and its 3 items.', words: t('deleteNoAnswer') },
    'a category of "Edit / Delete"': {
      opens: async (screen) => {
        await editDelete(screen);
        (screen.all('select')[0]!.props.onChange as (e: object) => void)({ target: { value: 'c1' } });
        await screen.press('Delete Bottles and its 3 items');
      },
      yes: 'Yes, delete 3',
      gone: 'Deleted Bottles and its 3 items.',
      words: t('deleteNoAnswer'),
    },
    'Delete all shown': {
      opens: async (screen) => {
        await editDelete(screen);
        await screen.press('Delete all 3 shown');
      },
      yes: 'Yes, delete 3',
      gone: '3 items deleted.',
      words: t('deleteNoAnswerMany'),
    },
  };
  const isOpen = (screen: Screen) => screen.all(ConfirmDialog).length > 0 || screen.all('div').some((n) => n.props.className === 'bulk-confirm-bar');

  for (const [name, { opens, yes, gone, words }] of Object.entries(asks)) {
    const start = async () => {
      const screen = open(shelf(3, 'c1'), bottles(3));
      await opens(screen);
      return screen;
    };

    it(`${name}: no connection — it may be deleted, and "Try again"; the connection back closes it and says it is`, async () => {
      const screen = await start();
      [next, offline] = [['late'], true];
      await screen.press(yes);
      expect(screen.words()).toContain(words);
      expect(screen.words()).not.toContain("That didn't work.");
      screen.button(again);
      expect(isOpen(screen)).toBe(true);
      await connectionBack(screen);
      expect(isOpen(screen)).toBe(false);
      expect(said(screen)).toBe(gone);
      expect(deletes).toHaveLength(1);
    });

    it(`${name}: the answer alone is lost — read at once`, async () => {
      const screen = await start();
      next = ['late'];
      await screen.press(yes);
      expect(isOpen(screen)).toBe(false);
      expect(said(screen)).toBe(gone);
    });

    it(`${name}: a 502 for all — "Try again" reads; it never arrived and 9 are left now, so it asks again and takes no yes for a second`, async () => {
      const screen = await start();
      [next, down] = [['never'], true];
      await screen.press(yes);
      expect(screen.words()).toContain(words);
      down = false;
      shop.products = shop.products.map((p, i) => (i === 0 ? { ...p, stock: 9, stockAllSizes: 9 } : p));
      await screen.press(again);
      expect(isOpen(screen)).toBe(true);
      expect(screen.words()).toContain("That didn't work. Please try again.");
      expect(screen.words()).not.toContain(words);
      expect(screen.words()).toContain(`${yes === 'Delete permanently' ? 9 : 13} on the shelf`);
      await screen.press(yes);
      expect(deletes).toHaveLength(1);
      await readIt(screen);
      await screen.press(yes);
      expect(said(screen)).toBe(gone);
    });

    it(`${name}: a plain refusal keeps its own words`, async () => {
      const screen = await start();
      next = ['refused'];
      await screen.press(yes);
      expect(screen.words()).toContain('Not allowed here');
      expect(screen.words()).not.toContain(words);
    });
  }

  it('Cancel while that read is on its way: the question stays closed, and the list says what happened', async () => {
    for (const name of ['the product sheet', 'the row trash', 'Delete all shown']) {
      const { opens, yes, gone } = asks[name]!;
      const screen = open(shelf(3, 'c1'), bottles(3));
      await opens(screen);
      const { held, go } = hold<'ok'>();
      [next, offline] = [['late'], true];
      await screen.press(yes);
      [offline, heldReads] = [false, [held]];
      await connectionBack(screen);
      expect(isOpen(screen), name).toBe(true);
      await screen.press('Cancel');
      expect(isOpen(screen), name).toBe(false);
      go('ok');
      await screen.settle();
      expect(isOpen(screen), name).toBe(false);
      expect(said(screen), name).toContain(gone);
    }
  });

  it('250 shown, the first hundred gone, the second lost: 50 are left, and it asks about those', async () => {
    const screen = open(shelf(250));
    await editDelete(screen);
    await screen.press('Delete all 250 shown');
    [next, offline] = [['ok', 'late'], true];
    await screen.press('Yes, delete 250');
    expect(said(screen)).toContain('100 items deleted. We got no answer.');
    await connectionBack(screen);
    expect(said(screen)).toContain("200 items deleted. That didn't work. Please try again.");
    screen.button('Yes, delete 50');
  }, 60_000);
});
