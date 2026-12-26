import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Owner, 2026-12-26 — "Add photo opens only Browse; why not the camera straight away? Both should come."
 */
const sheet = readFileSync(new URL('./ProductSheet.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));

describe('product photo: take one or choose one', () => {
  it('has a second picker that opens the back camera, beside the file picker', () => {
    expect(sheet).toContain('<input ref={cameraRef} type="file" accept="image/*" capture="environment"');
    expect(sheet).toContain('accept="image/jpeg,image/png,image/webp"');
    // Both go the one way: the same upload, the same error words.
    expect(sheet.match(/onChange=\{\(e\) => void photoPicked\(e\.target\)\}/g)?.length).toBe(2);
  });

  it('offers the camera only on a touch screen, decided after mount', () => {
    expect(sheet).toContain('const [hasCamera, setHasCamera] = useState(false);');
    expect(sheet).toContain('setHasCamera(opensSoftKeyboard());');
  });

  it('puts both buttons on Add product and both links on an open product', () => {
    expect(sheet.match(/onClick=\{\(\) => cameraRef\.current\?\.click\(\)\}/g)?.length).toBe(2);
    expect(sheet.match(/\{t\('photoTake'\)\}/g)?.length).toBe(2);
    expect(sheet.match(/\{t\('photoChoose'\)\}/g)?.length).toBe(2);
  });

  it('keeps each button a thumb’s size, with a focus ring', () => {
    const pick = css.slice(css.indexOf('.prd-sheet .prd-photo-pick {'));
    expect(pick).toContain('min-height: 2.75rem;');
    expect(css).toContain('.prd-sheet .prd-photo-pick:focus-visible');
  });

  it('says it in plain words, in English and Hindi', () => {
    expect(en.products.form.photoTake).toBe('Take photo');
    expect(en.products.form.photoChoose).toBe('Choose photo');
    expect(hi.products.form.photoTake).toBe('फ़ोटो खींचें');
    expect(hi.products.form.photoChoose).toBe('फ़ोटो चुनें');
  });
});
