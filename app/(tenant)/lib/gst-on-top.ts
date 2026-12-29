import { readLocal, writeLocal } from './offline-bills';

/**
 * Jira GRW-797 — does this branch add GST on top of its prices? The server says it with every quote, and it is the business's setting, not
 * the bill's, so the device remembers it: a bill whose own quote is late may be kept at its own prices only where GST is in them.
 */
const keyOf = (branch: string) => `growza.till.gstOnTop.${branch}`;
export const rememberGst = (branch: string, onTop: boolean): void => void writeLocal(keyOf(branch), onTop ? 'yes' : 'no');
/** Null: not known on this device. */
export function gstOnTop(branch: string): boolean | null {
  const said = readLocal(keyOf(branch));
  return said === 'yes' ? true : said === 'no' ? false : null;
}
