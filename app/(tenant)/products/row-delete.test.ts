import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { formatMoney } from '../lib/format';
import { deleteShelfLine, shelfGoing } from './delete-says-shelf';
import { askedNow, createRowDelete, ROW_DELETE_IDLE, withSaved, type RowDeleteState } from './row-delete';

/**
 * Owner, 2026-12-29 — in "Edit / Delete" the trash on a row deleted the product at one tap: no question, even with 50 on the shelf.
 * The tap now asks, in the bar the modal already uses for "Delete all shown"; only Confirm deletes, and only that product.
 */
type Row = { id: string; name: string; stock: number; stockAllSizes?: number; costMinor?: string | null; variantCount: number };
const soap: Row = { id: 'p-soap', name: 'Lifebuoy soap 125 g', stock: 50, stockAllSizes: 50, costMinor: '4000', variantCount: 0 };
const tea: Row = { id: 'p-tea', name: 'Tata Tea Gold 250 g', stock: 24, stockAllSizes: 24, costMinor: '11000', variantCount: 0 };
const vim: Row = { id: 'p-vim', name: 'Vim bar 200 g', stock: 0, stockAllSizes: 0, costMinor: null, variantCount: 0 };

function shop(remove: (id: string) => Promise<unknown> = () => Promise.resolve(), lookAgain: (p: Row) => Promise<{ product: Row; error: string } | null> = () => Promise.resolve(null)) {
  const calls: string[] = [];
  const deleted: string[] = [];
  const gone: string[] = [];
  let state: RowDeleteState<Row> = ROW_DELETE_IDLE;
  const flow = createRowDelete<Row>({
    remove: (id) => {
      calls.push(id);
      return remove(id);
    },
    onState: (s) => (state = s),
    onDeleted: (p) => deleted.push(p.id),
    isGone: (err) => err instanceof Error && err.message === 'Product not found',
    onGone: (p) => gone.push(p.id),
    isChanged: (err) => err instanceof Error && err.message === 'changed',
    lookAgain,
    errorWords: (err) => (err instanceof Error ? err.message : 'Something went wrong'),
  });
  return { flow, calls, deleted, gone, state: () => state };
}

describe('the row trash asks first', () => {
  it('a tap on the trash alone deletes nothing: it only opens the question, naming the product', () => {
    const s = shop();
    s.flow.ask(soap);
    expect(s.calls).toEqual([]);
    expect(s.deleted).toEqual([]);
    expect(s.state()).toEqual({ asking: soap, busy: false, error: null });
  });

  it('Confirm deletes that one product only', async () => {
    const s = shop();
    s.flow.ask(soap);
    await s.flow.confirm();
    expect(s.calls).toEqual(['p-soap']);
    expect(s.deleted).toEqual(['p-soap']);
    expect(s.state()).toEqual(ROW_DELETE_IDLE);
  });

  it('Cancel (and Escape, which is the same call) deletes nothing', async () => {
    const s = shop();
    s.flow.ask(soap);
    s.flow.cancel();
    expect(s.state()).toEqual(ROW_DELETE_IDLE);
    await s.flow.confirm(); // nothing is being asked any more: a stray Confirm does nothing
    expect(s.calls).toEqual([]);
    expect(s.deleted).toEqual([]);
  });

  it('asking about another row moves the question to it: Confirm then deletes the second, not the first', async () => {
    const s = shop();
    s.flow.ask(soap);
    s.flow.ask(tea);
    await s.flow.confirm();
    expect(s.calls).toEqual(['p-tea']);
  });

  it('a double tap on Confirm sends one request', async () => {
    let done: () => void = () => {};
    const s = shop(() => new Promise<void>((resolve) => (done = resolve)));
    s.flow.ask(soap);
    const first = s.flow.confirm();
    const second = s.flow.confirm();
    expect(s.state().busy).toBe(true);
    // While it is on its way, neither Cancel nor a tap on another row's trash changes what is being deleted.
    s.flow.cancel();
    s.flow.ask(tea);
    expect(s.state()).toEqual({ asking: soap, busy: true, error: null });
    done();
    await Promise.all([first, second]);
    expect(s.calls).toEqual(['p-soap']);
    expect(s.deleted).toEqual(['p-soap']);
  });

  it('the server says no: the question stays open with the reason, nothing is reported deleted, and Confirm can be tried again', async () => {
    const refuse = vi.fn().mockRejectedValueOnce(new Error('It is on an open bill')).mockResolvedValueOnce(undefined);
    const s = shop(refuse);
    s.flow.ask(soap);
    await s.flow.confirm();
    expect(s.state()).toEqual({ asking: soap, busy: false, error: 'It is on an open bill' });
    expect(s.deleted).toEqual([]);
    await s.flow.confirm();
    expect(s.deleted).toEqual(['p-soap']);
    expect(s.state()).toEqual(ROW_DELETE_IDLE);
    expect(s.gone).toEqual([]);
  });

  // QA, 29 Dec 2026 — "Product not found" with the question still open, and the row stayed until a reload.
  it('somebody else already deleted it: the question closes, and it is not reported as deleted here', async () => {
    const s = shop(() => Promise.reject(new Error('Product not found')));
    s.flow.ask(soap);
    await s.flow.confirm();
    expect(s.state()).toEqual(ROW_DELETE_IDLE);
    expect(s.gone).toEqual(['p-soap']);
    expect(s.deleted).toEqual([]);
  });
});

