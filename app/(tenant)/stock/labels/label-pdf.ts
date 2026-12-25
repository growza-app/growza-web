/**
 * Retail QA, 25 Dec 2026 — labels as a PDF the exact size of the paper, made in the browser.
 *
 * Print asks for the paper with CSS (`@page { size: 30mm 55mm }`). Desktop Chrome follows it; Chrome on Android does
 * not: its print system always lays the page on A4, so a label printer fed a whole A4 length for one tag (the owner's
 * PDF from The Nari club: one 30 × 55 label in the middle of a 210 × 297 page). A PDF we write ourselves carries the
 * page size in the file, so the printer's own app prints one tag and stops.
 *
 * No library (the dashboard has none, by decision). The bars are drawn as vectors — exact edges, the best scan. The
 * words (name, size, price, digits) are drawn on a canvas by the browser, so ₹ and Hindi names print as they do on
 * screen, and go in as one greyscale picture per distinct label, reused for every copy.
 */
import { asEan13, ean13Bars, isGuardModule } from '../../lib/ean13';

/** A paper, in millimetres — the shape of `PRESETS` in LabelsClient. */
export interface Paper {
  /** 'A4' for a sheet, else '30mm 55mm' (a roll: one label a page). */
  page: string;
  cols: number;
  w: number;
  h: number;
  top: number;
  left: number;
  gap: number;
  rowGap: number;
  cut: boolean;
  /** A roll with no gaps: one long page of labels `rowGap` apart, a dashed cut line between (see `roll_57`). */
  strip?: boolean;
}

/** Labels on one strip page: past ~5 m a PDF viewer may refuse the page (the format's own limit is 5.08 m). */
export const STRIP_PER_PAGE = 100;
/** Clear paper above the first label and below the last on a strip, so the printer's first line is not a label's. */
const STRIP_END = 2;

/** How tall a strip page holding `count` labels is, in mm. */
export function stripPageH(p: Paper, count: number): number {
  return 2 * STRIP_END + count * p.h + Math.max(0, count - 1) * p.rowGap;
}

export const A4 = { w: 210, h: 297 } as const;
const PT = 72 / 25.4;

/** The page size of a paper in mm. */
export function pageSize(p: Paper): { w: number; h: number } {
  if (p.page === 'A4') return { ...A4 };
  const m = /^([\d.]+)mm\s+([\d.]+)mm$/.exec(p.page.trim());
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: p.w, h: p.h };
}

/** Where each label sits: its page and its top-left corner in mm, after `skip` stickers already gone from the first sheet. */
export function placeLabels(p: Paper, perSheet: number, count: number, skip = 0): Array<{ page: number; x: number; y: number }> {
  const out: Array<{ page: number; x: number; y: number }> = [];
  if (p.strip) {
    for (let n = 0; n < count; n++) out.push({ page: Math.floor(n / STRIP_PER_PAGE), x: 0, y: STRIP_END + (n % STRIP_PER_PAGE) * (p.h + p.rowGap) });
    return out;
  }
  if (p.cols === 1 || perSheet <= 1) {
    for (let n = 0; n < count; n++) out.push({ page: n, x: 0, y: 0 });
    return out;
  }
  const start = Math.max(0, Math.min(skip, perSheet - 1));
  for (let n = 0; n < count; n++) {
    const slot = start + n;
    const page = Math.floor(slot / perSheet);
    const at = slot % perSheet;
    const col = at % p.cols;
    const row = Math.floor(at / p.cols);
    out.push({ page, x: p.left + col * (p.w + p.gap), y: p.top + row * (p.h + p.rowGap) });
  }
  return out;
}

/** The label's inside, as LabelsClient's print CSS draws it: 1 mm top and bottom, 1.5 mm at the sides, on an A4 sheet. */
export const PAD = { x: 1.5, y: 1 } as const;
/**
 * Owner, 25 Dec 2026 — a label printer cannot print to the very edge: on a 38 × 25 roll the B of "Banarasi" and the last
 * digit were cut off. A roll label keeps 2 mm clear at the sides and 1.5 mm top and bottom; the gapless strip, whose
 * printer's app adds margins of its own, 3 mm at the sides.
 */
