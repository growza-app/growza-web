import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Stock redesign, phone, 2026-11-30 — barcode jobs kept apart from the + (which only adds a product):
 *   - a product's own ⋮ has Generate barcode (only while it or a size lacks one) and Print label (opened on it);
 *   - the shelf's ⋮ / More keeps the bulk Print labels, where any number of products are chosen by count;
 *   - the product sheet's barcode box takes a typed or scanned code, or Generate makes the shop's own.
 */
const list = readFileSync(new URL('./ProductsList.tsx', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');
const labels = readFileSync(new URL('../stock/labels/LabelsClient.tsx', import.meta.url), 'utf8');
const apiSrc = readFileSync(new URL('../lib/api.ts', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));

describe('a product’s own ⋮', () => {
  it('is for whoever may change a shop’s shelf, on an active product only', () => {
    expect(list).toContain('const rowMenuOn = counted && isStock && canStockTake && writable;');
    expect(list).toMatch(/const rowTools = \(p: Product\): KebabItem\[\] =>\s*rowMenuOn && p\.active/);
  });

  it('offers Generate barcode only while something on it has no code, and Print label opened on it at this branch', () => {
    expect(list).toContain("...(hasSizes(p) || !p.barcode ? [{ label: t('rowMenu.generate'), onSelect: () => void generateFor(p) }] : []),");
    expect(list).toContain("go(`/stock/labels?location=${encodeURIComponent(branchId)}&product=${encodeURIComponent(p.id)}`)");
  });

  it('makes that one product’s codes and says how many, or that it already had them', () => {
    expect(list).toContain('const made = await api.makeBarcodes(branchId, p.id);');
    expect(list).toContain("n > 0 ? t('rowMenu.made', { n, name: p.name }) : t('rowMenu.none', { name: p.name })");
    expect(apiSrc).toContain("post<MadeBarcodes>('/api/v1/products/barcodes', { locationId: location, ...(productId ? { productId } : {}), ...(productIds ? { productIds } : {}) })");
  });

  it('sits in the row’s corner, clear of the figures, on the phone and as a column on the laptop', () => {
    expect(list).toContain('{tools.length ? <MenuKebab className="prd-row-kebab" label={t(\'rowMenu.label\', { name: p.name })} items={tools} /> : null}');
    expect(list).toContain("has-menu' : ''}");
    expect(list).toContain('<td className="prd-col-act">');
  });
});

describe('Print labels opened on one product', () => {
  it('uses the branch it came from and sets that product (each of its sizes) to one label, once', () => {
    expect(labels).toContain("const fromStock = params.get('location');");
    // QA 2026-11-30 (F1) — the link's branch becomes the header's choice, then the header leads: picking another branch
    // changes the labels. Until the header has taken it, the link's branch is used.
    expect(labels).toContain('branchContext.setBranch(fromStock);');
    expect(labels).toContain("rest.delete('location');");
    expect(labels).toContain('const branch = adopting ? fromStock : branchContext.multi ? branchContext.choice');
    expect(labels).toContain("const mine = items.filter((i) => i.key === only || i.key.startsWith(`${only}|`));");
    // Owner, 2026-12-01 — a product with no code is printable now (Print makes the code first), so it is set too.
    expect(labels).toContain('setCounts(Object.fromEntries(mine.filter(printableItem).map((i) => [i.key, 1])));');
    expect(labels).toContain('preset_.current = true;');
  });
});

describe('the product sheet’s barcode box', () => {
  it('offers Generate for a saved product with no sizes and no code yet, and fills the box with what was made', () => {
    expect(sheet).toContain("const canGenerate = counted && !!product && product.active && sizeCount === 0 && !product.barcode && barcode.trim() === '';");
    expect(sheet).toContain('const made = await api.makeBarcodes(product.locationId, product.id);');
    expect(sheet).toContain('onSaved({ ...product, barcode: code });');
  });
});

describe('words, in English and Hindi', () => {
  it('has every new word in both', () => {
    for (const m of [en, hi]) {
      for (const k of ['generate', 'print', 'made', 'none', 'label']) expect(m.products.rowMenu[k], k).toBeTruthy();
      for (const k of ['generateBarcode', 'generateBarcodeAria']) expect(m.products.form[k], k).toBeTruthy();
      expect(m.products.form.scanReplaced).toContain('{old}');
      expect(m.products.searchPlaceholder).toMatch(/SKU/);
      expect(m.products.lowStockWord).toBeTruthy();
      expect(m.products.filtersButton).toBeTruthy();
    }
  });
});