/** QA judge, 29 Dec 2026 — 8 shown, 3 sold meanwhile, and Delete took the other 5 with no second question. */
describe('the count changed since the question was asked', () => {
  const now: Row = { ...soap, stock: 45, stockAllSizes: 45 };

  it('the question stays open on the product as it is now, says so, and only the next Confirm deletes', async () => {
    const refuse = vi.fn().mockRejectedValueOnce(new Error('changed')).mockResolvedValueOnce(undefined);
    const s = shop(refuse, () => Promise.resolve({ product: now, error: 'Look again' }));
    s.flow.ask(soap);
    await s.flow.confirm();
    expect(s.state()).toEqual({ asking: now, busy: false, error: 'Look again' });
    expect([s.deleted, s.gone]).toEqual([[], []]);
    await s.flow.confirm();
    expect(s.deleted).toEqual(['p-soap']);
  });

  it('busy until the list is read again: a second tap in between sends nothing', async () => {
    let read: (v: { product: Row; error: string }) => void = () => {};
    const s = shop(() => Promise.reject(new Error('changed')), () => new Promise((resolve) => (read = resolve)));
    s.flow.ask(soap);
    const first = s.flow.confirm();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.state().busy).toBe(true);
    await s.flow.confirm();
    expect(s.calls).toEqual(['p-soap']);
    read({ product: now, error: 'Look again' });
    await first;
    expect(s.state().busy).toBe(false);
  });

  it('gone when the list is read again: closed, as for a product somebody else deleted', async () => {
    const s = shop(() => Promise.reject(new Error('changed')));
    s.flow.ask(soap);
    await s.flow.confirm();
    expect(s.state()).toEqual(ROW_DELETE_IDLE);
    expect(s.gone).toEqual(['p-soap']);
  });
});

describe('the question says what leaves the shelf', () => {
  const line = (locale: 'en' | 'hi', p: Row) =>
    deleteShelfLine(shelfGoing([p]), createTranslator({ locale, messages: locale === 'en' ? en : hi, namespace: 'products' }), (minor) => formatMoney(minor, 'INR', locale));

  it('50 on the shelf: the line is there, with what they were bought for', () => {
    expect(line('en', soap)).toBe('50 on the shelf will be removed from stock. You bought them for ₹2,000.');
    expect(line('hi', soap)).toContain('50');
  });

  it('a role that is not sent the cost: the count alone', () => {
    const { costMinor: _hidden, ...noCost } = soap;
    expect(line('en', noCost)).toBe('50 on the shelf will be removed from stock.');
  });

  it('0 on the shelf: no line', () => {
    expect(line('en', vim)).toBeUndefined();
  });
});

/**
 * Re-review, 29 Dec 2026 (2) — the row question and "Save changes" could run over each other: the question stayed usable during a
 * save, and the save then wrote back its OLD copy of the list, so a product deleted meanwhile came back on the screen. The
 * question also kept a copy of the product, so a cost saved since was not in its shelf line.
 */
