import { pushDigit } from '../appointments/new/Keypad';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * QA 2026-12-29 (black box) — seven faults of a bill whose answer was lost, and of the screens beside it. One block each.
 * What a till does with them on the screen is in the release suite (`e2e/verticals/specs/47-a-retried-bill-is-one-sale`).
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const till = read('../appointments/new/PayFlow.tsx');
const pos = read('../pos/PosClient.tsx');
const hook = read('use-reward-quote.ts');
const fn = (name: string, src = till) => {
  const from = src.search(new RegExp(`  const ${name} = (async )?\\(`));
  expect(from, name).toBeGreaterThan(0);
  return src.slice(from, src.indexOf('\n  };', from));
};
const words = (lang: 'en' | 'hi') =>
  (JSON.parse(read(`../../../messages/${lang}.json`)) as { payFlow: { offline: Record<string, string>; noAnswer: string } }).payFlow;

describe('1 — "Paid two ways" after a way was tapped: the bill is never paid whole by the first way', () => {
  it('every "Paid two ways" of the till starts with no way chosen', () => {
    expect(fn('startSplit')).toMatch(/setSelectedMode\(null\);\s*setBadMode\(false\);\s*setSplitting\(true\);/);
    expect(till.match(/className="pf-split-link" onClick=\{startSplit\}/g)).toHaveLength(3);
    expect(till.match(/setSplitting\(true\)/g)).toHaveLength(1);
  });
  it('Complete sale asks how the rest was paid while it is not chosen, or is the first way again', () => {
    expect(fn('completePosSale')).toMatch(/if \(!selectedMode \|\| firstWay\?\.mode === selectedMode\) \{\s*setBadMode\(true\);\s*return;/);
  });
  it('on every payment screen the first way cannot be tapped as the second', () => {
    expect(till).toContain('splitTooBig || firstWay?.mode === mode ||');
    expect(pos).toContain('splitTooBig || firstWay?.mode === m ||');
  });
  it('a held first way never goes on to another bill: Clear all, Hold and Resume let go of it', () => {
    for (const name of ['clearBill', 'holdBill', 'resumeHeldBill', 'nextCustomer']) expect(fn(name), name).toContain('clearSplit();');
  });
});

describe('2 — the payment of a booking has a key, and the list of who is still to pay is read again', () => {
  it('is sent with the bill’s key, so the same payment again is answered as taken', () => {
    const checkout = till.slice(till.indexOf('api.checkout(visit.appointment.id, {'), till.indexOf('appointmentId: r.appointmentId,'));
    expect(checkout).toContain('idempotencyKey: attemptKey,');
  });
  it('a payment that failed has the list read again', () => {
    expect(fn('completePay')).toMatch(/\} catch \(e\) \{\s*setUnpaidRead\(\(n\) => n \+ 1\);/);
    expect(till).toMatch(/<DeskUnpaid [^\n]* readAgain=\{unpaidRead\} \/>/);
    expect(read('../appointments/new/DeskUnpaid.tsx')).toContain('}, [location, timezone, currentTokenId, currentVisitId, readAgain]);');
  });
});

describe('3 — a bill that may be saved is never dropped without a word', () => {
  it('leaving the till, or the page, puts it on Hold with its key and its warning; a bill never sent is not touched here', () => {
    const park = till.slice(till.indexOf('parkLost.current = ('), till.indexOf('\n    };', till.indexOf('parkLost.current = (')));
    expect(park).toMatch(/if \(addingTo \|\| sale \|\| lines\.length === 0 \|\| answeredKey\.current === attemptKey \|\| !\(willHold \|\| sending\)\) return;/);
    expect(park).toContain('if (kept.some((h) => h.key === attemptKey)) return;');
    expect(park).toContain("lost: lostWords ?? (refused ? undefined : visit ? 'noAnswerVisit' : atTable ? 'noAnswerTable' : 'noAnswer')");
    expect(till).toMatch(/window\.addEventListener\('pagehide', park\);\s*return \(\) => \{\s*window\.removeEventListener\('pagehide', park\);\s*park\(\);/);
  });
  it('another branch: held under the branch it was made at, before the bill is emptied', () => {
    expect(till).toMatch(/parkLost\.current\(heldKeyOf\(branchWas\.current\)\);\s*branchWas\.current = location;\s*setLines\(\[\]\);/);
  });
  it('answered after all: it is taken off Hold', () => {
    expect(fn('completePay')).toMatch(/const result = settled;\s*setLost\(null\);\s*answeredKey\.current = attemptKey;\s*dropHeld\(attemptKey\);/);
  });
  it('the Back arrow goes from the ways of paying to the bill, and from the bill leaves it on Hold: it never clears one', () => {
    const leave = fn('leave');
    expect(leave).toMatch(/if \(step === 'how' \|\| step === 'qr'\) \{\s*setStep\('what'\);\s*return;\s*\}/);
    expect(leave).toMatch(/if \(productsOnly && !addingTo && step === 'what' && lines\.length > 0\) holdBill\(\);/);
    expect(leave.indexOf('holdBill()')).toBeLessThan(leave.indexOf('if (backTo)'));
  });
  it('"Back to Home" does not say a bill will be lost that goes on Hold', () => {
    expect(till).toContain('homeRef.current = () => (willHold ? 0 : lines.length);');
  });
  it('Resume with a bill on the till puts that one on Hold, instead of dropping it', () => {
    expect(fn('resumeHeldBill')).toContain('...(lines.length > 0 ? [heldNow()] : []),');
  });
  it('a phone has the strip too, with targets of 44px, and the question before Discard', () => {
    expect(till.match(/\{heldStrip\}/g)).toHaveLength(2);
    expect(till.match(/\{discardDialog\}/g)).toHaveLength(2);
    const css = read('../styles/99-pos.css');
    const phone = css.slice(css.indexOf('/* The held strip on a phone'), css.indexOf('/* ---------- Enterprise Desktop Till Polish'));
    expect(phone).toMatch(/\.pos-held-strip \.pos-bill-action \{[^}]*min-height: 2\.75rem;/);
    expect(phone).toMatch(/\.pos-held-strip kbd \{\s*display: none;/);
  });
});

describe('4 — the paid screen of a bill kept on this device that the server then refused', () => {
  it('is not a paid screen any more: the refusal and its way out, as the till says it', () => {
    const at = till.indexOf('if (keptRefused)');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(till.indexOf('<PaymentDone'));
    const screen = till.slice(at, till.indexOf('<PaymentDone'));
    expect(screen).toContain("t('offline.notSaved', { amount: money(sale.totalMinor) })");
    expect(screen).toContain('{offlineBar}');
    expect(screen).toContain('onClick={nextCustomer}');
    expect(screen).not.toMatch(/ReceiptShare|TillPrintActions|IconCheck/);
    for (const lang of ['en', 'hi'] as const) expect(words(lang).offline.notSaved, lang).toContain('{amount}');
  });
  it('taken off this device there, the till starts a new bill: the paid screen never comes back', () => {
    expect(till).toMatch(/if \(wasRefused\.current && !keptItem && !answered\) nextCustomer\(\);/);
  });
});

describe('5 — a held bill keeps the points choice', () => {
  it('goes with the bill on Hold, and comes back with it', () => {
    expect(fn('heldNow')).toContain('points: holdPoints(sent),');
    expect(fn('resumeHeldBill')).toContain('resumePoints(found.points);');
  });
  it('is asked again against the balance; only a bill already sent goes with the points it was sent with', async () => {
    const { quoteInUse } = await import('./use-reward-quote');
    const quote = (maxRedeemable: number) => ({ maxRedeemable, discountMinor: maxRedeemable * 100 }) as never;
    const fresh = { key: 'manoj:45000', rewards: quote(0) };
    const asSent = { key: 'manoj:45000', rewards: quote(90) };
    expect(quoteInUse('manoj:45000', null, fresh)).toBe(fresh);
    expect(quoteInUse('manoj:45000', asSent, fresh), 'the server may have taken the 90 already').toBe(asSent);
    expect(quoteInUse('manoj:30000', asSent, fresh), 'another total').toBe(fresh);
    expect(quoteInUse(null, asSent, null)).toBeNull();
  });
  it('is one client’s: another client, or a new bill, starts without it', () => {
    expect(hook).toContain('const wanted = clientId !== null && wantedFor === clientId;');
    expect(hook).toMatch(/setWantedFor\(\(was\) => \(was === clientId \? was : null\)\);/);
    expect(hook).toMatch(/askAgain: \(\) => \{\s*setAsSent\(null\);/);
    expect(fn('clearBill')).toContain('askPointsAgain();');
    // The server says these points cannot come off: the balance is asked again, not the old answer sent for ever.
    expect(fn('completePay')).toContain("if (e instanceof ApiError && e.field === 'redeemPoints') askPointsAgain();");
  });
});

describe('6 — the paid screen of a bill kept on this device follows it once it is sent', () => {
  const recordCounterSale = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('./api', () => ({ ApiError: class extends Error { constructor(public status: number, m: string, public code?: string) { super(m); } }, api: { recordCounterSale } }));
    const m = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } });
    recordCounterSale.mockReset();
  });
  afterEach(() => {
    vi.doUnmock('./api');
    vi.unstubAllGlobals();
  });
  const keep = async () => {
    const store = await import('./offline-till');
    store.keepOfflineOrder({ id: 'k1', branch: 'mg', token: 'A05', takenAt: '2026-12-29T10:00:00.000Z', totalMinor: 24_000, body: { idempotencyKey: 'k1', location: 'mg', offline: { deviceKey: 'd', tokenNo: 5, takenAt: '2026-12-29T10:00:00.000Z' } } });
    return store;
  };

  it('the store says which sale a kept bill became', async () => {
    const store = await keep();
    expect(store.answeredAs('k1')).toBeUndefined();
    const done = { appointmentId: 'sale-1', tokenNo: 12, offlineToken: null };
    recordCounterSale.mockResolvedValue(done);
    await store.sendOfflineOrders(['mg']);
    expect(store.answeredAs('k1')).toEqual(done);
  });
  it('and nothing for one that was refused', async () => {
    const store = await keep();
    const { ApiError } = await import('./api');
    recordCounterSale.mockRejectedValue(new (ApiError as unknown as new (s: number, m: string, c: string) => Error)(409, 'Already sent.', 'idempotency_key_in_use'));
    await store.sendOfflineOrders(['mg']);
    expect(store.answeredAs('k1')).toBeUndefined();
  });
  it('the paid screen then shows the bill’s own number, and prints and shares the saved bill, without a second "received"', () => {
    expect(till).toMatch(/billNumberWithin\(answered\.appointmentId, \{ issue: countedShelf \}\)\.then\(/);
    const now = till.slice(till.indexOf('savedAs: ('), till.indexOf('clearSplit();\n      setStep(\'done\');'));
    expect(now).toMatch(/appointmentId: r\.appointmentId,/);
    expect(now).toMatch(/receipt: undefined,\s*savedAs: undefined,/);
    const done = read('../components/PaymentDone.tsx');
    expect(done).toContain('if (said.current) return;');
    expect(done).toMatch(/useEffect\(\(\) => \{\s*setBillNow\(bill\);\s*setKept\(null\);\s*\}, \[bill\]\);/);
  });
});

