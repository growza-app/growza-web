import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heldBillsKey, loadHeldBills, saveHeldBills } from './held-bills';

/**
 * Review 2026-12-29 — which key the till sends a bill under. The same key says "the same bill": the server answers it with the
 * sale it saved, and refuses a changed one.
 *
 * - A new bill has a new key: "Clear all", another branch, the next customer after a sale. "Clear all"
 *   used to keep it, and every later bill on that till was refused.
 * - A bill being edited keeps its key, also when its last line is taken off and something is added again.
 * - Hold takes the key along and leaves the till a new one; Resume brings it back. Back out of the bill is Hold (lost-bill.test).
 * - Never while a send is on its way.
 *
 * Pinned in the source, like the other till rules.
 */
describe('the key a bill is sent under', () => {
  const src = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
  const fn = (name: string) => {
    const from = src.search(new RegExp(`  const ${name} = (async )?\\(`));
    expect(from, name).toBeGreaterThan(0);
    return src.slice(from, src.indexOf('\n  };', from));
  };
  const NEW = 'setAttemptKey(newAttemptKey());';

  it('a new bill has a new key: Clear all, the next customer; Back out of the bill puts it on Hold with its own', () => {
    expect(fn('clearBill')).toContain(NEW);
    expect(fn('nextCustomer')).toContain(NEW);
    expect(fn('leave')).toMatch(/step === 'what' && lines\.length > 0 && holdBill\(\) === 'full'\) return;/);
  });

  it('another branch: a new key, once no send is on its way', () => {
    expect(src).toMatch(/if \(token \|\| saving !== null \|\| keyBranch\.current === location\) return;\s*keyBranch\.current = location;\s*setAttemptKey\(newAttemptKey\(\)\);\s*\}, \[location, token, saving\]\);/);
  });

  it('editing the bill keeps it, the last line taken off included: nothing else in the till touches the key', () => {
    for (const name of ['oneLess', 'clearLine', 'completePay', 'pay']) expect(fn(name), name).not.toContain('setAttemptKey');
    // Clear all, the next customer, another branch, Hold, Resume.
    expect(src.match(/setAttemptKey\(/g)).toHaveLength(5);
  });

  it('Hold keeps the key with the bill and gives the till a new one; Resume puts it back, or a new one for a bill held before keys were kept', () => {
    expect(fn('heldNow')).toContain('key: attemptKey, lost: lostWords, refused: refusedWords, tab: orderTab, table: atTable, guests');
    expect(fn('holdBill')).toContain('setHeldBills((prev) => [heldNow(), ...prev]);');
    expect(fn('holdBill')).toContain(NEW);
    expect(fn('resumeHeldBill')).toContain('setAttemptKey(found.key ?? newAttemptKey());');
  });

  it('the key is kept with the held bill across a reload', () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
    const at = heldBillsKey('branch-1', null);
    saveHeldBills(at, [{ id: 'a', heldAt: 1, lines: [], key: 'key-9' }], s);
    expect(loadHeldBills<{ id: string; key?: string }>(at, 2, s)[0]!.key).toBe('key-9');
  });

  it('a table order comes back to its table, a takeaway as a takeaway: under its key, anything else is refused', () => {
    expect(fn('resumeHeldBill')).toContain('setOrderTab(found.tab);');
    expect(fn('resumeHeldBill')).toContain('setAtTable(found.table ?? null);');
  });

  it('no Clear all, Hold, Resume or Back out of the bill while a send is on its way; Clear all takes the refusal off the screen', () => {
    for (const name of ['clearBill', 'holdBill', 'resumeHeldBill']) expect(fn(name), name).toMatch(/if \(saving[^\n]*\) return( 'no')?;/);
    expect(fn('leave').indexOf('if (saving && productsOnly && lines.length > 0) return;')).toBeGreaterThan(0);
    expect(fn('leave').indexOf('if (saving && productsOnly && lines.length > 0) return;')).toBeLessThan(fn('leave').indexOf('holdBill()'));
    for (const button of ['pos-bill-hold', 'pos-bill-clear', 'pos-bill-resume']) expect(src, button).toMatch(new RegExp(`${button}" onClick=\\{[^\\n]*\\} disabled=\\{saving !== null\\}>`));
    expect(fn('clearBill')).toContain('setError(null);');
  });

  it('those words stay while the till has that key, before any new reason; they go with a sale or a new key, and with the bill on Hold and back', () => {
    expect(src).toContain('const lostWords = lost?.key === attemptKey ? lost.words : undefined;');
    expect(src).toContain("const error = [refusedWords ?? (lostWords ? t(lostWords, { menu: salesMenu }) : quoteLate && noQuote), reason].filter(Boolean).join(' ') || null;");
    expect(fn('completePay')).toMatch(/const result = settled;\s*setLost\(null\);/);
    // "Not saved" would contradict them.
    expect(fn('completePay')).toContain('if (e instanceof LargeAmountDeclined) setError(lostWords || refused ? null : nv.amountNotSaved);');
    expect(fn('heldNow')).toContain('lost: lostWords');
    expect(fn('resumeHeldBill')).toContain('setLost(found.key && found.lost ? { key: found.key, words: found.lost } : null);');
    // Words only: the key never asks.
    expect(src.match(/setAttemptKey\([^\n]*lost/)).toBeNull();
  });

  it('a send with no answer says the bill may be saved, or a table’s order sent; "No internet" only when the till knew it before', () => {
    expect(fn('completePay')).toMatch(/const knownOffline = typeof navigator !== 'undefined' && navigator\.onLine === false;[\s\S]*try \{/);
    expect(fn('completePay')).toContain("knownOffline && e instanceof TypeError ? notKept : e instanceof ApiError && !noAnswer(e) && !refusal ? e.message : null");
    expect(fn('completePay')).toContain("lostAfter(was, { key: attemptKey, words: visit ? 'noAnswerVisit' : atTable ? 'noAnswerTable' : 'noAnswer' }, e, knownOffline)");
    for (const lang of ['en', 'hi']) {
      const { payFlow } = JSON.parse(readFileSync(resolve(__dirname, `../../../messages/${lang}.json`), 'utf8')) as { payFlow: Record<string, string> };
      expect(payFlow.noAnswer).toMatch(lang === 'en' ? /may already be saved\. Send it again as it is, or look in \{menu\} before you clear it\.$/ : /\{menu\}/);
      expect(payFlow.noAnswerTable).toMatch(lang === 'en' ? /may already be sent\. Send it again as it is, or look at the table's bill before you clear it\.$/ : /टेबल का बिल/);
    }
  });

  /*
   * QA 2026-12-29 — "clear this bill" was said where nothing cleared it (the phone's till, a salon's), and a bill emptied with
   * minus and filled again was refused until the page was reloaded.
   */
  it('beside the refusal, wherever it is drawn, one button starts a new bill; a booking’s opens today’s bookings', () => {
    expect(src.match(/className="pf-error"[^>]*>\s*\{error\}/)).toBeNull();
    expect(src.match(/\{errorBox\((true)?\)\}/g)).toHaveLength(4);
    expect(src).toContain('const refused = refusedWords !== undefined;');
    expect(fn('completePay')).toMatch(/hasLastWord\(e\) \? \(changedWords\(e, t, salesMenu\) \?\? e\.message\) : null;/);
    const box = src.slice(src.indexOf('  const errorBox = '), src.indexOf('\n    ) : null;', src.indexOf('  const errorBox = ')));
    expect(box).toMatch(/visit \? \(\s*refused \|\| lostWords \? \(\s*<Link href="\/appointments"/);
    expect(box).toMatch(/: refused \? \(\s*<button [^>]*onClick=\{nextCustomer\} disabled=\{saving !== null\}>\s*\{t\('clearAndNew'\)\}/);
  });

  it('the one-page form has it too', () => {
    const sheet = readFileSync(resolve(__dirname, '../components/NewVisitSheet.tsx'), 'utf8');
    expect(sheet.match(/role="alert" className="wi-error">\s*\{stage\.message\}/g)).toHaveLength(1);
    expect(sheet).toMatch(/stage\.changed && onAnother \? \(\s*<button [^>]*onClick=\{onAnother\}>\s*\{tPay\('clearAndNew'\)\}/);
  });

  it('a held bill whose answer was lost says so, and Discard says it again and asks', () => {
    expect(src).toContain("{heldAs(heldBills[0]) ? <span className=\"pos-held-lost\">{t(heldAs(heldBills[0]) === 'noAnswerTable' ? 'desk.heldSent' : 'desk.heldSaved')}</span> : null}");
    expect(fn('discardHeldBill')).toMatch(/if \(!sure && heldAs\(heldBills\.find\(\(h\) => h\.id === id\)\)\) \{\s*setDiscarding\(id\);\s*return;/);
    expect(src).toMatch(/heldAs\(heldBills\.find\(\(h\) => h\.id === discarding\)\) === 'noAnswerTable' \? 'desk\.heldDiscardTable' : 'desk\.heldDiscardBody', \{ menu: salesMenu \}\)\}/);
  });

  it('a refused bill on Hold keeps its refusal, and is marked and asked about like a lost one; an older held bill has neither', () => {
    expect(src).toContain("h?.lost ?? (h?.refused ? (h.table ? 'noAnswerTable' : 'noAnswer') : undefined)");
    expect(fn('resumeHeldBill')).toMatch(/const \{ key, refused: said \} = found;\s*if \(key && said\) setRefusals\(\(was\) => \(\{ \.\.\.was, \[key\]: said \}\)\);/);
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
    const at = heldBillsKey('branch-1', null);
    saveHeldBills(at, [{ id: 'a', heldAt: 1, lines: [], key: 'key-9', refused: 'Already sent.' }], s);
    expect(loadHeldBills<{ id: string; refused?: string }>(at, 2, s)[0]!.refused, 'the till opened again').toBe('Already sent.');
  });

  it('"No internet" goes when the till is online again', () => {
    expect(src).toMatch(/if \(online\) setError\(\(was\) => \(was === notKept \? null : was\)\);/);
  });

  it('only a kitchen’s order kept on this device has a kitchen slip, and only there can one be printed again', () => {
    // Jira GRW-808 — one slip per station, from `kitchenSlipsFor`, which makes none where there is no kitchen.
    expect(fn('completePay')).toMatch(/const kitchenLinesFor = async \([^)]*\) => \{\s*if \(!hasOrderQueue\(areas\)\) return null;/);
    expect(fn('completePay')).toMatch(/const kitchenSlipsFor = async \([\s\S]*?\): Promise<OfflineSlipJob\[\]> => \{\s*const cut = await kitchenLinesFor\(branch, refs\);\s*if \(!cut\) return \[\];/);
    expect(fn('completePay')).toContain('const slipJobs = await kitchenSlipsFor(tillAt, offlineToken, takenAt,');
    expect(src).toMatch(/<OfflineTillBar [^\n]*\{\.\.\.\(hasOrderQueue\(areas\) \? \{ onReprint: /);
  });

  it('the bill’s number, asked after the sale is saved, does not hold the till for ever', () => {
    // Jira GRW-801 (AC-2) — with the GST the prices hold, from the same one question.
    expect(fn('completePay')).toContain('await billFactsWithin(result.appointmentId, { issue: countedShelf }, ANSWER_LIMIT_MS)');
  });
});