describe('the row question and "Save changes" do not run over each other', () => {
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');

  it('a save puts its answers into the rows as they are NOW: a product deleted meanwhile does not come back', () => {
    const latest = [tea, vim]; // the soap was deleted while the save was on its way
    const saved = new Map<string, Row>([
      [tea.id, { ...tea, name: 'Tata Tea Gold 500 g' }],
      [soap.id, { ...soap, name: 'Lifebuoy soap (renamed)' }],
    ]);
    expect(withSaved(latest, saved).map((p) => p.name)).toEqual(['Tata Tea Gold 500 g', 'Vim bar 200 g']);
  });

  it('the question reads its product from the list as it is now: a cost saved since is in the shelf line', () => {
    const costed = { ...soap, costMinor: '4500' };
    expect(askedNow(soap, [tea, costed])).toBe(costed);
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'products' });
    expect(deleteShelfLine(shelfGoing([askedNow(soap, [costed])!]), t, (minor) => formatMoney(minor, 'INR', 'en'))).toBe(
      '50 on the shelf will be removed from stock. You bought them for ₹2,250.',
    );
  });

  it('no question open: none; the product no longer in the list: the copy it was asked with', () => {
    expect(askedNow(null, [soap])).toBeNull();
    expect(askedNow(soap, [tea])).toBe(soap);
  });

  it('a save closes an open question, does not start while a row delete is on its way, and writes into the latest rows', () => {
    expect(bulk).toMatch(/const handleSaveChanges = async \(\) => \{\s*(\/\/[^\n]*\n\s*)*if \(dirtyProducts\.length === 0 \|\| rowDelete\.busy\) return;/);
    expect(bulk).toMatch(/rowFlow\.cancel\(\);\s*setBusy\(true\);\s*setError\(null\);\s*setSavedBanner\(false\);\s*setDeletedNote\(null\);\s*const updatedById/);
    expect(bulk).toContain('latest.current.onProductsChange(withSaved(latest.current.products, updatedById));');
    // A category's new name is written into the latest list too.
    expect(bulk).toContain('latest.current.products.map((p) => (p.categoryId === updated.id');
    expect(bulk).not.toMatch(/[^.]products\.map\(\(p\) => \(p\.categoryId === updated\.id/);
    expect(bulk).toContain('const asking = askedNow(rowDelete.asking, products);');
  });

  it('while a save is on its way the question cannot be answered: Confirm waits for it', () => {
    expect(bulk).toContain('onClick={() => (busy || readFirst.held ? undefined : void rowFlow.confirm())}');
  });
});

describe('the modal is wired to it', () => {
  const bulk = readFileSync(new URL('./BulkEditProductsModal.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8');

  it('the trash opens the question; the only call to delete one product is the flow’s own', () => {
    expect(bulk).toContain('onClick={() => askRow(p)}');
    expect(bulk).not.toContain('handleDeleteOne');
    expect(bulk.match(/api\.deleteProduct\(/g)).toHaveLength(1);
    expect(bulk).toContain('await api.deleteProduct(id, latest.current.asked);');
    expect(bulk).toContain('latest.current.asked = counted && asking ? productShown(asking, askingSizes) : undefined;');
    expect(bulk).toContain('isChanged: productChanged');
    expect(bulk).toContain('isGone: productGone');
  });

  it('the question names the product, in the words its own delete confirm uses, with the same shelf line', () => {
    expect(bulk).toContain("t('deleteAsk', { name: asking.name })");
    expect(bulk).toContain('deleteProductLine(asking, askingSizes, t, formatMoney)');
    expect(bulk).toContain("t('deletePermanently', { action: t('delete') })");
    expect(en.products.deleteAsk).toBe('Delete {name}? Bills that sold it keep their own copy.');
    expect(hi.products.deleteAsk).toContain('{name}');
  });

  it('Cancel and Escape put focus back on that row’s trash; Escape closes the question, not the whole screen', () => {
    expect(bulk).toContain('data-row-del={p.id}');
    expect(bulk).toContain('[data-row-del="${asked.id}"]');
    expect(bulk).toMatch(/onClose: \(\) => \{\s*if \(rowDelete\.asking\) \{\s*cancelRow\(\);\s*return;\s*\}/);
  });

  it('the trash and the two answers are 44px targets', () => {
    expect(css).toMatch(/\.bulk-row-del \{[^}]*min-width: 2\.75rem;[^}]*min-height: 2\.75rem;/);
    expect(css).toMatch(/\.bulk-confirm-btns \.btn \{[^}]*min-height: 2\.75rem;/);
  });
});
