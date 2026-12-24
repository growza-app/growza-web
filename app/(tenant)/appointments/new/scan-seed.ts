/**
 * Blind QA and code review, 25 Dec 2026 — what a scan puts in the till's search box.
 *
 * A missed scan puts its code there (to be edited into a name); a good scan after it empties the box again, but only if
 * the box still holds that code — a search the cashier typed since is theirs. Each seed is applied once, so a grid drawn
 * afresh (a tablet turned) does not bring back a search that was cleared. Plain functions; the grid and the till call them.
 */
export interface SearchSeed {
  text: string;
  /** Unique for the tab's life: the till is mounted afresh for every bill, so a per-bill count would repeat. */
  n: number;
  /** Apply only while the box holds exactly this (the code a miss put there). */
  onlyIf?: string;
}

let lastN = 0;
/** A number no seed in this tab has had. */
export const nextSeedN = (): number => ++lastN;

/** What one scan call does to the seed: a miss seeds its code; a good scan with no miss beside it clears a seeded code. */
export function seedAfterScans(prev: SearchSeed | null, miss: string | null, landed: boolean, n: number): SearchSeed | null {
  if (miss !== null) return { text: miss, n };
  if (landed && prev && prev.text !== '') return { text: '', n, onlyIf: prev.text };
  return prev;
}

/** The box after a seed arrives: its new text, or null to leave it as it is; and the seed now counted as applied. */
export function applySeed(seed: SearchSeed | null, applied: number, term: string): { term: string | null; applied: number } {
  if (!seed || seed.n === applied) return { term: null, applied };
  if (seed.onlyIf !== undefined && term !== seed.onlyIf) return { term: null, applied: seed.n };
  return { term: seed.text, applied: seed.n };
}