describe('7 — words', () => {
  it('a restaurant offline reads its own words: Pickup, and no services', () => {
    expect(words('en').offline.notKept).toBe('No internet. Only a paid counter order can be taken offline — Pickup, tables and points need the internet.');
    expect(words('hi').offline.notKept).toContain('पिकअप, टेबल और पॉइंट्स');
    expect(words('hi').offline.notKept).not.toMatch(/कतार|सर्विस/);
  });
  it('a table’s payment names the table, on the paid screen; its receipt has no "Token 0"', () => {
    expect(pos).toContain("(tk.tokenNo > 0 ? nv.token(tk.tokenNo) : tk.tokenLabel)");
    expect(pos).toContain('tokenNo: tokenOnBill(countedShelf, billNo, tk.tokenNo || null),');
  });
});

/* Review and security of the same change, 29 Dec 2026. */
describe('8 — a booking’s bill stays that booking’s, whatever the page reads again', () => {
  const effectAt = (text: string) => till.slice(till.indexOf(text), till.indexOf('\n  }, [', till.indexOf(text)));
  it('the booking is kept from the first read: a refresh that no longer finds it open does not make it a plain sale', () => {
    expect(till).toContain('visit: visitNow,');
    expect(till).toContain('const [visit, setVisit] = useState(visitNow);');
    // Never let go of by itself: only Next customer and Hold (a new bill) empty it, and Resume sets it.
    expect(till.match(/setVisit\(/g)).toHaveLength(4);
    expect(till.match(/setVisit\(undefined\)/g)).toHaveLength(2);
    expect(fn('nextCustomer')).toContain('setVisit(undefined);');
    expect(fn('holdBill')).toContain('setVisit(undefined);');
  });
  it('goes on Hold as that booking’s payment, and comes back as it — with the stylist it was sent with', () => {
    expect(fn('heldNow')).toContain('stylistId, visit,');
    const park = till.slice(till.indexOf('parkLost.current = ('), till.indexOf('\n    };', till.indexOf('parkLost.current = (')));
    expect(park).not.toMatch(/addingTo \|\| visit/);
    expect(park).toContain("visit ? 'noAnswerVisit'");
    // The server had the last word on this payment: it is paid, or not to be paid. Nothing waits.
    expect(till).toContain('(refused && !visit && !token)');
    const resume = fn('resumeHeldBill');
    expect(resume).toContain('setVisit(found.visit);');
    expect(resume).toContain('visitFilled.current = true;');
    expect(resume).toContain('stylistHeld.current = true;');
    expect(effectAt("const last = remembered(STYLIST_KEY);")).toBeTruthy();
    expect(till).toMatch(/if \(stylistHeld\.current\) \{\s*stylistHeld\.current = false;\s*return;/);
  });
  it('while its answer is lost, "not open any more" is not said beside it', () => {
    expect(till).toContain('const bookingGone = visitGone && !lostWords;');
    expect(till.match(/\{bookingGone \? \(/g)).toHaveLength(2);
    expect(till).not.toMatch(/\{visitGone \? \(/);
  });
});

describe('9 — Hold keeps the coupon, and what the offers came to when the bill was sent', () => {
  it('goes with the bill, comes back with it, and is not left for the next one', () => {
    expect(fn('heldNow')).toContain('coupon: couponCode !== null ? { code: couponCode, lost: couponLost } : undefined,');
    expect(fn('heldNow')).toContain('offers: billOffers.hold(sent),');
    const resume = fn('resumeHeldBill');
    expect(resume).toContain('setCouponCode(found.coupon?.code ?? null);');
    expect(resume).toContain('setCouponLost(found.coupon?.lost ?? null);');
    expect(resume).toContain('billOffers.resume(found.offers);');
  });
  it('the answer it was sent with stands for that same bill only, until the till asks again', async () => {
    const offers = read('use-bill-offers.ts');
    expect(offers).toContain('const answer = quoteInUse(key, asSent, given);');
    expect(offers).toMatch(/askAgain: \(\) => \{\s*setAsSent\(null\);/);
    const { quoteInUse } = await import('./use-reward-quote');
    const sent = { key: '0:{"couponCode":"FEST100"}', quote: { dueMinor: 89_900 } };
    const usedUp = { key: '0:{"couponCode":"FEST100"}', quote: { dueMinor: 99_900 } };
    expect(quoteInUse(sent.key, sent, usedUp)).toBe(sent);
    expect(quoteInUse('0:{"couponCode":null}', sent, usedUp)).toBe(usedUp);
  });
  it('points and coupon on one bill: the offers are asked with the points it was sent with from the first moment', () => {
    expect(fn('resumeHeldBill')).toContain('setPointsAsked(found.points?.asSent?.rewards?.discountMinor ?? 0);');
    expect(till).toContain('useEffect(() => setPointsAsked(discountMinor), [discountMinor, pointsAsked]);');
  });
});

describe('10 — "Paid two ways" with more than the bill typed', () => {
  it.each([['the till', till, 't'], ['the open order', pos, 'tPay']] as const)('%s: the keypad stays, and says so', (_where, src, t) => {
    const el = src.slice(src.lastIndexOf('<Keypad', src.indexOf("split.howMuch'")), src.indexOf('/>', src.indexOf("split.howMuch'")));
    expect(el).toContain(`problem={splitOver ? ${t}('split.overBill', { amount: money(splitTyped), due: money(dueMinor) }) : splitZero ? ${t}('split.zero') : null}`);
    const done = el.slice(el.indexOf('onDone={() => {'));
    expect(done.indexOf('if (splitOver || splitZero) return;')).toBeGreaterThan(0);
    expect(done.indexOf('if (splitOver || splitZero) return;')).toBeLessThan(done.indexOf('setSplitKeypad(null);'));
    expect(src).toContain('const splitOver = splitTyped > dueMinor;');
    expect(src).toContain("const splitZero = splitAmount !== '' && splitTyped <= 0;");
  });
  it('the keypad tells a typed 0, and the next digit takes its place; elsewhere a first 0 is dropped as before', () => {
    expect(pushDigit('', '0', 7, true)).toBe('0');
    expect(pushDigit('0', '0', 7, true)).toBe('0');
    expect(pushDigit('0', '5', 7, true)).toBe('5');
    expect(pushDigit('', '0', 7)).toBe('');
    expect(pushDigit('5', '0', 7)).toBe('50');
    for (const src of [till, pos]) expect(src.slice(src.indexOf("split.howMuch'"), src.indexOf('/>', src.indexOf("split.howMuch'")))).toMatch(/\n\s+zero\n/);
  });
  it('exactly the bill: one way, and the wide till waits for Complete sale', () => {
    expect(till).toMatch(/if \(minor === dueMinor\) \{\s*setFirstWay\(null\);[^{}]*if \(productsOnly && wide\) setSelectedMode\(mode\);\s*else void pay\(mode\);\s*return;/);
  });
  it('is read out, and has its words in both languages', () => {
    expect(read('../appointments/new/Keypad.tsx')).toMatch(/\{problem \? \(?\s*<p className="pf-keypad-hint is-problem" role="alert">/);
    for (const lang of ['en', 'hi'] as const) {
      const { split } = words(lang) as unknown as { split: Record<string, string> };
      expect(split.overBill, lang).toContain('{amount}');
      expect(split.overBill, lang).toContain('{due}');
    }
  });
});

describe('11 — signing out leaves nobody’s name on the device', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it('the page that closes after sign-out cannot write a bill back', async () => {
    const kept = new Map<string, string>();
    const store = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    };
    // `Object.keys(sessionStorage)` lists what is kept, as a browser's does.
    vi.stubGlobal('sessionStorage', new Proxy(store, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
    vi.resetModules();
    const { heldBillsKey, saveHeldBills } = await import('./held-bills');
    const { signOut } = await import('./sign-out');
    const key = heldBillsKey('mg-road', '+919800000001');
    const bill = { id: 'a', heldAt: Date.now(), lines: [], client: { name: 'Neha Pillai', phone: '+919811004801' } };
    saveHeldBills(key, [bill]);
    expect(kept.size).toBe(1);
    // The session ends, the page is told to go, and `pagehide` puts the unanswered bill on Hold.
    vi.stubGlobal('fetch', async () => saveHeldBills(key, [bill]));
    vi.stubGlobal('window', { location: { assign: () => saveHeldBills(key, [bill]) }, addEventListener: () => undefined });
    vi.stubGlobal('document', {});
    await signOut();
    expect([...kept.keys()]).toEqual([]);
  });
  it('a bill is parked under a person’s own number, never for anyone', () => {
    const park = till.slice(till.indexOf('parkLost.current = ('), till.indexOf('\n    };', till.indexOf('parkLost.current = (')));
    expect(park).toContain('if (!session?.phone) return;'); // sending, too
  });
});

describe('12 — a held bill that was already saved is not a new sale', () => {
  it('says when it was saved, and to start a new bill, in place of "received"', () => {
    expect(fn('resumeHeldBill')).toContain('resumedKey.current = found.key ?? null;');
    expect(fn('completePay')).toContain('const savedBefore = result.replayed && resumedKey.current === attemptKey;');
    expect(fn('completePay')).toContain("title: t('savedBefore', { time: savedAtWords(result.savedAt) })");
    expect(read('api.ts')).toContain('replayed?: boolean;');
    expect(words('en') as unknown).toMatchObject({ savedBefore: 'This bill was already saved at {time}. For a new customer start a new bill.' });
    expect((words('hi') as unknown as { savedBefore: string }).savedBefore).toContain('{time}');
  });
});

describe('13 — the one-page form pays a booking with a key too', () => {
  const sheet = read('../components/NewVisitSheet.tsx');
  const payFor = sheet.slice(sheet.indexOf('  const payFor = async ('), sheet.indexOf('  const queueIt = async ('));
  it('sends it, so its own payment sent again is answered as taken', () => {
    expect(payFor.slice(payFor.indexOf('api.checkout(first, {'), payFor.indexOf('.rewards ?? null'))).toContain('idempotencyKey: attemptKey,');
  });
  it('and a refusal is a refusal: a payment somebody else took is not shown as this one', () => {
    expect(payFor).not.toContain("=== 'completed'");
    expect(payFor).toContain('payFailed(error instanceof ApiError && !noAnswer(error) ? error.message : null)');
  });
});

/* The second review of the same change, 29 Dec 2026. */
describe('14 — the one-page form, a payment with no answer', () => {
  const sheet = read('../components/NewVisitSheet.tsx');
  const payFor = sheet.slice(sheet.indexOf('  const payFor = async ('), sheet.indexOf('  const queueIt = async ('));
  it('says that it may be saved, until the server has answered; never "did not save"', () => {
    expect(payFor).toContain("payLost.current = lostAfter(payLost.current, { key: attemptKey, words: 'noAnswerVisit' }, error, knownOffline);");
    expect(sheet).toContain('const payFailed = (reason: string | null) => [payLost.current && tPay(payLost.current.words), reason].filter(Boolean).join(\' \') || nv.paymentNotSaved;');
    expect(payFor).toContain('message: payFailed(error instanceof ApiError && !noAnswer(error) ? error.message : null)');
    expect(payFor).toContain('message: payLost.current ? payFailed(null) : nv.amountNotSaved');
    expect(sheet).toContain('const kept = savedVisit ? { message: payFailed(null) } :');
  });
});

describe('15 — the next customer never gets the last one’s coupon', () => {
  it('a new bill has none: Clear all, Hold, Next customer and another branch take it off', () => {
    expect(fn('dropCoupon')).toMatch(/setCouponCode\(null\);\s*setCouponLost\(null\);\s*billOffers\.resume\(\);/);
    for (const name of ['clearBill', 'holdBill', 'nextCustomer']) expect(fn(name), name).toContain('dropCoupon();');
    // Nor the customer; a token's, a booking's and a table's guest stays.
    expect(fn('clearBill')).toContain("if (!token && !visit && !atTable) setClient({ kind: 'none' });");
    const from = till.indexOf('parkLost.current(heldKeyOf(branchWas.current));');
    expect(till.slice(from, till.indexOf('}, [location, token]);', from))).toContain('dropCoupon();');
  });
});

describe('16 — a token’s bill stays that token’s', () => {
  it('is kept as a booking is: by the page read again, and on Hold', () => {
    expect(till).toContain('const [token, setToken] = useState(tokenNow);');
    expect(till.match(/setToken\(/g)).toHaveLength(4);
    for (const name of ['nextCustomer', 'holdBill']) expect(fn(name), name).toContain('setToken(undefined);');
    expect(fn('heldNow')).toContain('visit, token,');
    expect(fn('resumeHeldBill')).toContain('setToken(found.token);');
    expect(fn('resumeHeldBill')).toContain('if (found.token) tokenFilled.current = true;');
    expect(till).toContain('const waitingGone = tokenGone && !lostWords;');
    expect(till.match(/\{waitingGone \? \(/g)).toHaveLength(2);
  });
  it('"already served" is the server’s last word: the warning goes, and a new bill is offered', async () => {
    const { ApiError } = await import('./api');
    const { hasLastWord, lostAfter } = await import('./offline-till');
    const sent = { key: 'k', words: 'noAnswer' } as const;
    for (const code of ['already_served', 'already_settled', 'idempotency_key_in_use']) {
      expect(hasLastWord(new ApiError(409, 'no', code)), code).toBe(true);
      expect(lostAfter(sent, sent, new ApiError(409, 'no', code), false), code).toBeNull();
    }
    expect(hasLastWord(new ApiError(400, 'no', 'invalid_request'))).toBe(false);
    expect(fn('completePay')).toContain('const refusal = hasLastWord(e) ? (changedWords(e, t, salesMenu) ?? e.message) : null;');
  });
});

describe('17 — a booking’s payment back from Hold says when it was taken', () => {
  it('by the time the server gives, not the time it was booked for', () => {
    expect(read('api.ts')).toContain('postInTime<CheckoutResponse & { replayed?: boolean; paidAt?: string }>');
    expect(till).toContain('replayed: r.replayed === true,');
    expect(till).toContain('savedAt: r.paidAt ?? visit.appointment.startAt,');
    expect(fn('completePay')).toContain('savedAtWords(result.savedAt)');
  });
});

describe('18 — a busy server is not "no internet"', () => {
  it('its bill stays on the till as one with no answer; a proxy’s 503 is still taken offline', async () => {
    const { ApiError } = await import('./api');
    const { neverArrived, noAnswer } = await import('./offline-till');
    const busy = new ApiError(503, 'The system is busy. Wait a moment and try again.', 'busy');
    expect(neverArrived(busy)).toBe(false);
    expect(noAnswer(busy)).toBe(true);
    expect(neverArrived(new ApiError(503, 'down'))).toBe(true);
  });
});

describe('19 — a login with no phone', () => {
  it('is asked before Back to Home drops a bill that will not be held', () => {
    expect(till).toContain('const willHold = Boolean(session?.phone && heldKey) && Boolean(lostWords || (refused && !visit && !token));');
    expect(till).toContain('homeRef.current = () => (willHold ? 0 : lines.length);');
  });
});

// Release run 2026-12-29, 1440px — "Clear" on the keypad of "Paid two ways" put the stumps on the bill: the bill's panel is sticky,
// so what opens inside it lies under the product tiles (their drawings and counts are lifted, z-index 1 and 2).
describe('20 — what opens over the wide till is over the product tiles too', () => {
  const till = readFileSync(resolve(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
  it('the keypad and the questions are drawn after the panel, not in it', () => {
    const from = till.indexOf('className="pf-wide-right"');
    const panelEnd = till.indexOf('</aside>', from);
    const panel = till.slice(from, panelEnd);
    const after = till.slice(panelEnd, till.indexOf('{discountSheet}', panelEnd));
    for (const over of ['{splitKeypadEl}', '{dialog}', '{discardDialog}']) {
      expect(panel).not.toContain(over);
      expect(after).toContain(over);
    }
  });
});
