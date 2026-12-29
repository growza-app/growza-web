import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * QA 2026-12-29 — a points or offers quote that never answered held the tap on "SAVING…", or left the ways of paying shut, for
 * ever. After the till's one limit it says that nothing was saved, and asks again when told to.
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const till = read('../appointments/new/PayFlow.tsx');
const pickup = read('../pos/PosClient.tsx');
const visit = read('../components/NewVisitSheet.tsx');

describe('a quote that never answers', () => {
  it('is too long after the one limit; asked again, it has the whole limit once more', () => {
    const wait = read('use-too-long.ts');
    expect(wait).toMatch(/setTimeout\(\(\) => setLate\(asked\), ANSWER_LIMIT_MS\)/);
    expect(wait).toMatch(/clearTimeout\(timer\)/);
    for (const hook of ['use-reward-quote.ts', 'use-bill-offers.ts']) {
      expect(read(hook), hook).toContain('late: useTooLong(checking ? `${tries}:${key}` : null),');
      expect(read(hook), hook).toMatch(/askAgain: \(\) => (\{\s*setAsSent\(null\);\s*)?setTries\(\(n\) => n \+ 1\)/);
      expect(read(hook), hook).toMatch(/\}, \[[^\]]*, tries\]\);/);
    }
  });

  it('lets the held tap go without a sale; the next tap asks again before it is held', () => {
    expect(till).toMatch(/if \(!heldTap \|\| !quoteLate\) return;\s*setHeldTap\(null\);\s*setSaving\(null\);/);
    const pay = till.slice(till.indexOf('  const pay = async ('), till.indexOf('  /** The save itself, once what is owed is known. */'));
    expect(pay.indexOf('if (quoteLate) askQuoteAgain();')).toBeGreaterThan(0);
    expect(pay.indexOf('if (quoteLate) askQuoteAgain();')).toBeLessThan(pay.indexOf('if (quoting) {'));
  });

  it('at the Queue’s payment, whenever it holds the ways of paying: with a coupon, and on a ₹0 order too', () => {
    expect(pickup).toContain('(token.totalMinor <= 0 && offers.checking) || (couponCode !== null && offers.checking)');
    expect(pickup).toContain('const quoteLate = notRead || pointsLate || ((couponCode !== null || token.totalMinor <= 0 || reworked) && offers.late);');
  });

  it('says nothing was saved — but not of a bill that may be, which was sent before', () => {
    expect(till).toContain("const error = [refusedWords ?? (lostWords ? t(lostWords, { menu: salesMenu }) : quoteLate && t('noQuote')), reason].filter(Boolean).join(' ') || null;");
    expect(till).toMatch(/quoteLate \? \(\s*<button [^>]*onClick=\{askQuoteAgain\}[^>]*>\s*\{t\('askAgain'\)\}/);
    expect(pickup).toMatch(/quoteLate \? \(\s*<button [^>]*onClick=\{askQuoteAgain\}[^>]*>\s*\{tPay\('askAgain'\)\}/);
    expect(pickup.match(/\{errorBox\}/g)).toHaveLength(2);
    // Refused as changed: an earlier version IS saved. Its words outlive `setError(null)`, and "nothing was saved" is never said.
    expect(till).toContain('const refusedWords = refusals[attemptKey];');
    expect(till).toMatch(/if \(refusal\) setRefusals\(\(was\) => \(\{ \.\.\.was, \[attemptKey\]: refusal \}\)\);/);
    expect(visit).toContain("const kept = savedVisit ? { message: payFailed(null) } : (sentBefore.current ?? { message: tPay('noQuote') });");
    expect(visit).toContain("setStage({ step: 'error', client, ...kept });");
    expect(visit).toContain('if (changed) sentBefore.current = { message: changed, changed: true };');
    expect(visit).toContain('else if (noAnswer(error) && !sentBefore.current?.changed) sentBefore.current = { message: nv.saveUnknown };');
    expect(visit).toMatch(/if \(pointsLate\) \{\s*askPointsAgain\(\);[\s\S]{0,320}tPay\('noQuote'\)/);
    for (const [lang, said] of [['en', 'No answer. Nothing was saved. Try again.'], ['hi', 'जवाब नहीं मिला। कुछ सेव नहीं हुआ। फिर कोशिश करें।']] as const) {
      const { payFlow } = JSON.parse(read(`../../../messages/${lang}.json`)) as { payFlow: Record<string, string> };
      expect(payFlow.noQuote).toBe(said);
      expect(payFlow.askAgain).toBeTruthy();
    }
  });
});

describe('"No internet" in the words of the business', () => {
  it('a shop or a salon hears nothing of a queue or tables', () => {
    expect(till).toContain("const notKept = t(hasOrderQueue(areas) ? 'offline.notKept' : 'offline.notKeptShop');");
    for (const lang of ['en', 'hi']) {
      const { payFlow } = JSON.parse(read(`../../../messages/${lang}.json`)) as { payFlow: { offline: Record<string, string> } };
      expect(payFlow.offline.notKeptShop, lang).toBeTruthy();
      expect(payFlow.offline.notKeptShop, lang).not.toMatch(/queue|table|order|कतार|टेबल|ऑर्डर/i);
    }
  });
});
