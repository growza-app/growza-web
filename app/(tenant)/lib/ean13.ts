/**
 * Owner, 2026-11-29 — a sports shop prints barcode labels for its shelf. EAN-13 drawn by hand (no library: the dashboard
 * has none, by decision), from the GS1 tables: a start guard, six left digits in L or G code (the first digit picks which,
 * it is not drawn as bars), a centre guard, six right digits in R code, an end guard — 95 modules.
 *
 * Every code Growza makes is EAN-13 (prefix 29, for use inside the shop); most makers' barcodes on branded goods are too.
 * A 12-digit UPC-A is the same code with a leading 0. Anything else (an SKU-like code with letters) is not an EAN and
 * is not drawn: the label screen says so and offers to make a code.
 */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
/** Which of the six left digits are in G code, by the first digit. */
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** The check digit of twelve digits: odd places ×1, even places ×3, the step up to the next ten. */
export function checkDigit(twelve: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(twelve[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** The code as a valid EAN-13, or null: 13 digits with the right check digit, or a 12-digit UPC-A (a leading 0 added). */
export function asEan13(code: string | null | undefined): string | null {
  const c = (code ?? '').trim();
  const thirteen = /^\d{12}$/.test(c) ? `0${c}` : c;
  if (!/^\d{13}$/.test(thirteen)) return null;
  return checkDigit(thirteen.slice(0, 12)) === Number(thirteen[12]) ? thirteen : null;
}

/** The 95 modules of a valid EAN-13, as '1' (bar) and '0' (space). Throws on anything `asEan13` refuses. */
export function ean13Modules(code: string): string {
  const c = asEan13(code);
  if (!c) throw new Error('not an EAN-13');
  const parity = PARITY[Number(c[0])]!;
  let out = '101';
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[Number(c[i])]!;
  out += '01010';
  for (let i = 7; i <= 12; i++) out += R[Number(c[i])]!;
  return `${out}101`;
}

/** The bars as runs: [start module, width] for each black bar, so a drawing has as few rectangles as there are bars. */
export function ean13Bars(code: string): Array<[number, number]> {
  const m = ean13Modules(code);
  const bars: Array<[number, number]> = [];
  for (let i = 0; i < m.length; i++) {
    if (m[i] !== '1') continue;
    let w = 1;
    while (m[i + w] === '1') w++;
    bars.push([i, w]);
    i += w - 1;
  }
  return bars;
}

/** The guard bars (start, centre, end) run longer than the digits' bars, as on every printed EAN-13. */
export const isGuardModule = (i: number): boolean => i < 3 || (i >= 45 && i < 50) || i >= 92;
