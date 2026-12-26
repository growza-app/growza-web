import { describe, expect, it } from 'vitest';
import { formatStructuredWhatsappText, parseReceiptCard, receiptRows, rowsToText, type ReceiptCopy, type ReceiptInput } from './receipt-text';
import { cleanSocialLink, cleanThankYouNote, thankYouFrom } from './social-links';

/**
 * Owner, 2026-12-26 — "the thank-you we send on WhatsApp after billing should carry our Instagram and Facebook links,
 * and a note of our own". The till builds that message; these pin what it now says.
 */
const copy: ReceiptCopy = {
  title: 'Payment receipt',
  thanks: 'Thank you for visiting us today.',
  services: 'Services',
  token: (n) => `Token ${n}`,
  stylist: (name) => `Stylist: ${name}`,
  packageName: (title) => `${title} (package)`,
  separately: (was, saved) => `Separately ${was} · You save ${saved}`,
  total: (amount) => `Total paid: ${amount}`,
  saved: (amount) => `You saved ${amount} with the package`,
  paidBy: (mode) => `Paid by ${mode}`,
  seeYou: 'See you again soon!',
  reviewPrompt: 'Leave us a Google review:',
  followUs: 'Follow us:',
};
const money = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;
const bill = (more: Partial<ReceiptInput> = {}): ReceiptInput => ({
  businessName: 'Striker Sports House',
  branchName: 'Sector 17',
  when: '26 Dec 2026, 7:03 pm',
  tokenNo: null,
  stylist: null,
  singles: [],
  products: [{ name: 'SS Batting Pads', amountMinor: 149_900 }],
  pkg: null,
  totalMinor: 149_900,
  paidBy: 'UPI',
  ...more,
});
const text = (more: Partial<ReceiptInput> = {}, c: ReceiptCopy = copy) => formatStructuredWhatsappText(receiptRows(bill(more), c, money));

