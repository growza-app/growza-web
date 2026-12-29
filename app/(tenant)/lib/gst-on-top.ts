import { readLocal, writeLocal } from './offline-bills';

/**
 * Jira GRW-797 — does this branch add GST on top of its prices? The server says it in `/me` and with every quote, and it is the business's
 * setting, not the bill's, so the device remembers what it heard last, for when there is no internet too: a bill whose own quote is late may be kept at its own prices only where GST is in them.
 */
const keyOf = (branch: string) => `growza.till.gstOnTop.${branch}`;
export const rememberGst = (branch: string, onTop: boolean): void => void writeLocal(keyOf(branch), onTop ? 'yes' : 'no');
/** From `/me`; an older API does not say it. */
export const rememberGstOf = (branches?: ReadonlyArray<{ id: string; taxOnTop?: boolean }>): void =>
  branches?.forEach((b) => b.taxOnTop !== undefined && rememberGst(b.id, b.taxOnTop));
/** Null: not known on this device. */
export function gstOnTop(branch: string): boolean | null {
  const said = readLocal(keyOf(branch));
  return said === 'yes' ? true : said === 'no' ? false : null;
}
