/**
 * Owner, 2026-12-26 — "the thank-you message we send on WhatsApp after billing should carry our Instagram and Facebook
 * links, and a note of our own". The two links and the note live in Settings (the business's, or a branch's own), and
 * every till adds them to the thank-you it builds. A copy of the API's `src/platform/social-links.ts`: Settings checks a
 * link before saving with the same rule the API refuses it by, and the bill prints only a link that still passes it.
 *
 * An owner may paste the whole link, type it without `https://`, or (Instagram) just the @name: each is stored as one
 * plain `https://` link to that site, so the message never carries something WhatsApp will not open.
 */

export const SOCIAL_LINK_MAX = 300;
export const THANK_YOU_NOTE_MAX = 200;
/** The note is a line or two, not a letter: more blank lines than this are folded. */
const NOTE_MAX_LINES = 4;

export type SocialSite = 'instagram' | 'facebook';

const HOSTS: Record<SocialSite, RegExp> = {
  instagram: /^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)$/i,
  facebook: /^(?:www\.|m\.|web\.)?(?:facebook\.com|fb\.com|fb\.me)$/i,
};
const INSTAGRAM_NAME = /^@?([A-Za-z0-9._]{1,30})$/;

/**
 * The link to store, '' to clear it, or null when it is not a link to that site. Never throws.
 * `@striker.sports` → `https://www.instagram.com/striker.sports/`; `facebook.com/StrikerSports` → `https://facebook.com/StrikerSports`.
 */
export function cleanSocialLink(site: SocialSite, raw: string): string | null {
  const typed = raw.trim();
  if (typed === '') return '';
  if (site === 'instagram') {
    const name = INSTAGRAM_NAME.exec(typed)?.[1];
    // A bare word with a dot could be a site ("instagram.com"), so only a name with no host-looking ending is a name.
    if (name && !/\.(com|am|in|me)$/i.test(name)) return `https://www.instagram.com/${name}/`;
  }
  const withScheme = /^https?:\/\//i.test(typed) ? typed.replace(/^http:\/\//i, 'https://') : `https://${typed}`;
  if (/\s/.test(withScheme) || withScheme.length > SOCIAL_LINK_MAX) return null;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !HOSTS[site].test(url.hostname) || url.username || url.password) return null;
  // The site's home page alone is not the business's page.
  if (url.pathname.replace(/\/+$/, '') === '' && !url.search) return null;
  return url.toString();
}

/** Where the thank-you's links and note come from: one branch as `/me` sends it (its own, else the business's). */
export interface ThankYouSource {
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  thankYouNote?: string | null;
}

/** The three fields a bill takes, from the first of these that has each — the till's branch, then the session's copy of it. */
export function thankYouFrom(...from: Array<ThankYouSource | null | undefined>): Required<ThankYouSource> {
  const first = (k: keyof ThankYouSource) => from.find((b) => b?.[k])?.[k] ?? null;
  return { instagramUrl: first('instagramUrl'), facebookUrl: first('facebookUrl'), thankYouNote: first('thankYouNote') };
}

/** The note as stored: trimmed, each line trimmed, runs of blank lines folded, at most four lines. '' clears it. */
export function cleanThankYouNote(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim());
  const kept: string[] = [];
  for (const l of lines) {
    if (l === '' && (kept.length === 0 || kept[kept.length - 1] === '')) continue;
    kept.push(l);
  }
  while (kept[kept.length - 1] === '') kept.pop();
  return kept.slice(0, NOTE_MAX_LINES).join('\n');
}