export const ROLL_PAD = { x: 2, y: 1.5 } as const;
export const STRIP_PAD = { x: 3, y: 1.5 } as const;
export function padOf(p: Paper): { x: number; y: number } {
  if (p.strip) return STRIP_PAD;
  return p.cols === 1 ? ROLL_PAD : PAD;
}
/** A tall tag (30 × 55) keeps its barcode at the foot at a usual height, digits included. */
const TALL_CODE_H = 22;
const DIGITS_H = 2.2 + 0.3;
const QUIET = 9;
const MODULES = 95 + 2 * QUIET;

/** The box the bars fill on a label, in mm from the label's top-left, given how tall the words above them are. */
export function barsBox(p: Paper, wordsH: number): { x: number; y: number; w: number; h: number } {
  const tall = p.h > p.w;
  const pad = padOf(p);
  const innerW = p.w - 2 * pad.x;
  const codeTop = tall ? p.h - pad.y - TALL_CODE_H : pad.y + wordsH + 0.6;
  const codeH = tall ? TALL_CODE_H : p.h - pad.y - codeTop;
  return { x: pad.x, y: codeTop, w: innerW, h: Math.max(4, codeH - DIGITS_H) };
}

/** PDF drawing commands for an EAN-13's bars in `box` (mm, label top-left origin) on a label at (lx, ly) of a page `pageH` tall. */
export function barsOps(code: string, box: { x: number; y: number; w: number; h: number }, lx: number, ly: number, pageH: number): string {
  const c = asEan13(code);
  if (!c) return '';
  const unit = box.w / MODULES;
  const out: string[] = ['0 g'];
  for (const [x, w] of ean13Bars(c)) {
    const h = isGuardModule(x) ? box.h : box.h * 0.9;
    const left = lx + box.x + (QUIET + x) * unit;
    const top = ly + box.y;
    // PDF's y runs up from the foot of the page.
    out.push(`${n(left * PT)} ${n((pageH - top - h) * PT)} ${n(w * unit * PT)} ${n(h * PT)} re`);
  }
  out.push('f');
  return out.join('\n');
}

/** A dashed cut line 1 mm outside a label (plain-paper sheets), in grey. */
export function cutOps(p: Paper, lx: number, ly: number, pageH: number): string {
  const x = lx - 1;
  const y = ly - 1;
  return `q 0.53 G ${n(0.2 * PT)} w [${n(0.8 * PT)} ${n(0.6 * PT)}] 0 d ${n(x * PT)} ${n((pageH - y - (p.h + 2)) * PT)} ${n((p.w + 2) * PT)} ${n((p.h + 2) * PT)} re S Q`;
}

/** A dashed cut line across a strip, in the middle of the gap under a label at `ly` (a gapless roll, cut with scissors). */
export function stripCutOps(p: Paper, ly: number, pageH: number): string {
  const y = ly + p.h + p.rowGap / 2;
  return `q 0 G ${n(0.25 * PT)} w [${n(1.2 * PT)} ${n(0.8 * PT)}] 0 d ${n(1 * PT)} ${n((pageH - y) * PT)} m ${n((p.w - 1) * PT)} ${n((pageH - y) * PT)} l S Q`;
}

/** A picture placed on the page: greyscale, 8 bits, its bytes already Flate-compressed (or raw when `flate` is false). */
export interface PdfImage {
  width: number;
  height: number;
  bytes: Uint8Array;
  flate: boolean;
}

/** One page: its size in mm, drawing commands, and the pictures they name as /Im0, /Im1, … (indexes into the document's list). */
export interface PdfPage {
  w: number;
  h: number;
  ops: string;
  images: number[];
}

