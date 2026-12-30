import { api } from './api';
import { hasCopy, photosToGet, savePhotos } from './till-copy';

/** Jira GRW-800 (FR-8) — the photos a till has drawn, got small and kept, a few at a time and after the drawing: never in the way of a bill. */
const SETTLE_MS = 4_000;
const BETWEEN_MS = 1_500;
const AT_ONCE = 20;

let branch: string | null = null;
let seen = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** The till that is open in this tab; none: what other screens draw is not kept. */
export function photosOf(till: string | null): void {
  if (till !== branch) seen = new Map();
  branch = till;
}
export function photoSeen(id: string, url: string): void {
  if (!branch || !/^https?:|^\//.test(url)) return;
  seen.set(id, url);
  timer ??= setTimeout(() => void get(), SETTLE_MS);
}
async function get(): Promise<void> {
  const [at, wanted] = [branch, seen];
  seen = new Map();
  try {
    if (!at || !hasCopy() || navigator.onLine === false) return;
    const ids = await photosToGet(wanted);
    for (let i = 0; i < ids.length && branch === at; i += AT_ONCE) {
      const { photos } = await api.tillPhotos(at, ids.slice(i, i + AT_ONCE));
      await savePhotos(photos, wanted);
      await new Promise((r) => setTimeout(r, BETWEEN_MS));
    }
  } catch {
    // No photo is a name and a price, as before.
  } finally {
    timer = undefined;
    if (seen.size > 0) timer = setTimeout(() => void get(), SETTLE_MS);
  }
}
