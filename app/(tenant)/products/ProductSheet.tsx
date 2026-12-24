'use client';

import AppLink from '../../shared/AppLink';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { addTyped, addTypedSizes, enterAction, has, MANY_SIZES, newSizeGrid, NEW_SIZE_CHOICES, toggleSize, toggleValue } from './new-sizes';
import { COLOUR_PRESETS } from './[id]/sizes/grid-model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { ScanBarcodeButton } from '../components/ScanBarcode';
import type { Product, ProductCategory } from '../lib/api-types';
import { useDialog } from '../../shared/a11y/useDialog';
import { autoFocusField } from '../../shared/a11y/soft-keyboard';
import { IconCheck, IconChevronRight, IconTrash } from '../components/icons';
import { useAddonsOn, useAreas, useMayOpen, useRecipesOn, useSizesOn } from '../components/SessionProvider';
import { UsualSupplierField, type UsualSupplier } from './UsualSupplierField';
import { CostFromDeliveries } from './CostFromDeliveries';
import { GstInPrice, TaxFields } from '../components/TaxFields';
import { ProductPhoto } from '../components/ProductPhoto';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { formatMoney } from '../lib/format';
import { belowCost } from './below-cost';
import { codeHolder } from '../lib/product-match';
import { useNouns } from '../lib/use-nouns';
import { MoveSizesEntry } from './MoveSizesEntry';
import { StockPanel } from './StockPanel';
import { ExpiryPanel } from './ExpiryPanel';
import { SalesPanel } from './SalesPanel';
import { RecipePanel } from './RecipePanel';
import { stockTone } from './ProductsList';
import { ShareOnWhatsAppButton } from '../components/ShareOnWhatsApp';
import { productShareItem } from '../lib/share-on-whatsapp';

/**
 * Owner, 2026-10-14 — one product, in the sheet the service form uses, in two parts:
 *
 * - **Details** — photo, name, price, cost price (so the margin is on the screen), the low-stock line, and for a
 *   new product its opening count. Retire / put back and Delete at the foot, as on the service sheet.
 * - **Stock** (an existing product only) — the count, five reasons it changes, and the ledger (0116). Typing
 *   over the count is deliberately NOT offered here: every change says why.
 */
type Part = 'details' | 'stock' | 'recipe' | 'sales';


/** The highest margin the box takes: on the sell price, 100% would be a free cost price. */
const MAX_MARGIN = 95;