/** Commands that draw picture `index` over the rectangle (mm, top-left origin) on a page `pageH` tall. */
export function imageOps(index: number, x: number, y: number, w: number, h: number, pageH: number): string {
  return `q ${n(w * PT)} 0 0 ${n(h * PT)} ${n(x * PT)} ${n((pageH - y - h) * PT)} cm /Im${index} Do Q`;
}

/** A whole PDF file: pages in order, pictures shared between them. */
export function writePdf(pages: readonly PdfPage[], images: readonly PdfImage[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? enc.encode(b) : b;
    chunks.push(bytes);
    size += bytes.length;
  };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  // Objects: 1 catalog, 2 page tree, then each picture, then each page with its contents.
  const imageId = (i: number) => 3 + i;
  const pageId = (i: number) => 3 + images.length + i * 2;
  const object = (id: number, body: string | Uint8Array[], dict?: string) => {
    offsets[id] = size;
    if (typeof body === 'string') {
      push(`${id} 0 obj\n${body}\nendobj\n`);
      return;
    }
    push(`${id} 0 obj\n${dict}\nstream\n`);
    for (const b of body) push(b);
    push('\nendstream\nendobj\n');
  };
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
  images.forEach((img, i) => {
    object(
      imageId(i),
      [img.bytes],
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceGray /BitsPerComponent 8${img.flate ? ' /Filter /FlateDecode' : ''} /Length ${img.bytes.length} >>`,
    );
  });
  pages.forEach((pg, i) => {
    const xobjects = pg.images.map((ix) => `/Im${ix} ${imageId(ix)} 0 R`).join(' ');
    object(
      pageId(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pg.w * PT)} ${n(pg.h * PT)}] /Resources << /XObject << ${xobjects} >> >> /Contents ${pageId(i) + 1} 0 R >>`,
    );
    const content = enc.encode(pg.ops);
    object(pageId(i) + 1, [content], `<< /Length ${content.length} >>`);
  });
  const xref = size;
  const total = 3 + images.length + pages.length * 2;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let id = 1; id < total; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** A number for a PDF: at most 3 decimals, no exponent. */
function n(v: number): string {
  return (Math.round(v * 1000) / 1000).toString();
}

/** The file's name: the paper and the day, e.g. labels-30x55-2026-12-25.pdf. */
export function pdfFileName(p: Paper, today: Date): string {
  const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const size = p.strip ? 'roll-57mm' : p.page === 'A4' ? `a4-${Math.round(p.w)}x${Math.round(p.h)}` : `${Math.round(p.w)}x${Math.round(p.h)}`;
  return `labels-${size}-${d}.pdf`;
}

// ── In the browser: the words of a label, drawn on a canvas. ──────────────────────────────────────────────────────

/** What goes on one label. */
export interface LabelWords {
  name: string;
  size: string | null;
  price: string | null;
  code: string;
}

const PX_PER_MM = 12; // about 300 dpi, a label printer's own
const FONT = 2.4;
const LINE = 2.9;
const PRICE = 3;

interface Run {
  text: string;
  bold: boolean;
}

/** Breaks runs of words into lines no wider than `maxW` (px), at most `maxLines`, the last ending in … when cut. */
function wrap(ctx: CanvasRenderingContext2D, runs: Run[], maxW: number, maxLines: number, font: (bold: boolean) => string): Run[][] {
  const tokens: Run[] = [];
  for (const r of runs) for (const part of r.text.split(/(\s+)/)) if (part) tokens.push({ text: part, bold: r.bold });
  const width = (t: Run) => {
    ctx.font = font(t.bold);
    return ctx.measureText(t.text).width;
  };
  const lines: Run[][] = [[]];
  let used = 0;
  const pushTo = (t: Run) => {
    const line = lines[lines.length - 1]!;
    const last = line[line.length - 1];
    if (last && last.bold === t.bold) last.text += t.text;
    else line.push({ ...t });
    used += width(t);
  };
  for (const t of tokens) {
    const w = width(t);
    if (/^\s+$/.test(t.text)) {
      if (used > 0) pushTo(t);
      continue;
    }
    if (used + w <= maxW) {
      pushTo(t);
      continue;
    }
    if (used > 0) {
      lines.push([]);
      used = 0;
    }
    if (w <= maxW) {
      pushTo(t);
      continue;
    }
    // A word wider than the label: broken anywhere, as the screen does (overflow-wrap: anywhere).
    let piece = '';
    for (const ch of t.text) {
      if (width({ text: piece + ch, bold: t.bold }) > maxW && piece) {
        pushTo({ text: piece, bold: t.bold });
        lines.push([]);
        used = 0;
        piece = '';
      }
      piece += ch;
    }
    if (piece) pushTo({ text: piece, bold: t.bold });
  }
  const trimmed = lines.map((l) => l.filter((r, i) => !(i === l.length - 1 && /^\s+$/.test(r.text)))).filter((l) => l.length > 0);
  if (trimmed.length <= maxLines) return trimmed;
  const kept = trimmed.slice(0, maxLines);
  const last = kept[maxLines - 1]!;
  const tail = last[last.length - 1]!;
  const lineW = () => last.reduce((s, r) => s + width(r), 0);
  tail.text = `${tail.text.trimEnd()}…`;
  while (lineW() > maxW && tail.text.length > 1) tail.text = `${tail.text.slice(0, -2).trimEnd()}…`;
  return kept;
}

/**
 * The label's words as a greyscale picture the size of the label (white where the bars go: those are vectors).
 * Returns the picture and the height in mm the words take, which sets how tall the bars are.
 */
export function drawWords(p: Paper, words: LabelWords, family: string): { canvas: HTMLCanvasElement; wordsH: number } {
  const W = Math.round(p.w * PX_PER_MM);
  const H = Math.round(p.h * PX_PER_MM);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  const mm = (v: number) => v * PX_PER_MM;
  const font = (bold: boolean, sizeMm = FONT) => `${bold ? 700 : 400} ${mm(sizeMm)}px ${family}`;
  const tall = p.h > p.w;
  const pad = padOf(p);
  const innerW = mm(p.w - 2 * pad.x);
  const x0 = mm(pad.x);
  const y0 = mm(pad.y);

  ctx.font = font(true, PRICE);
  const priceW = words.price ? ctx.measureText(words.price).width : 0;
  const runs: Run[] = [{ text: words.name, bold: false }];
  if (words.size) runs.push({ text: ` ${words.size}`, bold: true });
  const nameMaxW = tall || !words.price ? innerW : Math.max(mm(8), innerW - priceW - mm(1));
  const lines = wrap(ctx, runs, nameMaxW, tall ? 4 : 2, (b) => font(b, FONT));

  // The first baseline sits where a 2.9 mm line box puts a 2.4 mm font's baseline.
  const baseline = (i: number) => y0 + mm(LINE * i + (LINE - FONT) / 2 + FONT * 0.8);
  lines.forEach((line, i) => {
    let x = x0;
    for (const r of line) {
      ctx.font = r.bold ? font(true, FONT * 1.1) : font(false);
      ctx.fillText(r.text, x, baseline(i));
      x += ctx.measureText(r.text).width;
    }
  });
  let wordsH = Math.max(1, lines.length) * LINE;
  if (words.price) {
    ctx.font = font(true, PRICE);
    if (tall) {
      ctx.fillText(words.price, x0, baseline(lines.length) + mm(0.3));
      wordsH += LINE;
    } else {
      ctx.textAlign = 'right';
      ctx.fillText(words.price, x0 + innerW, baseline(0));
      ctx.textAlign = 'left';
    }
  }

  // The digits under the bars, in the barcode's own grid: 9 quiet, 3 guard, 42, 5 middle, 42, 3, 9.
  const box = barsBox(p, wordsH);
  const c = asEan13(words.code);
  if (c) {
    const unit = mm(box.w) / MODULES;
    const dy = mm(box.y + box.h + 0.3 + 2.2 * 0.8);
    ctx.font = font(false, 2.2);
    ctx.textAlign = 'right';
    ctx.fillText(c[0]!, mm(box.x) + (QUIET - 1) * unit, dy);
    ctx.textAlign = 'center';
    ctx.fillText(spaced(c.slice(1, 7)), mm(box.x) + (QUIET + 3 + 21) * unit, dy);
    ctx.fillText(spaced(c.slice(7)), mm(box.x) + (QUIET + 3 + 42 + 5 + 21) * unit, dy);
    ctx.textAlign = 'left';
  }
  return { canvas, wordsH };
}

/** Six digits with the screen's little letter-spacing (0.08em), as thin spaces. */
const spaced = (s: string) => s.split('').join('\u200A');

/** A canvas as 8-bit greyscale, Flate-compressed when the browser can (every current one). */
export async function canvasToGrey(canvas: HTMLCanvasElement): Promise<PdfImage> {
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const grey = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < grey.length; i += 4, j++) grey[j] = Math.round(0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!);
  if (typeof CompressionStream === 'undefined') return { width, height, bytes: grey, flate: false };
  const stream = new Blob([grey]).stream().pipeThrough(new CompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return { width, height, bytes, flate: true };
}

/** One label to print, as many times as `copies` says. */
export interface PdfLabel extends LabelWords {
  key: string;
}

/** The whole PDF for these labels on this paper, ready to download, share or print. */
export async function labelsPdf(p: Paper, perSheet: number, labels: readonly PdfLabel[], skip: number, family: string): Promise<Blob> {
  const page = pageSize(p);
  const images: PdfImage[] = [];
  const drawn = new Map<string, { image: number; box: ReturnType<typeof barsBox> }>();
  for (const l of labels) {
    const id = `${l.key}|${l.price ?? ''}`;
    if (drawn.has(id)) continue;
    const { canvas, wordsH } = drawWords(p, l, family);
    images.push(await canvasToGrey(canvas));
    drawn.set(id, { image: images.length - 1, box: barsBox(p, wordsH) });
  }
  const placed = labels.map((l) => {
    const d = drawn.get(`${l.key}|${l.price ?? ''}`)!;
    return { code: l.code, image: d.image, box: d.box };
  });
  return new Blob([writePdf(layoutPages(p, perSheet, placed, skip), images) as BlobPart], { type: 'application/pdf' });
}

/** The pages for labels already drawn (picture index and bars box each): where each goes, and its cut line. Pure. */
export function layoutPages(
  p: Paper,
  perSheet: number,
  labels: ReadonlyArray<{ code: string; image: number; box: ReturnType<typeof barsBox> }>,
  skip: number,
): PdfPage[] {
  const page = pageSize(p);
  const spots = placeLabels(p, perSheet, labels.length, skip);
  const pages: PdfPage[] = [];
  // A strip page is as long as the labels on it; every other paper's page is the paper.
  const heightOf = (index: number) => (p.strip ? stripPageH(p, Math.min(STRIP_PER_PAGE, labels.length - index * STRIP_PER_PAGE)) : page.h);
  labels.forEach((l, i) => {
    const spot = spots[i]!;
    while (pages.length <= spot.page) pages.push({ w: p.strip ? p.w : page.w, h: heightOf(pages.length), ops: '', images: [] });
    const pg = pages[spot.page]!;
    const d = l;
    if (!pg.images.includes(d.image)) pg.images.push(d.image);
    const ops = [imageOps(d.image, spot.x, spot.y, p.w, p.h, pg.h), barsOps(l.code, d.box, spot.x, spot.y, pg.h)];
    if (p.cut) ops.push(cutOps(p, spot.x, spot.y, pg.h));
    // The strip's cut line goes under every label but the page's last.
    if (p.strip && i + 1 < labels.length && spots[i + 1]!.page === spot.page) ops.push(stripCutOps(p, spot.y, pg.h));
    pg.ops += `${ops.join('\n')}\n`;
  });
  return pages;
}
