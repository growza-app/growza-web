import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api';
import { hasLastWord } from '../../lib/offline-till';
import { changedWords } from '../../lib/sent-again';

/**
 * Jira GRW-796 (AC-2, FR-3) — a bill the device could not keep stays open and is never shown as done. The store's own answer is in
 * offline-bills.test; here is what the till does with it. Pinned in the source, like the other till rules.
 */
describe('the till and the device’s answer', () => {
  const src = readFileSync(resolve(__dirname, 'PayFlow.tsx'), 'utf8');
  const save = src.slice(src.indexOf('  const completePay = async ('), src.indexOf('  // … and is let go when the quote takes too long'));

  it('waits for the answer, both when it knows there is no internet and when the send did not arrive', () => {
    expect(save).toContain('const kept = tillAt && letter && (knownOffline || unquoted) ? await guard((confirmed) => keepOffline(confirmed)) : null;');
    expect(save).toContain('const held = neverArrived(e) ? await guard((confirmed) => keepOffline(confirmed)) : null;');
  });

  it('not kept: it throws, so the bill is not sent on, not cleared, and nothing is printed; the kitchen slip and the receipt come after', () => {
    const not = save.indexOf("if (!kept.ok) throw new BillNotKept(kept.why === 'write_failed' ? 'writeFailed' : 'keepFailed');");
    expect(not).toBeGreaterThan(0);
    for (const after of ['const slipJobs = await kitchenSlipsFor(', 'setLost(null);', 'printer.autoKot(', 'const receipt = offlineToken', 'setSale({', "setStep('done');"]) expect(save.indexOf(after), after).toBeGreaterThan(not);
    expect(save).toContain('e instanceof BillNotKept ? t(`offline.${e.words}`, { n: e.days })');
    // A TypeError, so that "may already be saved" is said only when a send really left the till (`lostAfter`).
    expect(src).toContain('class BillNotKept extends TypeError {');
  });

  it('Jira GRW-801 — no money rules and GST maybe on top keeps no bill (FR-9); far more than the prices is asked first, and the yes goes with it (FR-8)', () => {
    // Jira GRW-806 — a booking's own keep (`keepBooking`) asks the same question, before it: this is the walk-in's.
    const walkIn = save.indexOf('const keepOffline = async (largeConfirmed = false) => {');
    const rules = save.indexOf("if (offersHere && !ownMoney && !gstKnownInside) throw new BillNotKept('rulesMissing');");
    const large = save.indexOf("throw new ApiError(409, 'That amount is far more than this visit usually costs.', 'amount_unusually_large')", walkIn);
    expect(rules).toBeGreaterThan(walkIn);
    expect(large).toBeGreaterThan(rules);
    expect(save.indexOf('await keep({', walkIn)).toBeGreaterThan(large);
    expect(save).toContain('...(largeConfirmed ? { confirmLargeAmount: true } : {}), offline: {');
  });

  it('review of GRW-801 (#3) — the large amount is measured by the catalogue prices, as online: a ₹100 item typed as ₹50,000 is asked', () => {
    expect(save).toContain('if (!largeConfirmed && paidHere > largeAmountCeiling(worth)) throw new ApiError(409,');
    expect(save).not.toContain('const listHere = ');
  });

  it('Jira GRW-800 (D5) — a till left open past the seventh day keeps no bill: it says how old its prices are, and the bill stays', () => {
    const over = save.indexOf("if (days !== null) throw new BillNotKept('pricesOver', days);");
    expect(over).toBeGreaterThan(save.indexOf('const keepOffline = async () => {'));
    expect(save.indexOf('await keep({')).toBeGreaterThan(over);
  });

  it('Jira GRW-800 — the pieces of a bill kept here come off the shelf that is shown, for the next one', () => {
    const off = save.indexOf('setProducts((shelf) => lessSold(shelf, productLines));');
    expect(off).toBeGreaterThan(save.indexOf('if (!kept.ok) throw new BillNotKept('));
    expect(off).toBeLessThan(save.indexOf('const kept = tillAt && letter'));
  });

  it('a bill kept already and changed since (on Hold in two tabs): its own words, with its token and what to do, never "ring it up again"', () => {
    expect(save).toContain("if (!kept.ok && kept.why === 'changed') throw new ApiError(409, t('offline.keptAlready', { token: kept.token }), 'idempotency_key_in_use');");
    // With no `sent`, the till shows these words themselves, and "Clear and start a new bill" beside them.
    const e = new ApiError(409, 'kept as A05', 'idempotency_key_in_use');
    expect([changedWords(e, (k) => k, 'Orders'), hasLastWord(e)]).toEqual(['kept as A05', true]);
    for (const [lang, never] of [['en', /look for it|menu|(?<!Do not )ring it up again/i], ['hi', /में देखें|मेन्यू/]] as const) {
      const words = (JSON.parse(readFileSync(resolve(__dirname, `../../../../messages/${lang}.json`), 'utf8')) as { payFlow: { offline: Record<string, string> } }).payFlow.offline.keptAlready;
      expect(words).toContain('{token}');
      expect(words).not.toMatch(never);
    }
  });

  it('Jira GRW-798 (FR-9): a bill that looks like one still waiting here is asked about before anything is saved; leaving the question takes no money', () => {
    const asks = save.indexOf('waitingTwin(keptHere,');
    expect(asks).toBeGreaterThan(0);
    for (const after of ['paying.current = true;', 'api.recordCounterSale(', 'keepOffline(confirmed)']) expect(save.indexOf(after), after).toBeGreaterThan(asks);
    const dialog = src.slice(src.indexOf('const twinDialog = '), src.indexOf('const queuedPrint ='));
    expect(dialog.slice(dialog.indexOf('onCancel='))).not.toContain('completePay');
    expect(src.match(/\{twinDialog\}/g), 'the phone, its two payment screens and the laptop').toHaveLength(4);
    // One that was refused does not go by itself: it is opened, with its reason and Retry.
    expect(dialog).toContain("if (twin.bill.state === 'refused') setOpened(twin.bill.id);");
    expect(dialog).toContain('<RefusedBillDialog');
    // QA: it left while the question was open, so "This sale is bill F04" would leave the sale unbilled.
    expect(src).toContain("sameSale.${here ? twinWords(bill).kept : 'gone'}");
    // Review: it left this till meanwhile, so nothing is open and phone Back is not caught.
    expect(src).toContain("const opened = keptHere.some((b) => b.id === openedId && b.state === 'refused') ? openedId : null;");
  });

  it('Jira GRW-798 — it keeps what each line was given and by which offer, and who took the money', () => {
    expect(save).toContain('...(billOffers.lineOffers ? { offers: (billOffers.lineOffers[i] ?? []).map(({ offerId, kind, offMinor }) => ({ offerId, kind, offMinor })) } : {}),');
    // Jira GRW-803 — and who took the money at the till, with its signature (`signFor`), beside the login that sends it.
    // Jira GRW-808 review #4 — and its kitchen slips, "not told yet", from the moment it is kept.
    expect(save).toContain('takenAt: takenAt.toISOString(), ...(session?.userId ? { takenBy: session.userId } : {}), ...(seller ?? {}), ...(pendingNow.length > 0 ? { slips: pendingNow } : {}) }');
    expect(save).toContain('soldBy: tillPerson.userId');
  });

  it('security — a customer on file is kept as their id, with no name or phone; one typed now, as typed', () => {
    expect(save).toContain("customer: client.kind === 'none' ? {} : client.kind === 'existing' ? { id: client.id } : { ...(client.name");
  });

  it('a second tap in the same moment does nothing, and the till is free again whatever happens', () => {
    expect(save).toMatch(/pending: boolean\) => \{\s*if \(paying\.current\) return;/);
    expect(save).toMatch(/paying\.current = true;\s*try \{/);
    expect(save).toMatch(/\} finally \{\s*paying\.current = false;\s*setSaving\(null\);\s*\}/);
  });

  it('the bill’s money is written as the screen worked it out', () => {
    for (const figure of ['discountMinor: listMinor - totalMinor,', 'offers: { offMinor: totalMinor - afterOffersMinor,', 'gst: { onTop: taxOnTopNow, taxMinor: billOffers.taxMinor, quoted: billOffers.quoted },', 'totalMinor: dueMinor,', 'payments: ways,', 'listMinor: p.drawnMinor ?? p.paidMinor, paidMinor: p.paidMinor,']) {
      expect(save).toContain(figure);
    }
  });

  it('Jira GRW-806 review CR2 — a booking of another day is not kept with no internet: said before the prices are read, and before any money', () => {
    const booking = save.slice(save.indexOf('const keepBooking = async'), save.indexOf('const keepOffline = async'));
    const refused = booking.indexOf("if (!bookedToday([visit.appointment, ...visit.legs], bookingZone(branchList, timezone))) throw new BillNotKept('bookingDay');");
    // Review R2 — the branch's zone, from its kept list.
    expect(booking.indexOf('const branchList = await readBookings(bookingTill)')).toBeGreaterThan(0);
    expect(booking.indexOf('const branchList = await readBookings(bookingTill)')).toBeLessThan(refused);
    expect(refused).toBeGreaterThan(0);
    expect(booking.indexOf('await daysOver(bookingTill)')).toBeGreaterThan(refused);
    expect(booking.indexOf('await keep({')).toBeGreaterThan(refused);
  });
});