export function ProductSheet({
  product,
  branchId,
  categories,
  onSaved,
  onDelete,
  onClose,
  inline = false,
  initialSaved = false,
  seesCost = true,
  initialPart,
}: {
  product: Product | null;
  branchId: string;
  /** 0117 — the branch's own categories, for the Details part's picker. */
  categories: readonly ProductCategory[];
  /** `next`: Save & add next — the list keeps the sheet on a new product rather than turning it into this one. */
  onSaved: (p: Product, opts?: { next?: boolean }) => void;
  onDelete: (p: Product) => void;
  onClose: () => void;
  /** The wide desk draws the sheet in its right panel: no backdrop, no dialog, and a save keeps it open. */
  inline?: boolean;
  /** True when a newly created product on the wide desk mounts in place right after Save. */
  initialSaved?: boolean;
  /** QA 2026-11-14 — false for a viewer the API sends no cost to (`shelfSeesCost`): no cost field, and none is sent. */
  seesCost?: boolean;
  /** Owner, 2026-11-20 — the Menu's Recipe button opens the dish straight on its recipe. Ignored where there is no Recipe tab. */
  initialPart?: 'recipe';
}) {
  const t = useTranslations('products.form');
  const tp = useTranslations('products');
  // Develop QA 2026-11-21, finding 6 — a kitchen's dish is "Taken off" / "Put back on the menu" here as on the Menu; a shop keeps "Retired".
  const tm = useTranslations('products.menu');
  const tc = useTranslations('common');
  const locale = useLocale();
  const ts = useTranslations('products.sizes');
  const nouns = useNouns();
  const router = useRouter();
  /** Jira GRW-598 — sizes are a switch, off for every business until it is turned on; nothing below is drawn while it is off. */
  const sizesOn = useSizesOn();
  /** Retail QA, 25 Dec 2026 — sizes and colours picked on the add form itself, sent as one grid right after the product is made. */
  const [newSizes, setNewSizes] = useState<string[]>([]);
  const [newColours, setNewColours] = useState<string[]>([]);
  const [sizeTyped, setSizeTyped] = useState('');
  const [colourTyped, setColourTyped] = useState('');
  // Jira GRW-712 — an item's add-on groups (Extras, Spice), on their own page like its sizes.
  const addonsOn = useAddonsOn();
  const recipesAllowed = useRecipesOn();
  // A kitchen (`catalog.stock_counted` off) has no count behind a dish: no Stock tab, no opening count, no low line.
  const counted = useAreas().stock;
  // Jira GRW-737 — a kitchen's dish has a Recipe tab: what it takes out of the kitchen's stock, size by size.
  const recipesOn = recipesAllowed && !counted;
  /**
   * Jira GRW-775 FR-03 — "Usually from": where the person may open the supplier list it picks from (a shop's Stock › Suppliers) and
   * is sent what things cost (the API leaves a product's supplier out for anyone it sends no cost to). Nothing changes elsewhere (NFR-05).
   */
  const mayOpen = useMayOpen();
  const suppliersOn = mayOpen('/stock/suppliers') && counted && seesCost;
  /**
   * Jira GRW-777 — the cost line under the cost box ("Cost ₹430 — average of what you paid", the last three deliveries): where the
   * person may open Stock › Deliveries and is sent what things cost. Elsewhere the sheet is as it was (NFR-05).
   */
  const costLineOn = mayOpen('/stock/deliveries') && counted && seesCost;
  /** The cost last saved, so the cost line reads again after the box above changes it. */
  const [savedCost, setSavedCost] = useState(String(product?.costMinor ?? ''));
  // Review 2026-11-13 — the WhatsApp share (Jira GRW-671) lives on the sheet's head, bound once; null when retired or none left.
  const shareItem = product && counted ? productShareItem(product, { counted }) : null;
  const sizeCount = product?.variantCount ?? 0;
  /**
   * QA 2026-11-30 (L4) — how many of this product's sizes keep a cost of their own (0222). Those do not follow a new
   * cost typed here, so the sheet says so beside the box rather than letting their margins go stale without a word.
   */
  const [ownCostSizes, setOwnCostSizes] = useState(0);
  const productId = product?.id ?? null;
  useEffect(() => {
    if (!productId || !sizesOn || !seesCost || !counted || sizeCount === 0) return;
    let live = true;
    api
      .productSizes(productId)
      .then((s) => {
        if (live) setOwnCostSizes(s.variants.filter((v) => v.active && v.costMinor != null).length);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [productId, sizesOn, seesCost, counted, sizeCount]);
  const sheetRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const [part, setPart] = useState<Part>(initialPart === 'recipe' && recipesOn && product ? 'recipe' : 'details');
  const [name, setName] = useState(product?.name ?? '');
  const [price, setPrice] = useState(product ? String(Number(product.priceMinor) / 100) : '');
  const [cost, setCost] = useState(product?.costMinor != null ? String(Number(product.costMinor) / 100) : '');
  // Owner, 2026-11-29 — "add the margin": typing a margin sets the price from the cost. Null: show the margin the price gives.
  const [marginText, setMarginText] = useState<string | null>(null);
  /** Blind QA, 25 Dec 2026 — 100% or more on the sell price is no price at all; it was taken without a word, the price left stale. */
  const marginBad = marginText !== null && marginText.trim() !== '' && !(Number(marginText) >= 0 && Number(marginText) <= MAX_MARGIN);
  const [lowAt, setLowAt] = useState(product && product.lowStockAt > 0 ? String(product.lowStockAt) : '');
  const [categoryId, setCategoryId] = useState<string>(product?.categoryId ?? '');
  /** Jira GRW-574 (0119) — the business's own code, and what a scanner reads off the pack. */
  const [sku, setSku] = useState(product?.sku ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? '');
  /** Jira GRW-574 (0120) — optional GST rate (basis points; 0 is 0%, '' is not set) and HSN code, open by default so tax fields are never hidden. */
  const [gstRateBp, setGstRateBp] = useState<string>(product?.gstRateBp != null ? String(product.gstRateBp) : '');
  const [hsn, setHsn] = useState(product?.hsn ?? '');
  // Jira GRW-770 — who makes it, kept apart from the name so the shelf can be filtered and found by it.
  const [brand, setBrand] = useState(product?.brand ?? '');
  const [usual, setUsual] = useState<UsualSupplier | null>(product?.usualSupplier ?? null);
  const [taxOpen, setTaxOpen] = useState(true);
  /**
   * A kitchen's GST comes from Settings › GST once it has a rate for every order type: the dish's own rate is never read
   * then (migration 0203), so the sheet says where the rate lives instead of offering a box that does nothing. Read for
   * this dish's branch; until it answers — or if it cannot (a role without Settings) — the GST rate box is shown, as before.
   */
  const [gst, setGst] = useState<{ rates: Array<{ key: 'dine_in' | 'takeaway' | 'delivery'; bp: number }> | null; pricesIncludeTax: boolean } | null>(null);
  useEffect(() => {
    if (counted) return;
    let live = true;
    api
      .settings(product?.locationId ?? branchId)
      .then((s) => {
        if (!live) return;
        const r = s.gst.orderTypeRates;
        const all = r && r.dine_in !== null && r.takeaway !== null && r.delivery !== null;
        setGst({
          rates: all ? (['dine_in', 'takeaway', 'delivery'] as const).map((key) => ({ key, bp: r[key]! })) : null,
          pricesIncludeTax: s.gst.pricesIncludeTax !== false,
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [counted, product?.locationId, branchId]);
  // UX review, 25 Dec 2026 — empty, with 0 as its placeholder: a "0" to delete first read as "012" when typed after.
  const [stock, setStock] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(product?.imageUrl ?? null);
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(initialSaved);
  const [error, setError] = useState<string | null>(null);
  // Retail QA, 25 Dec 2026 — the below-cost question, open with the Save the owner pressed (true: Save & add sizes).
  const [lossAsk, setLossAsk] = useState<{ sizes: boolean; next?: boolean } | null>(null);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  /** What Save & add next keeps for the next product: not "typed" on it, so a Cancel there does not ask (code review). */
  const keptForNext = useRef({ lowAt: '', brand: '', hsn: '' });
  useEffect(() => {
    if (name.trim() !== '') setAddedNote(null);
  }, [name]);
  /**
   * Review, 2026-10-15 — a save that made the product but could not upload its photo. The product now exists, so a
   * second Save updates it (never a second create, which would meet the duplicate-name 409), and closing the sheet
   * tells the list about it.
   */
  const [pending, setPending] = useState<Product | null>(null);
  const target = pending ?? product;
  const leave = () => {
    if (pending) onSaved(pending);
    onClose();
  };
  /** UX review, 25 Dec 2026 — Esc, a tap beside the sheet or Cancel threw away a typed product without a word. */
  const [discardAsk, setDiscardAsk] = useState(false);
  const close = () => {
    if (typedSomething()) setDiscardAsk(true);
    else leave();
  };
  useDialog(sheetRef, { onClose: busy || inline ? undefined : close, active: !inline });

  // One object URL per picked file, released when the file changes or the sheet closes (not one per render).
  const photoPreview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(
    () => () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    },
    [photoPreview],
  );

  const rupees = Number(price);
  const costRupees = cost.trim() === '' ? null : Number(cost);
  /** The API's own rule (printable characters, no spaces), said here so the owner is told before Save, in their language. */
  // Only where the field is drawn: a kitchen never sees the barcode box, so a stored code can never block its Save unseen.
  const barcodeBad = counted && barcode.trim() !== '' && !/^[!-~]+$/.test(barcode.trim());
  const [generating, setGenerating] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const canGenerate = counted && !!product && product.active && sizeCount === 0 && !product.barcode && barcode.trim() === '';
  const generateCode = async () => {
    if (!product || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const made = await api.makeBarcodes(product.locationId, product.id);
      const code = made.codes.find((c) => c.productId === product.id && !c.variantId)?.barcode;
      if (code) {
        setBarcode(code);
        // Already stored by the server: the list learns it now, so the sheet is not left "unsaved".
        onSaved({ ...product, barcode: code });
      }
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
    } finally {
      setGenerating(false);
    }
  };
  // QA 2026-10-23 — a minus sign greyed Save out and said nothing; the sheet says why, where it is.
  const belowZero = [price, cost, product ? '' : stock].some((v) => v.trim() !== '' && Number(v) < 0);
  const valid =
    name.trim().length > 0 && price.trim() !== '' && Number.isFinite(rupees) && rupees >= 0 && (costRupees === null || (Number.isFinite(costRupees) && costRupees >= 0)) && (!product ? stock.trim() === '' || (Number.isFinite(Number(stock)) && Number(stock) >= 0) : true) && !barcodeBad;
  const dirty = target
    ? name.trim() !== target.name ||
      Math.round(rupees * 100) !== Number(target.priceMinor) ||
      (costRupees === null ? null : Math.round(costRupees * 100)) !== (target.costMinor == null ? null : Number(target.costMinor)) ||
      (lowAt.trim() === '' ? 0 : Math.max(0, Math.trunc(Number(lowAt)) || 0)) !== target.lowStockAt ||
      (categoryId || null) !== target.categoryId ||
      (sku.trim() || null) !== (target.sku ?? null) ||
      (barcode.trim() || null) !== (target.barcode ?? null) ||
      (gstRateBp === '' ? null : Number(gstRateBp)) !== (target.gstRateBp ?? null) ||
      (hsn.trim() || null) !== (target.hsn ?? null) ||
      (brand.trim() || null) !== (target.brand ?? null) ||
      (suppliersOn && (usual?.id ?? null) !== (target.usualSupplier?.id ?? null)) ||
      photo !== null
    : true;
  const canSave = valid && dirty && !marginBad;
  function typedSomething(): boolean {
    if (busy) return false;
    if (target && !(product === null && pending)) return dirty;
    const k = keptForNext.current;
    return (
      [name, price, cost, stock, sku, barcode, sizeTyped, colourTyped].some((v) => v.trim() !== '') ||
      lowAt.trim() !== k.lowAt ||
      brand.trim() !== k.brand ||
      hsn.trim() !== k.hsn ||
      newSizes.length + newColours.length > 0 ||
      photo !== null
    );
  }
  // Retail QA, 25 Dec 2026 — Save was grey with no word of why. The two boxes it needs say so beside it.
  // UX review, 25 Dec 2026 — and every other thing that keeps Save grey, not only the two empty boxes.
  const whyNot =
    busy || (valid && !marginBad)
      ? null
      : name.trim() === ''
        ? t('needName')
        : price.trim() === ''
          ? t('needPrice')
          : belowZero
            ? t('belowZero')
            : barcodeBad
              ? t('barcodeSpaces')
              : marginBad
                ? t('marginTooHigh', { max: MAX_MARGIN })
                : !product && stock.trim() !== '' && !Number.isFinite(Number(stock))
                  ? t('needWholeCount')
                  : null;
  useEffect(() => {
    if (dirty && justSaved) setJustSaved(false);
  }, [dirty, justSaved]);
  const showSaved = justSaved && !dirty && !busy;
  const marginPct = costRupees !== null && rupees > 0 && Number.isFinite(costRupees) ? Math.round(((rupees - costRupees) / rupees) * 100) : null;

  const fail = (err: unknown) => {
    const holder = codeHolder(err);
    if (holder) setError(t(holder.field === 'sku' ? 'skuTaken' : 'barcodeTaken', { name: holder.name }));
    else setError(err instanceof ApiError && err.status < 500 ? err.message : tc('actionFailed'));
  };

  const submit = async (openSizesAfter = false, addNext = false) => {
    if (!canSave || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: name.trim(),
        priceMinor: Math.round(rupees * 100),
        ...(seesCost ? { costMinor: costRupees === null ? null : Math.round(costRupees * 100) } : {}),
        lowStockAt: lowAt.trim() === '' ? 0 : Math.max(0, Math.trunc(Number(lowAt)) || 0),
        categoryId: categoryId || null,
        sku: sku.trim() || null,
        barcode: barcode.trim() || null,
        gstRateBp: gstRateBp === '' ? null : Number(gstRateBp),
        hsn: hsn.trim() || null,
        ...(counted ? { brand: brand.trim() || null } : {}),
        ...(suppliersOn ? { usualSupplierId: usual?.id ?? null } : {}),
      };
      // A size typed in "Other size" without its Add still counts (UX review: it was dropped and saved with no sizes).
      const grid = !target ? newSizeGrid(addTypedSizes(newSizes, sizeTyped), addTyped(newColours, colourTyped)) : null;
      let saved = target
        ? await api.updateProduct(target.id, body)
        : await api.createProduct(branchId, {
            ...body,
            stock: grid ? 0 : Math.max(0, Math.trunc(Number(stock)) || 0),
          });
      if (grid) {
        // The sizes screen opens next either way: with its sizes in place, or empty to add them there if this failed.
        openSizesAfter = true;
        try {
          await api.saveSizeGrid(saved.id, grid);
        } catch {
          /* the product is made; its sizes are added on the screen that opens */
        }
      }
      if (photo) {
        try {
          saved = await api.uploadProductPhoto(saved.id, photo);
          setPhoto(null);
          setImageUrl(saved.imageUrl);
          if (photoRef.current) photoRef.current.value = '';
        } catch (err) {
          setPending(saved);
          setError(err instanceof ApiError && err.status < 500 ? err.message : t('photoFailed'));
          return;
        }
      }
      setName(saved.name);
      setPrice(String(Number(saved.priceMinor) / 100));
      setCost(saved.costMinor != null ? String(Number(saved.costMinor) / 100) : '');
      setSavedCost(String(saved.costMinor ?? ''));
      setLowAt(saved.lowStockAt > 0 ? String(saved.lowStockAt) : '');
      setCategoryId(saved.categoryId ?? '');
      setSku(saved.sku ?? '');
      setBarcode(saved.barcode ?? '');
      setGstRateBp(saved.gstRateBp != null ? String(saved.gstRateBp) : '');
      setHsn(saved.hsn ?? '');
      setBrand(saved.brand ?? '');
      setUsual(saved.usualSupplier ?? null);
      setPending(null);
      setJustSaved(true);
      onSaved(saved, { next: addNext && !product && !openSizesAfter });
      if (openSizesAfter) {
        router.push(`/products/${saved.id}/sizes`);
        return;
      }
      if (addNext && !product) {
        // UX review, 25 Dec 2026 — twenty products in a row: what one shares with the next (category, brand, supplier,
        // tax, the warn line) stays; what is its own is cleared, and the cursor is back in Name.
        setName('');
        setPrice('');
        setCost('');
        setSavedCost('');
        setStock('');
        setSku('');
        setBarcode('');
        setNewSizes([]);
        setNewColours([]);
        setSizeTyped('');
        setColourTyped('');
        setMarginText(null);
        setImageUrl(null);
        setJustSaved(false);
        setAddedNote(t('addedNext', { name: saved.name }));
        keptForNext.current = { lowAt: lowAt.trim(), brand: brand.trim(), hsn: hsn.trim() };
        window.setTimeout(() => document.getElementById('prd-name')?.focus(), 0);
        return;
      }
      if (!inline) onClose();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };
  const priceMinorNow = Math.round(rupees * 100);
  const costMinorNow = seesCost && costRupees !== null && Number.isFinite(costRupees) ? Math.round(costRupees * 100) : null;
  const loss = seesCost
    ? belowCost({
        priceMinor: priceMinorNow,
        costMinor: costMinorNow,
        saved: target ? { priceMinor: Number(target.priceMinor), costMinor: target.costMinor != null ? Number(target.costMinor) : null } : null,
      })
    : null;
  const trySubmit = (openSizesAfter = false, addNext = false) => {
    if (!canSave || busy) return;
    if (loss) {
      setLossAsk({ sizes: openSizesAfter, next: addNext });
      return;
    }
    void submit(openSizesAfter, addNext);
  };
  const toggleActive = async () => {
    if (!product || busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.updateProduct(product.id, { active: !product.active }));
      if (!inline) onClose();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const title = product ? t('titleEdit', { product: nouns.product }) : t('titleAdd', { product: nouns.product });
  /** The opening count and the low-stock line: first in the section for a new product, after the prices when editing. */
  const picked = !product && (newSizes.length + newColours.length > 0 || sizeTyped.trim() !== '' || colourTyped.trim() !== '');
  /** UX review, 25 Dec 2026 — what it comes in is asked before how many: picking sizes after typing a count threw the count away. */
  const sizePicker =
    !product && sizesOn && counted ? (
      <div className="prd-size-pick" role="group" aria-labelledby="prd-size-pick-title">
        <div className="prd-sizes-new-copy">
          <strong id="prd-size-pick-title">{t('sizePickTitle')}</strong>
          <span>{t('sizePickHint')}</span>
        </div>
        <div className="szg-presets">
          <span className="szg-presets-label">{t('sizeLabel')}</span>
          <div className="szg-presets-row">
            {[...NEW_SIZE_CHOICES, ...newSizes.filter((v) => !has(NEW_SIZE_CHOICES, v))].map((v) => (
              <button key={v} type="button" className="szg-preset-chip" aria-pressed={has(newSizes, v)} disabled={busy} onClick={() => setNewSizes((l) => toggleSize(l, v))}>
                {v}
              </button>
            ))}
          </div>
          <div className="prd-size-own">
            <input
              className="prd-input"
              type="text"
              value={sizeTyped}
              placeholder={t('ownSizePlaceholder')}
              aria-label={t('ownSizePlaceholder')}
              maxLength={60}
              onChange={(e) => setSizeTyped(e.target.value)}
              onBlur={() => {
                if (sizeTyped.trim() === '') return;
                setNewSizes((l) => addTypedSizes(l, sizeTyped));
                setSizeTyped('');
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                setNewSizes((l) => addTypedSizes(l, sizeTyped));
                setSizeTyped('');
              }}
            />
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || sizeTyped.trim() === ''}
              onClick={() => {
                setNewSizes((l) => addTypedSizes(l, sizeTyped));
                setSizeTyped('');
              }}
            >
              {t('addOwn')}
            </button>
          </div>
        </div>
        <div className="szg-presets">
          <span className="szg-presets-label">{t('colourLabel')}</span>
          <div className="szg-presets-row">
            {[...COLOUR_PRESETS, ...newColours.filter((v) => !has(COLOUR_PRESETS, v))].map((c) => (
              <button key={c} type="button" className="szg-preset-chip" aria-pressed={has(newColours, c)} disabled={busy} onClick={() => setNewColours((l) => toggleValue(l, c))}>
                {has(COLOUR_PRESETS, c) ? <span className="szg-swatch" data-colour={c.toLowerCase()} aria-hidden="true" /> : null}
                <span>{c}</span>
              </button>
            ))}
          </div>
          <div className="prd-size-own">
            <input
              className="prd-input"
              type="text"
              value={colourTyped}
              placeholder={t('ownColourPlaceholder')}
              aria-label={t('ownColourPlaceholder')}
              maxLength={60}
              onChange={(e) => setColourTyped(e.target.value)}
              onBlur={() => {
                if (colourTyped.trim() === '') return;
                setNewColours((l) => addTyped(l, colourTyped));
                setColourTyped('');
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                setNewColours((l) => addTyped(l, colourTyped));
                setColourTyped('');
              }}
            />
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || colourTyped.trim() === ''}
              onClick={() => {
                setNewColours((l) => addTyped(l, colourTyped));
                setColourTyped('');
              }}
            >
              {t('addOwn')}
            </button>
          </div>
        </div>
        {picked ? (
          <div className="prd-size-count">
            <p className="field-hint" role="status">
              {t('sizePickCount', { count: Math.max(newSizes.length, 1) * Math.max(newColours.length, 1) })}
              {Math.max(newSizes.length, 1) * Math.max(newColours.length, 1) > MANY_SIZES ? ` ${t('sizePickMany')}` : ''}
            </p>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => {
                setNewSizes([]);
                setNewColours([]);
                setSizeTyped('');
                setColourTyped('');
              }}
            >
              {t('sizePickClear')}
            </button>
          </div>
        ) : null}
      </div>
    ) : null;
  const stockBlock = counted ? (
    <div className={!product ? 'prd-field-grid-2' : 'prd-field-stack'}>
      {picked ? (
        <div className="prd-field">
          <span className="prd-field-label">{t('stock')}</span>
          {/* A product with sizes is counted size by size, on the screen Save opens. */}
          <span className="field-hint prd-count-on-next">{t('countOnNext')}</span>
        </div>
      ) : !product ? (
        <div className="prd-field">
          <label className="prd-field-label" htmlFor="prd-stock">
            {t('stock')}
          </label>
          <input id="prd-stock" className="prd-input" type="number" inputMode="numeric" min={0} step={1} value={stock} aria-describedby="prd-stock-hint" onChange={(e) => setStock(e.target.value)} />
          {/* Retail QA, 25 Dec 2026 — each hint under its own box: this one sat under "Warn me at". */}
          <span id="prd-stock-hint" className="field-hint">
            {t('stockHint')}
          </span>
        </div>
      ) : null}
      <div className="prd-field">
        <label className="prd-field-label" htmlFor="prd-low">
          {t('lowAt')}
        </label>
        <input
          id="prd-low"
          className="prd-input"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={lowAt}
          placeholder={t('lowAtOff')}
          aria-describedby="prd-low-hint"
          onChange={(e) => setLowAt(e.target.value)}
        />
        <span id="prd-low-hint" className="field-hint">
          {t('lowAtHint')}
        </span>
      </div>
    </div>
  ) : null;
  const sheet = (
    <div
      className={inline ? 'sheet sheet-inline prd-sheet' : 'modal sheet prd-sheet'}
      role={inline ? undefined : 'dialog'}
      aria-modal={inline ? undefined : 'true'}
      aria-label={title}
      ref={sheetRef}
      onClick={inline ? undefined : (e) => e.stopPropagation()}
      // UX review, 25 Dec 2026 — in the desk's side panel Esc did nothing: it is Cancel there too (asking first, as Cancel does).
      onKeyDown={
        inline
          ? (e) => {
              // Not an Esc that a dialog opened from the sheet (scan, throw away) is handling: those bubble here too.
              const host = (e.target as HTMLElement).closest('[role="dialog"], [role="alertdialog"]');
              if (e.key === 'Escape' && !e.defaultPrevented && (host === null || host === sheetRef.current) && !busy && !lossAsk && !discardAsk) {
                e.preventDefault();
                close();
              }
            }
          : undefined
      }
    >
      <div className="sheet-head">
        <button type="button" className="sheet-head-cancel" disabled={busy} onClick={close}>
          {part !== 'details' ? t('done') : t('cancel')}
        </button>
        <span className="sheet-head-title">{title}</span>
        <span className="prd-head-spacer" aria-hidden="true" />
      </div>

      {product ? (
        <div className="prd-sheet-id">
          <button
            type="button"
            className="prd-sheet-photo-btn"
            onClick={() => photoRef.current?.click()}
            title={photo || imageUrl ? t('changePhoto') : t('addPhoto')}
          >
            <ProductPhoto className="prd-sheet-photo" product={{ ...product, imageUrl: photoPreview ?? imageUrl }} eager />
          </button>
          <span className="prd-sheet-id-text">
            <span className="prd-sheet-name">{product.name}</span>
            <span className="prd-sheet-tags">
              {!counted ? (
                <span className={`prd-pill prd-pill-${product.active ? 'ok' : 'off'}`}>{product.active ? tp('strip.onMenu') : tp('strip.offMenu')}</span>
              ) : product.active ? (
                <span className={`prd-pill prd-pill-${stockTone(product)}`}>
                  {stockTone(product) === 'out' ? tp('outOfStock') : stockTone(product) === 'low' ? tp('lowStock', { n: product.stock }) : tp('inStock')}
                </span>
              ) : (
                <span className="prd-pill prd-pill-off">{tp('retired')}</span>
              )}
              {product.categoryName ? <span className="prd-pill prd-pill-cat">{product.categoryName}</span> : null}
              {/* Owner's review 2026-11-13 — the WhatsApp share (Jira GRW-671) lives here, not on every shelf row. */}
              {shareItem ? <ShareOnWhatsAppButton item={shareItem} branchId={product.locationId} bookable={false} photoUrl={imageUrl ?? undefined} className="prd-sheet-share" /> : null}
              <button type="button" className="prd-id-photo-link" onClick={() => photoRef.current?.click()}>
                {photo || imageUrl ? t('changePhoto') : t('addPhoto')}
              </button>
              {photo || imageUrl ? (
                <button
                  type="button"
                  className="prd-id-photo-link is-danger"
                  onClick={async () => {
                    setPhoto(null);
                    if (photoRef.current) photoRef.current.value = '';
                    if (target && imageUrl) {
                      try {
                        const updated = await api.removeProductPhoto(target.id);
                        setImageUrl(null);
                        onSaved(updated);
                      } catch (err) {
                        fail(err);
                      }
                    }
                  }}
                >
                  {t('remove')}
                </button>
              ) : null}
            </span>
          </span>
        </div>
      ) : null}
      {product ? (
        // Two tabs where there is no count: what the dish IS, and what it has sold.
        <div className={`prd-seg prd-seg-${counted || recipesOn ? 3 : 2}`} role="tablist" aria-label={title}>
          {(counted ? (['details', 'stock', 'sales'] as const) : recipesOn ? (['details', 'recipe', 'sales'] as const) : (['details', 'sales'] as const)).map((p) => (
            <button key={p} type="button" role="tab" aria-selected={part === p} className={part === p ? 'is-on' : ''} onClick={() => setPart(p)}>
              {t(`part.${p}`)}
            </button>
          ))}
        </div>
      ) : null}

      {counted && part === 'stock' && product && sizeCount > 0 ? (
        // The count of a product with sizes lives on each size; the style has no count of its own to move.
        <div className="sheet-body">
          <p className="sheet-foot prd-sizes-note">{ts('stockOnSizes')}</p>
          {sizesOn ? (
            <AppLink className="btn prd-sizes-open" href={`/products/${product.id}/sizes`}>
              {ts('stockOnSizesOpen')}
            </AppLink>
          ) : null}
          <MoveSizesEntry product={product} onChanged={onSaved} />
          <ExpiryPanel product={product} onChanged={onSaved} />
        </div>
      ) : counted && part === 'stock' && product ? (
        <StockPanel product={product} onChanged={onSaved}>
          {/* Jira GRW-782 — "Has an expiry date", under the count it splits. */}
          <ExpiryPanel product={product} onChanged={onSaved} />
        </StockPanel>
      ) : part === 'recipe' && product ? (
        <RecipePanel product={product} />
      ) : part === 'sales' && product ? (
        <SalesPanel product={product} />
      ) : (
        <>
          <div
            className="sheet-body prd-form-body"
            onKeyDown={(e) => {
              // UX review, 25 Dec 2026 — Enter did nothing. It moves to the next box, and saves from the last one.
              const el = e.target as HTMLElement;
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || el.tagName !== 'INPUT' || el.closest('.prd-size-own')) return;
              const kind = (el as HTMLInputElement).type;
              // A search box (Usually from) has its own Enter; ticks, files and buttons are not boxes.
              if (kind === 'checkbox' || kind === 'radio' || kind === 'file' || kind === 'search') return;
              const boxes = [...e.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]):not([type=hidden]), select:not([disabled])')].filter((b) => {
                const k = (b as HTMLInputElement).type;
                return b.offsetParent !== null && !b.closest('.prd-size-own') && k !== 'checkbox' && k !== 'radio' && k !== 'file' && k !== 'search';
              });
              const at = boxes.indexOf(el);
              const act = enterAction(at, boxes.length, el.id === 'prd-barcode');
              if (act === 'ignore') return;
              e.preventDefault();
              if (act === 'next') boxes[at + 1]?.focus();
              else if (act === 'save') trySubmit();
            }}
          >
            <div className="prd-form-section">
              <div className="prd-form-sec-title">{t('secBasic')}</div>
              <div className="sheet-group sheet-photo prd-photo-box">
                {photo ? (
                  <img className="sheet-photo-img" src={photoPreview ?? ''} alt="" />
                ) : imageUrl ? (
                  <img className="sheet-photo-img" src={imageUrl} alt="" />
                ) : (
                  <span className="sheet-photo-img sheet-photo-empty prd-photo-empty" aria-hidden="true" />
                )}
                <input
                  ref={photoRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    setError(null);
                    setPhoto(f);
                    if (target) {
                      try {
                        const updated = await api.uploadProductPhoto(target.id, f);
                        setPhoto(null);
                        setImageUrl(updated.imageUrl);
                        setJustSaved(true);
                        onSaved(updated);
                      } catch (err) {
                        setError(err instanceof ApiError && err.status < 500 ? err.message : t('photoFailed'));
                      }
                    }
                  }}
                />
                <button type="button" className="sheet-photo-text" onClick={() => photoRef.current?.click()}>
                  <span className="sheet-photo-action">{photo || imageUrl ? t('changePhoto') : t('addPhoto')}</span>
                  <span className="sheet-photo-why">{t('photoHint')}</span>
                </button>
                {photo || imageUrl ? (
                  <button
                    type="button"
                    className="sheet-photo-remove"
                    onClick={async () => {
                      setPhoto(null);
                      if (photoRef.current) photoRef.current.value = '';
                      if (target && imageUrl) {
                        // Only what the server did is shown: a failed removal leaves the picture on screen, with the reason.
                        try {
                          const updated = await api.removeProductPhoto(target.id);
                          setImageUrl(null);
                          onSaved(updated);
                        } catch (err) {
                          fail(err);
                        }
                      }
                    }}
                  >
                    {t('remove')}
                  </button>
                ) : null}
              </div>

              <div className={categories.length > 0 ? 'prd-field-grid-2 prd-basic-grid' : 'prd-field-stack'}>
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="prd-name">
                    {t('name')}
                  </label>
                  <input
                    id="prd-name"
                    className="prd-input"
                    type="text"
                    value={name}
                    placeholder={t(counted ? 'namePlaceholder' : 'namePlaceholderUncounted')}
                    maxLength={120}
                    aria-required="true"
                    onChange={(e) => setName(e.target.value)}
                    autoFocus={autoFocusField(!product)}
                  />
                </div>
                {categories.length > 0 ? (
                  <div className="prd-field">
                    <label className="prd-field-label" htmlFor="prd-cat">
                      {t('category')}
                    </label>
                    <select id="prd-cat" className="prd-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="">{t('noCategory')}</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {counted ? (
                  <div className="prd-field">
                    <label className="prd-field-label" htmlFor="prd-brand">
                      {t('brand')}
                    </label>
                    <input id="prd-brand" className="prd-input" type="text" value={brand} placeholder={t('brandPlaceholder')} maxLength={60} autoComplete="off" onChange={(e) => setBrand(e.target.value)} />
                  </div>
                ) : null}
                {suppliersOn ? <UsualSupplierField branchId={target?.locationId ?? branchId} value={usual} onChange={setUsual} disabled={busy} /> : null}
              </div>
            </div>

            <div className="prd-form-section">
              <div className="prd-form-sec-head">
                {/* "& stock" only where there is one: a kitchen's dish has a price and nothing to count. */}
                <span className="prd-form-sec-title">{t(counted ? 'secPricing' : 'secPricingUncounted')}</span>
                {marginPct !== null ? (
                  <span className={`prd-margin ${marginPct < 0 ? 'prd-margin-neg' : ''}`}>{t('margin', { pct: marginPct })}</span>
                ) : null}
              </div>
              {/* Retail QA, 25 Dec 2026 — owner: the opening count sat at the very bottom, under the tax lines. A new product asks it first. */}
              {sizePicker}
              {!product ? stockBlock : null}
              <div className={seesCost ? 'prd-field-grid-2' : 'prd-field-stack'}>
                {seesCost ? (
                  <div className="prd-field">
                    <label className="prd-field-label" htmlFor="prd-cost">
                      {t(counted ? 'cost' : 'costUncounted')}
                    </label>
                    <input
                      id="prd-cost"
                      className="prd-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      value={cost}
                      placeholder={tc('optional')}
                      aria-describedby="prd-cost-hint"
                      onChange={(e) => {
                        setCost(e.target.value);
                        setMarginText(null);
                      }}
                    />
                    {/* Retail QA, 25 Dec 2026 — the hint about the cost sits under the cost, not under the last box of the row. */}
                    <span id="prd-cost-hint" className="field-hint">
                      {t(counted ? 'costHint' : 'costHintUncounted')}
                    </span>
                  </div>
                ) : null}
                {seesCost ? (
                  <div className="prd-field">
                    <label className="prd-field-label" htmlFor="prd-margin">
                      {t('marginField')}
                    </label>
                    <input
                      id="prd-margin"
                      className="prd-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={MAX_MARGIN}
                      step={1}
                      aria-invalid={marginBad || undefined}
                      aria-describedby={marginBad ? 'prd-margin-bad' : undefined}
                      disabled={costRupees === null || !(costRupees > 0)}
                      value={marginText ?? (marginPct ?? '')}
                      placeholder={t(counted ? 'marginNeedsCost' : 'marginNeedsCostKitchen')}
                      onChange={(e) => {
                        setMarginText(e.target.value);
                        const m = Number(e.target.value);
                        // price = cost ÷ (1 − margin): a 40% margin on ₹500 is ₹833.
                        if (e.target.value.trim() !== '' && Number.isFinite(m) && m >= 0 && m <= MAX_MARGIN && costRupees !== null && costRupees > 0) {
                          setPrice(String(Math.round(costRupees / (1 - m / 100))));
                        }
                      }}
                      // A margin it cannot take stays, with its message, until it is put right (UX review).
                      onBlur={() => setMarginText((m) => (m !== null && m.trim() !== '' && !(Number(m) >= 0 && Number(m) <= MAX_MARGIN) ? m : null))}
                    />
                    {marginBad ? (
                      <span id="prd-margin-bad" className="field-error prd-margin-bad" role="alert">
                        {t('marginTooHigh', { max: MAX_MARGIN })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {/* Retail QA, 25 Dec 2026 — owner: "what I paid first, then the margin, then the sell price works itself out".
                    The price comes last and across the row: typed by hand it still sets the margin above. */}
                <div className={seesCost ? 'prd-field prd-field-wide' : 'prd-field'}>
                  <label className="prd-field-label" htmlFor="prd-price">
                    {t('price')}
                  </label>
                  <input
                    id="prd-price"
                    className="prd-input"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={price}
                    aria-required="true"
                    onChange={(e) => {
                      setPrice(e.target.value);
                      setMarginText(null);
                    }}
                  />
                </div>
              </div>
              {belowZero ? (
                <div className="sheet-foot sheet-foot-error" role="alert">
                  {t('belowZero')}
                </div>
              ) : null}
              {seesCost && ownCostSizes > 0 && product ? (
                <div className="sheet-foot" role="note">
                  {ts('ownCostNote', { count: ownCostSizes })}{' '}
                  <AppLink href={`/products/${product.id}/sizes`}>{ts('ownCostOpen')}</AppLink>
                </div>
              ) : null}
              {costLineOn && product ? <CostFromDeliveries productId={product.id} stamp={savedCost} /> : null}
              <GstInPrice priceMinor={Math.round(rupees * 100)} rateBp={gstRateBp} />

              {product ? stockBlock : null}

              {/* Jira GRW-598 — only while sizes are switched on, and only for a product that exists: its own page. */}
              {product && sizesOn ? (
                <div className="sheet-group">
                  <AppLink className="sheet-row prd-sizes-row" href={`/products/${product.id}/sizes`}>
                    <span className="sheet-row-label">{ts(counted ? 'openRow' : 'portionsTitle')}</span>
                    <span className="sheet-row-value prd-sizes-value">
                      {sizeCount > 0 ? ts(counted ? 'openRowCount' : 'portionsCount', { count: sizeCount }) : ts(counted ? 'openRowNone' : 'openRowNoneUncounted')}
                      <IconChevronRight aria-hidden="true" />
                    </span>
                  </AppLink>
                </div>
              ) : null}
              {product && addonsOn ? (
                <div className="sheet-group">
                  <AppLink className="sheet-row prd-sizes-row" href={`/products/${product.id}/choices`}>
                    <span className="sheet-row-label">{t('choicesRow')}</span>
                    <span className="sheet-row-value prd-sizes-value">
                      {t('choicesRowHint')}
                      <IconChevronRight aria-hidden="true" />
                    </span>
                  </AppLink>
                </div>
              ) : null}
              {!product && sizesOn && !counted ? (
                <div className="prd-sizes-new-card">
                  <div className="prd-sizes-new-copy">
                    <strong>{ts(counted ? 'openRow' : 'portionsTitle')}</strong>
                    <span>{t('sizesNewHint')}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost prd-save-sizes-btn"
                    disabled={busy || !canSave}
                    onClick={() => trySubmit(true)}
                  >
                    {t('saveAndSizes')}
                  </button>
                </div>
              ) : null}
            </div>

            {/* Jira GRW-574 — the codes the shelf and the till can find the product by. Both optional, blank clears.
                A kitchen gets neither (owner, 2026-11-23): nobody scans a plate or looks a dish up by its code. A code already
                stored is kept as it is — the fields are not drawn, so nothing sends them changed. */}
            <div className="prd-form-section">
              <div className="prd-form-sec-title">{counted ? t('secCodes') : t('secGst')}</div>
              {counted ? (
              <>
              <div className="prd-field-grid-2">
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="prd-sku">
                    {t('sku')}
                  </label>
                  <input
                    id="prd-sku"
                    className="prd-input"
                    type="text"
                    value={sku}
                    placeholder={tc('optional')}
                    maxLength={40}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby={barcodeBad ? undefined : 'prd-codes-hint'}
                    onChange={(e) => setSku(e.target.value)}
                  />
                </div>
                <div className="prd-field">
                  <label className="prd-field-label" htmlFor="prd-barcode">
                    {t('barcode')}
                  </label>
                  <input
                    id="prd-barcode"
                    className="prd-input"
                    type="text"
                    value={barcode}
                    placeholder={tc('optional')}
                    maxLength={64}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={barcodeBad || undefined}
                    aria-describedby={barcodeBad ? 'prd-barcode-error' : 'prd-codes-hint'}
                    onChange={(e) => {
                      setScanNote(null);
                      setBarcode(e.target.value);
                    }}
                  />
                  {scanNote ? (
                    <p className="sheet-foot prd-scan-note" role="status">
                      {scanNote}
                    </p>
                  ) : null}
                  {/* Stock redesign 2026-11-30 — no code on the box: make the shop's own (the same numbering as Make
                      barcodes), for a saved product with no sizes. A scanner types into the box like a keyboard. */}
                  <div className="prd-code-actions">
                    <ScanBarcodeButton
                      className="btn btn-ghost prd-gen-code"
                      label={t('scanBarcode')}
                      onScan={(code) => {
                        // QA 2026-11-30 (L2) — a scan over a code already there (often the maker's) says so before Save.
                        const old = barcode.trim();
                        setScanNote(old && old !== code ? t('scanReplaced', { code, old }) : null);
                        setBarcode(code);
                      }}
                    />
                    {canGenerate ? (
                      <button type="button" className="btn btn-ghost prd-gen-code" disabled={generating} aria-label={t('generateBarcodeAria')} onClick={() => void generateCode()}>
                        {t('generateBarcode')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
              {barcodeBad ? (
                <div id="prd-barcode-error" className="sheet-foot sheet-foot-error">
                  {t('barcodeSpaces')}
                </div>
              ) : (
                <div id="prd-codes-hint" className="sheet-foot">{t('codesHint')}</div>
              )}
              </>
              ) : null}

              {/* Jira GRW-574 (0120) — optional GST rate and HSN code, always visible on the product sheet. */}
              <div className="prd-tax-wrap">
                {!counted && gst?.rates ? (
                  <>
                    <div className="sheet-group">
                      <AppLink className="sheet-row prd-sizes-row prd-gst-row" href="/settings/gst">
                        <span className="sheet-row-label">{t('gstLabel')}</span>
                        <span className="sheet-row-value prd-sizes-value">
                          {gst.rates.map((r) => t(`gstAt.${r.key}`, { rate: r.bp / 100 })).join(' · ')}
                          <IconChevronRight aria-hidden="true" />
                        </span>
                      </AppLink>
                    </div>
                    <div className="sheet-foot">{t('gstFromSettings')}</div>
                  </>
                ) : (
                  <TaxFields
                    idPrefix="prd"
                    kind="product"
                    rateBp={gstRateBp}
                    onRateBp={setGstRateBp}
                    code={hsn}
                    onCode={setHsn}
                    open={taxOpen}
                    onToggle={() => setTaxOpen((o) => !o)}
                    savedRateBp={target?.gstRateBp}
                    noCode={!counted}
                    pricesIncludeTax={gst?.pricesIncludeTax ?? true}
                  />
                )}
              </div>
            </div>

            {product ? (
              <div className="prd-form-section prd-sheet-actions">
                <div className="prd-form-sec-title">{counted ? tp('secAvailability') : tp('secMenuStatus')}</div>
                <div className="prd-action-row">
                  <div className="prd-action-copy">
                    <strong>{product.active ? (counted ? tp('inStock') : tp('strip.onMenu')) : counted ? tp('retired') : tp('strip.offMenu')}</strong>
                    <span>
                      {product.active
                        ? counted
                          ? tp('hideProductHint')
                          : tp('hideDishHint')
                        : counted
                          ? tp('restoreProductHint')
                          : tp('restoreDishHint')}
                    </span>
                  </div>
                  <button type="button" className="btn btn-ghost prd-action-btn" disabled={busy} onClick={() => void toggleActive()}>
                    {product.active ? (counted ? tp('retire') : tm('takeOff')) : counted ? tp('bringBack') : tm('putBack')}
                  </button>
                </div>
                <div className="prd-action-row prd-action-row-danger">
                  <div className="prd-action-copy">
                    <strong>{tp('delete')} {nouns.product}</strong>
                    <span>{tp('deletePermanentHint')}</span>
                  </div>
                  <button type="button" className="btn btn-ghost btn-danger prd-delete-btn" disabled={busy} onClick={() => onDelete(product)}>
                    <IconTrash /> {tp('delete')}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          {/* Retail QA, 25 Dec 2026 — one Cancel, in the header: two of them on one sheet read as two different things. */}
          {/* UX review, 25 Dec 2026 — a server's refusal ("already has this barcode") beside Save, not at the end of the scroll. */}
          {error ? (
            <div role="alert" className="sheet-foot sheet-foot-error prd-sheet-error">
              {error}
            </div>
          ) : addedNote ? (
            <div role="status" className="sheet-foot prd-added-note">
              {addedNote}
            </div>
          ) : null}
          <div className="prd-sheet-footer">
            {whyNot ? (
              <span id="prd-save-why" className="prd-save-why">
                {whyNot}
              </span>
            ) : null}
            {!product && !picked ? (
              <button type="button" className="btn btn-ghost prd-footer-next" disabled={busy || !canSave} onClick={() => trySubmit(false, true)}>
                {t('saveAndNext')}
              </button>
            ) : null}
            <button
              type="button"
              className={`btn prd-footer-save ${showSaved ? 'is-saved' : ''}`}
              disabled={busy || !canSave}
              aria-describedby={whyNot ? 'prd-save-why' : undefined}
              aria-live="polite"
              onClick={() => trySubmit()}
            >
              {busy ? (
                t('saving')
              ) : showSaved ? (
                <>
                  <IconCheck /> {t('saved')}
                </>
              ) : picked ? (
                t('saveAndCount')
              ) : (
                t('save')
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
  const lossDialog =
    lossAsk && loss ? (
      <ConfirmDialog
        tone="danger"
        title={t('belowCostTitle')}
        body={t('belowCostBody', {
          price: formatMoney(priceMinorNow, 'INR', locale),
          cost: formatMoney(costMinorNow, 'INR', locale),
          loss: formatMoney(loss.lossMinor, 'INR', locale),
        })}
        confirmLabel={t('belowCostSave')}
        cancelLabel={t('belowCostChange')}
        onConfirm={() => {
          const { sizes, next } = lossAsk;
          setLossAsk(null);
          void submit(sizes, next);
        }}
        onCancel={() => {
          setLossAsk(null);
          // After the dialog has handed focus back to where it was opened from, so the price box is where the owner lands.
          window.setTimeout(() => document.getElementById('prd-price')?.focus(), 0);
        }}
      />
    ) : null;
  const discardDialog = discardAsk ? (
    <ConfirmDialog
      tone="danger"
      title={target ? t('discardChangesTitle') : t('discardTitle')}
      body={target ? t('discardChangesBody') : t('discardBody')}
      confirmLabel={t('discardConfirm')}
      cancelLabel={t('discardKeep')}
      onConfirm={() => {
        setDiscardAsk(false);
        leave();
      }}
      onCancel={() => setDiscardAsk(false)}
    />
  ) : null;
  if (inline)
    return (
      <>
        {sheet}
        {lossDialog}
        {discardDialog}
      </>
    );
  return (
    <>
      <div className="modal-backdrop" onClick={busy ? undefined : close}>
        {sheet}
      </div>
      {lossDialog}
      {discardDialog}
    </>
  );
}
