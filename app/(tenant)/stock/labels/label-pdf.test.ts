import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { PER_SHEET, PRESETS } from './LabelsClient';
import { barsBox, barsOps, pageSize, pdfFileName, placeLabels, writePdf } from './label-pdf';

// Retail QA, 25 Dec 2026 — The Nari club printed one 30 × 55 tag from Android and got a whole A4 page.
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const boxes = (pdf: string) =>
  [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Math.round((Number(m[1]) * 25.4) / 72), Math.round((Number(m[2]) * 25.4) / 72)]);

describe('label PDF — the page is the paper', () => {
  it('a roll is one page a label at its own size; a sheet is A4', () => {
    expect(pageSize(PRESETS.roll_30x55)).toEqual({ w: 30, h: 55 });
    expect(pageSize(PRESETS.roll_38x25)).toEqual({ w: 38, h: 25 });
    expect(pageSize(PRESETS.roll_50x25)).toEqual({ w: 50, h: 25 });
    for (const k of ['a4_65', 'a4_24', 'a4_cut'] as const) expect(pageSize(PRESETS[k])).toEqual({ w: 210, h: 297 });
  });

  it('places one label a page on a roll', () => {
    expect(placeLabels(PRESETS.roll_30x55, PER_SHEET.roll_30x55, 3)).toEqual([
      { page: 0, x: 0, y: 0 },
      { page: 1, x: 0, y: 0 },
      { page: 2, x: 0, y: 0 },
    ]);
  });

  it('places a sheet in its sticker slots, after the ones already gone, and onto a second sheet', () => {
    const p = PRESETS.a4_65;
    const spots = placeLabels(p, PER_SHEET.a4_65, 3, 3);
    // Sticker 4 of a 5-wide sheet: row 0, column 3.
    expect(spots[0]).toEqual({ page: 0, x: p.left + 3 * (p.w + p.gap), y: p.top });
    expect(spots[2]).toEqual({ page: 0, x: p.left, y: p.top + (p.h + p.rowGap) });
    const many = placeLabels(p, PER_SHEET.a4_65, 66);
    expect(many[64]!.page).toBe(0);
    expect(many[65]).toEqual({ page: 1, x: p.left, y: p.top });
  });

  it('every label on a sheet stays on the A4 page', () => {
    for (const k of ['a4_65', 'a4_24', 'a4_cut'] as const) {
      const p = PRESETS[k];
      for (const s of placeLabels(p, PER_SHEET[k], PER_SHEET[k])) {
        expect(s.x + p.w).toBeLessThanOrEqual(210);
        expect(s.y + p.h).toBeLessThanOrEqual(297);
      }
    }
  });
});

describe('label PDF — the bars', () => {
  it('draws the 30 bars of an EAN-13 inside the label, the guards longer', () => {
    const p = PRESETS.roll_38x25;
    const box = barsBox(p, 2.9);
    expect(box.y).toBeGreaterThan(2.9);
    expect(box.y + box.h).toBeLessThan(p.h);
    const ops = barsOps('2900000000018', box, 0, 0, p.h);
    const rects = ops.split('\n').filter((l) => l.endsWith(' re'));
    expect(rects).toHaveLength(30);
    const heights = new Set(rects.map((r) => r.split(' ')[3]));
    expect(heights.size).toBe(2);
    for (const r of rects) {
      const [x, , w] = r.split(' ').map(Number);
      expect(x! / (72 / 25.4)).toBeGreaterThanOrEqual(1.5);
      expect((x! + w!) / (72 / 25.4)).toBeLessThanOrEqual(38 - 1.5 + 0.001);
    }
  });

  it('a tall tag keeps its barcode at the foot', () => {
    const p = PRESETS.roll_30x55;
    const box = barsBox(p, 8.7);
    expect(box.y).toBeGreaterThan(30);
    expect(box.y + box.h).toBeLessThan(55);
  });

  it('draws nothing for a code that is not an EAN-13', () => {
    expect(barsOps('ABC-1', { x: 0, y: 0, w: 30, h: 10 }, 0, 0, 25)).toBe('');
  });
});

describe('label PDF — the file', () => {
  it('writes a readable PDF: one MediaBox a page at the paper size, its picture stored once', () => {
    const grey = new Uint8Array([0, 255, 255, 0]);
    const pages = [0, 1, 2].map(() => ({ w: 30, h: 55, ops: 'q 1 0 0 1 0 0 cm /Im0 Do Q', images: [0] }));
    const pdf = text(writePdf(pages, [{ width: 2, height: 2, bytes: grey, flate: false }]));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toContain('/Count 3');
    expect(boxes(pdf)).toEqual([
      [30, 55],
      [30, 55],
      [30, 55],
    ]);
    expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(1);
  });

  it('its cross-reference table points at every object', () => {
    const pdf = text(writePdf([{ w: 38, h: 25, ops: '0 g 0 0 1 1 re f', images: [] }], []));
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('carries a Flate picture as the browser compressed it', () => {
    const raw = new Uint8Array(100).fill(128);
    const flate = new Uint8Array(deflateSync(raw));
    const pdf = text(writePdf([{ w: 50, h: 25, ops: '', images: [0] }], [{ width: 10, height: 10, bytes: flate, flate: true }]));
    expect(pdf).toContain('/Filter /FlateDecode');
    const start = pdf.indexOf('stream\n', pdf.indexOf('/Subtype /Image')) + 7;
    expect(inflateSync(Buffer.from(pdf.slice(start, start + flate.length), 'latin1'))).toEqual(Buffer.from(raw));
  });

  it('names the file by paper and day', () => {
    const day = new Date(2026, 11, 25);
    expect(pdfFileName(PRESETS.roll_30x55, day)).toBe('labels-30x55-2026-12-25.pdf');
    expect(pdfFileName(PRESETS.a4_65, day)).toBe('labels-a4-38x21-2026-12-25.pdf');
  });
});

describe('a PDF has a ceiling (security review, 25 Dec 2026)', () => {
  it('refuses more than 2,000 labels in one PDF, before drawing any', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, 'LabelsClient.tsx'), 'utf8');
    expect(src).toContain('export const MAX_PDF_LABELS = 2000;');
    const deliver = src.slice(src.indexOf('const deliver = async'));
    expect(deliver.indexOf('printSheet.length > MAX_PDF_LABELS')).toBeLessThan(deliver.indexOf('labelsPdf('));
  });
});
