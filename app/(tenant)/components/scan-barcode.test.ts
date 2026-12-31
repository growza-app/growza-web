import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cameraProblem, cameraScanPossible, isRepeatScan, nativeDetector, SAME_CODE_GAP_MS } from './ScanBarcode';

/**
 * Owner, 2026-11-30 — option C: the browser's own barcode reader where it has one (Chrome on Android), ZXing where it
 * has not (Safari on an iPhone), fetched only when Scan is tapped. The camera works on a secure page only.
 */
const src = readFileSync(new URL('./ScanBarcode.tsx', import.meta.url), 'utf8');
const g = globalThis as unknown as { window?: unknown; navigator?: unknown };
const saved = { window: g.window, navigator: g.navigator };
afterEach(() => {
  g.window = saved.window;
  Object.defineProperty(globalThis, 'navigator', { value: saved.navigator, configurable: true });
});

describe('which reader, and whether to offer Scan at all', () => {
  it('uses the browser’s own reader when it has one, else none (ZXing then)', () => {
    class Fake {}
    g.window = { BarcodeDetector: Fake };
    expect(nativeDetector()).toBe(Fake);
    g.window = {};
    expect(nativeDetector()).toBeNull();
  });

  it('offers Scan only on a secure page with a camera API', () => {
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => null } }, configurable: true });
    g.window = { isSecureContext: true };
    expect(cameraScanPossible()).toBe(true);
    g.window = { isSecureContext: false };
    expect(cameraScanPossible()).toBe(false);
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    g.window = { isSecureContext: true };
    expect(cameraScanPossible()).toBe(false);
  });

  it('fetches ZXing only when Scan is tapped, never with the page', () => {
    expect(src).not.toMatch(/^import .*@zxing/m);
    expect(src).toContain("await import('@zxing/browser')");
  });
});

describe('a camera that will not start says why, in plain words', () => {
  it('maps each browser error to one of four answers', () => {
    expect(cameraProblem({ name: 'NotAllowedError' })).toBe('denied');
    expect(cameraProblem({ name: 'SecurityError' })).toBe('denied');
    expect(cameraProblem({ name: 'NotFoundError' })).toBe('none');
    expect(cameraProblem({ name: 'OverconstrainedError' })).toBe('none');
    expect(cameraProblem({ name: 'NotReadableError' })).toBe('busy');
    expect(cameraProblem(new Error('x'))).toBe('failed');
    expect(cameraProblem(null)).toBe('failed');
  });

  it('has one way out, Cancel (QA 2026-11-30, F4); Escape and a tap outside close it too', () => {
    expect(src).not.toContain('scan-close');
    expect(src).toContain('useDialog(dialog, { onClose });');
    expect(src).toContain('<div className="modal-backdrop scan-backdrop" onClick={onClose}>');
  });

  it('stops the camera when the sheet closes, and starts it once per opening', () => {
    expect(src).toContain('stream?.getTracks().forEach((track) => track.stop());');
    expect(src).toContain('zxingStop?.();');
    expect(src).toMatch(/\n {2}\}, \[\]\);\n/);
  });
});