describe('the WhatsApp bill with the business’s pages and note', () => {
  it('ends with "Follow us:" and both links, after the review link', () => {
    const t = text({
      googleReviewUrl: 'https://g.page/r/striker/review',
      instagramUrl: 'https://www.instagram.com/striker.sports/',
      facebookUrl: 'https://facebook.com/StrikerSports',
    });
    expect(t.endsWith(['', '⭐ Leave us a Google review:', 'https://g.page/r/striker/review', '', '📲 Follow us:', 'Instagram: https://www.instagram.com/striker.sports/', 'Facebook: https://facebook.com/StrikerSports'].join('\n'))).toBe(true);
    // The review link is still read as the review link, not as a page.
    const card = parseReceiptCard(receiptRows(bill({ googleReviewUrl: 'https://g.page/r/striker/review', instagramUrl: 'https://www.instagram.com/striker.sports/' }), copy, money));
    expect(card.googleReviewUrl).toBe('https://g.page/r/striker/review');
    expect(card.socials).toEqual([{ site: 'Instagram', url: 'https://www.instagram.com/striker.sports/' }]);
  });

  it('one page alone is listed alone; none leaves the bill as it was', () => {
    expect(text({ facebookUrl: 'https://facebook.com/StrikerSports' })).toMatch(/📲 Follow us:\nFacebook: https:\/\/facebook\.com\/StrikerSports$/);
    const plain = text();
    expect(plain).not.toContain('Follow us');
    expect(plain).toContain('🙏 Thank you for visiting us today. See you again soon!');
    expect(text({ instagramUrl: null, facebookUrl: '', thankYouNote: '   ' })).toBe(plain);
  });

  it('the note takes the place of the standard thanks, line breaks kept, and "See you again soon!" goes', () => {
    const t = text({ thankYouNote: 'Thank you for shopping at Striker!\nShow this message for 10% off your next bat.' });
    expect(t).toContain('🙏 Thank you for shopping at Striker!\nShow this message for 10% off your next bat.');
    expect(t).not.toContain('Thank you for visiting us today.');
    expect(t).not.toContain('See you again soon!');
    // The bill's own lines are untouched: the total and the way it was paid.
    expect(t).toContain('₹1,499');
    expect(t).toContain('UPI');
    const card = parseReceiptCard(receiptRows(bill({ thankYouNote: 'Thanks, team Striker' }), copy, money));
    expect([card.thanks, card.seeYou]).toEqual(['Thanks, team Striker', '']);
  });

  it('the note, a return line and the pages together, in that order', () => {
    const t = text({ thankYouNote: 'Thanks, team Striker', returnLine: 'Exchange within 7 days with this bill', instagramUrl: '@striker.sports' });
    const at = (s: string) => t.indexOf(s);
    expect(at('↩️ Exchange within 7 days')).toBeGreaterThan(-1);
    expect(at('↩️ Exchange within 7 days')).toBeLessThan(at('🙏 Thanks, team Striker'));
    expect(at('🙏 Thanks, team Striker')).toBeLessThan(at('📲 Follow us:'));
    expect(t).toContain('Instagram: https://www.instagram.com/striker.sports/');
  });

  it('a value stored before the check, or not a link to that site, is left off rather than sent', () => {
    const t = text({ instagramUrl: 'javascript:alert(1)', facebookUrl: 'https://evil.example/facebook.com' });
    expect(t).not.toContain('Follow us');
    expect(t).not.toContain('javascript');
    expect(t).not.toContain('evil.example');
  });

  it('a note longer than four lines or 200 letters is cut as Settings would have cut it', () => {
    const t = text({ thankYouNote: `${'क'.repeat(250)}\n2\n3\n4\n5` });
    const closing = t.split('🙏 ')[1]!.split('\n\n')[0]!;
    expect(closing.length).toBeLessThanOrEqual(200);
    expect(closing).not.toContain('5');
  });

  it('in Hindi: the heading is the Hindi one, the site names stay as written', () => {
    const t = text({ instagramUrl: '@striker.sports', thankYouNote: 'धन्यवाद! फिर आइए।' }, { ...copy, followUs: 'हमें फ़ॉलो करें:' });
    expect(t).toContain('🙏 धन्यवाद! फिर आइए।');
    expect(t).toContain('📲 हमें फ़ॉलो करें:\nInstagram: https://www.instagram.com/striker.sports/');
  });

  it('a bill with no items (the plain text path) still carries the note and the pages', () => {
    const rows = receiptRows(bill({ products: [], totalMinor: 0, thankYouNote: 'Thanks, team Striker', facebookUrl: 'https://facebook.com/StrikerSports' }), copy, money);
    const t = rowsToText(rows);
    expect(t).toContain('Thanks, team Striker');
    expect(t).toContain('Facebook: https://facebook.com/StrikerSports');
  });
});

describe('thankYouFrom', () => {
  it('takes each field from the first branch copy that has it', () => {
    expect(thankYouFrom({ instagramUrl: 'https://instagram.com/a', thankYouNote: '' }, { facebookUrl: 'https://facebook.com/b', thankYouNote: 'Hi' }, null)).toEqual({
      instagramUrl: 'https://instagram.com/a',
      facebookUrl: 'https://facebook.com/b',
      thankYouNote: 'Hi',
    });
    expect(thankYouFrom(undefined)).toEqual({ instagramUrl: null, facebookUrl: null, thankYouNote: null });
  });
});

describe('the link rule, the same cases as the API’s test/platform/social-links.test.ts', () => {
  it.each([
    ['instagram', '@striker.sports', 'https://www.instagram.com/striker.sports/'],
    ['instagram', 'instagram.com', null],
    ['facebook', 'facebook.com/StrikerSports', 'https://facebook.com/StrikerSports'],
    ['facebook', 'https://facebook.com.evil.example/x', null],
    ['facebook', '', ''],
  ] as const)('%s %j → %j', (site, raw, out) => expect(cleanSocialLink(site, raw)).toBe(out));
  it('the note: lines trimmed, blank runs folded, four lines at most', () => {
    expect(cleanThankYouNote(' a \n\n\n b \nc\nd\ne')).toBe('a\n\nb\nc');
  });
});