describe('where Scan is', () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  it('on Stock’s search, in the product sheet’s barcode box, and on both tills — the till’s way in is the scanner’s', () => {
    expect(read('../products/ProductsList.tsx')).toContain('<ScanBarcodeButton className="prd-scan" onScan={(code) => pick(() => setSearch(code))} />');
    const sheet = read('../products/ProductSheet.tsx');
    expect(sheet).toContain("label={t('scanBarcode')}");
    // QA 2026-11-30 (L2) — a scan over a code already in the box says what it replaces, before Save.
    expect(sheet).toContain("setScanNote(old && old !== code ? t('scanReplaced', { code, old }) : null);");
    expect(sheet).toContain('<p className="sheet-foot prd-scan-note" role="status">');
    const pay = read('../appointments/new/PayFlow.tsx');
    expect(pay).toMatch(/<ScanBarcodeButton\s+className="pf-who-add pf-who-scan"\s+keepOpen\s+status=\{cameraStatus\}\s+onOpen=\{\(\) => setCameraLast\(null\)\}\s+closeN=\{cameraCloseN\}\s+onScan=\{cameraScan\}/);
    expect(pay).toContain('onCameraScan={counted ? cameraScan : undefined}');
    // Review 2026-12-27 — a scan while the shelf loads waits in the queue, and the sheet says so.
    expect(pay).toMatch(/const cameraScan = \(code: string\)[^]*?if \(productsLoaded\) return onScans\(\[code\], true\);\s*queueScan\(code\);\s*setCameraLast\(\{ note: t\('desk\.scanWaiting'\) \}\);/);
    // …and a product with sizes closes the camera, so its size sheet is seen.
    expect(src).toContain("if (code && onScan(code) === 'close') setOpen(false);");
    // …also when the scan waited in the queue: the till bumps closeN, and the shelf failing is said in the sheet.
    expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(closeN > 0\) setOpen\(false\);\s*\}, \[closeN\]\);/);
    expect(pay).toContain("} else if (onScans(waiting) === 'close') setCameraCloseN((n) => n + 1);");
    expect(pay).toContain("setCameraLast({ note: t('desk.scanShelfFailed') });");
    // Blind QA 2026-12-27, F1 — an unknown code from the camera is said in the sheet only: no products panel behind it.
    expect(pay).toContain('if (productsLoaded) return onScans([code], true);');
    // Jira GRW-804 (FR-5) — with no internet the code is offered as a quick item instead (quickCode).
    expect(pay).toContain("if (problem?.kind === 'miss' && !wide && !fromCamera && quickCode === null) setMenuOpen(true);");
    expect(pay).toContain("problem?.kind === 'miss' && !fromCamera && quickCode === null ? problem.code : null");
    const grid = read('../appointments/new/DeskServiceGrid.tsx');
    expect(grid).toContain('{productsOnly && onCameraScan ? <ScanBarcodeButton className="pos-scan" keepOpen status={cameraStatus} onOpen={onCameraOpen} closeN={cameraCloseN} onScan={onCameraScan} /> : null}');
    // QA 2026-11-30 (F2) — on the search's own row, not wrapped under it.
    expect(grid.indexOf('<div className="pos-search-row">')).toBeLessThan(grid.indexOf('<label className="pf-wide-search">'));
    expect(grid.indexOf('className="pos-scan"')).toBeLessThan(grid.indexOf('</div>', grid.indexOf('className="pos-scan"')));
  });
});

describe('on an address where no camera can open', () => {
  it('still shows Scan, and the sheet says the camera needs https and points to a USB or Bluetooth scanner', () => {
    expect(src).toContain("useEffect(() => setPossible(typeof window !== 'undefined'), []);");
    expect(src).toContain("setProblem(window.isSecureContext ? 'none' : 'insecure');");
    const en = JSON.parse(readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'));
    const hi = JSON.parse(readFileSync(new URL('../../../messages/hi.json', import.meta.url), 'utf8'));
    expect(en.scan.problem.insecure).toMatch(/https/);
    expect(hi.scan.problem.insecure).toMatch(/https/);
  });
});

describe('the till’s camera stays open for the next product (owner, 2026-12-27)', () => {
  it('counts a code once while it stays in front of the camera, and again once it has been away', () => {
    expect(isRepeatScan(null, '8901', 0)).toBe(false);
    const seen = { code: '8901', at: 1000 };
    // Read again 180 ms later, the next frame: the same piece.
    expect(isRepeatScan(seen, '8901', 1180)).toBe(true);
    // Another product straight after counts at once.
    expect(isRepeatScan(seen, '4006', 1180)).toBe(false);
    // Out of sight for the gap, shown again: a second piece.
    expect(isRepeatScan(seen, '8901', 1000 + SAME_CODE_GAP_MS)).toBe(false);
    expect(SAME_CODE_GAP_MS).toBeGreaterThanOrEqual(800);
    expect(SAME_CODE_GAP_MS).toBeLessThanOrEqual(2000);
  });

  it('keeps reading after a code at the till, and stops after one everywhere else', () => {
    expect(src).toContain('if (!keepOpen) setOpen(false);');
    // The reader loop goes on after a code unless the sheet stopped.
    expect(src).toContain('if (code) done(code);\n              if (stopped) return;');
    expect(src).not.toContain('if (code) return done(code);');
    // Done closes it; the stock search, product sheet and deliveries scanners are not keepOpen.
    expect(src).toContain("{t('done')}");
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    for (const p of ['../products/ProductsList.tsx', '../products/ProductSheet.tsx', '../stock/deliveries/DeliverySheet.tsx']) {
      expect(read(p)).not.toMatch(/<ScanBarcodeButton[^>]*keepOpen/);
    }
  });
});
