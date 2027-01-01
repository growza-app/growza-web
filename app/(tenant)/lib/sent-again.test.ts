import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * QA 2026-12-29 — "Take payment" on an order that is already open (a table's, a Pickup token's). Its answer was lost: the
 * screen said "Failed to fetch", and the second tap was refused as somebody else's payment. Every try now carries one key.
 */
const settleCounterSale = vi.fn();
vi.mock('./api', () => {
  class ApiError extends Error {
    constructor(public status: number, message: string, public code?: string, public support?: string, public field?: string, public body?: unknown) {
      super(message);
    }
  }
  return { ApiError, api: { settleCounterSale: (...a: unknown[]) => settleCounterSale(...a) } };
});

const t = (key: string, values?: { menu?: string; no?: string }) => (values ? `${key}(${Object.values(values).join()})` : key);
const cash = { paymentMode: 'cash' as const, dueMinor: 12_000 };
const keyOfCall = (n: number) => (settleCounterSale.mock.calls[n]![1] as { idempotencyKey: string }).idempotencyKey;
const dropped = new TypeError('Failed to fetch');

async function load() {
  vi.resetModules();
  const m = await import('./sent-again');
  const { ApiError } = (await import('./api')) as unknown as { ApiError: new (status: number, message: string, code?: string, support?: string, field?: string, body?: unknown) => Error };
  const fail = async (saleId: string, e: unknown) => {
    settleCounterSale.mockRejectedValueOnce(e);
    const got = await m.settleOnce(saleId, cash).then(() => null, (x: unknown) => x);
    expect(got).toBe(e);
    return m.whyNotSettled(saleId, got, t);
  };
  return { ...m, ApiError, fail };
}

describe('the payment of an open order', () => {
  beforeEach(() => {
    settleCounterSale.mockReset();
    vi.stubGlobal('navigator', { onLine: true });
  });

  it('is sent again under its key, whatever was changed; another order has its own; a paid one is forgotten', async () => {
    const m = await load();
    await m.fail('t4', dropped);
    settleCounterSale.mockResolvedValue({ saleId: 't4' });
    await m.settleOnce('t4', { ...cash, paymentMode: 'upi' });
    await m.settleOnce('t5', cash);
    await m.settleOnce('t4', cash);
    expect(keyOfCall(0)).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(keyOfCall(1)).toBe(keyOfCall(0));
    expect(keyOfCall(2)).not.toBe(keyOfCall(0));
    expect(keyOfCall(3)).not.toBe(keyOfCall(0));
  });

  it('no answer: "may already be saved", never "Failed to fetch"; it stays before the next reason, until the server has answered', async () => {
    const m = await load();
    expect(await m.fail('t4', dropped)).toBe('noAnswerPayment');
    expect(await m.fail('t4', new m.ApiError(400, 'Say how this bill was paid.'))).toBe('noAnswerPayment Say how this bill was paid.');
    expect(await m.fail('t4', new m.ApiError(409, 'Already taken, the first way.', 'idempotency_key_in_use'))).toBe('Already taken, the first way.');
    expect(await m.fail('t5', new m.ApiError(500, 'boom'))).toBe('noAnswerPayment');
  });

  it('known offline before it was sent: no internet, not "may be saved"', async () => {
    const m = await load();
    vi.stubGlobal('navigator', { onLine: false });
    expect(await m.fail('t4', dropped)).toBe('offline.notKept');
  });

  it('a last word (paid by somebody else, cancelled) stands alone after a lost answer; an older server’s, without the code, as before', async () => {
    const m = await load();
    await m.fail('t4', dropped);
    expect(await m.fail('t4', new m.ApiError(409, 'Someone else just took payment for this order.'))).toBe('noAnswerPayment Someone else just took payment for this order.');
    expect(await m.fail('t4', new m.ApiError(409, 'This order was cancelled.', 'already_settled'))).toBe('This order was cancelled.');
  });

  it('a bill that changed since the screen showed it: said in the till’s words, alone after a lost answer, and paid under the same key', async () => {
    const m = await load();
    const changed = new m.ApiError(409, 'The server’s words.', 'bill_changed', undefined, undefined, { dueMinor: 36_000 });
    await m.fail('t4', dropped);
    expect(await m.fail('t4', changed)).toBe('billChanged');
    expect(await m.fail('t4', new m.ApiError(400, 'Say how this bill was paid.'))).toBe('Say how this bill was paid.');
    settleCounterSale.mockResolvedValueOnce({ saleId: 't4' });
    await m.settleOnce('t4', { ...cash, dueMinor: 36_000 });
    expect(settleCounterSale.mock.calls.map((c) => (c[1] as { dueMinor: number }).dueMinor)).toEqual([12_000, 12_000, 12_000, 36_000]);
    expect(keyOfCall(3)).toBe(keyOfCall(0));
  });

  it('somebody else’s payment keeps the server’s words', async () => {
    const m = await load();
    expect(await m.fail('t4', new m.ApiError(409, 'Someone else just took payment for this order.'))).toBe('Someone else just took payment for this order.');
  });
});

describe('a bill changed after it was sent, in the till’s own words', () => {
  it('names the menu, and says each kind in its own words; an older server’s sentence is shown as it is', async () => {
    const m = await load();
    const refusal = (sent?: string) => new m.ApiError(409, 'The server’s words.', 'idempotency_key_in_use', undefined, undefined, sent ? { sent } : {});
    expect(m.changedWords(refusal('bill'), t, 'Orders')).toBe('changed.bill(Orders)');
    expect(m.changedWords(refusal('table_order'), t, 'Orders')).toBe('changed.table_order(Orders)');
    expect(m.changedWords(refusal('visit'), t, 'Sales')).toBe('changed.visit(Sales)');
    expect(m.changedWords(refusal(), t, 'Sales')).toBe('The server’s words.');
    expect(m.changedWords(new m.ApiError(409, 'Taken.'), t, 'Sales')).toBeNull();
    expect(m.changedWords(dropped, t, 'Sales')).toBeNull();
  });
});

describe('the words', () => {
  const words = (lang: string) => (JSON.parse(readFileSync(resolve(__dirname, `../../../messages/${lang}.json`), 'utf8')) as { payFlow: Record<string, string> & { changed: Record<string, string>; offline: Record<string, string>; desk: Record<string, string> } }).payFlow;
  it('name the menu, never "today’s bills"; nobody is told to reload the page', () => {
    for (const lang of ['en', 'hi']) {
      const w = words(lang);
      for (const s of [w.noAnswer, w.changed.bill, w.desk.heldDiscardBody]) expect(s, lang).toContain('{menu}');
      for (const s of [w.noAnswer, w.noAnswerTable, w.noAnswerPayment, w.noAnswerVisit, ...Object.values(w.changed)]) expect(s, lang).not.toMatch(/today's bills|आज के बिल|reload|पेज फिर से/);
    }
  });
  it('a changed bill: nothing was saved, and what to do now, in both languages', () => {
    expect(words('en').billChanged).toBe('The bill changed on another device. Nothing was saved. Check the new total, then take the payment again.');
    expect(words('hi').billChanged).toMatch(/बिल .*बदल.*सेव नहीं हुआ/);
  });
  it('the Hindi offline words have no English "Queue"', () => {
    expect(words('hi').offline.notKept).not.toMatch(/Queue/i);
  });
  it('an order with a new number is told to the business’s own customer', () => {
    for (const lang of ['en', 'hi']) for (const k of ['renumbered', 'removeBody']) expect(words(lang).offline[k], lang).toContain('{client}');
  });
});

/*
 * Review 2027-01-01 (#5) — kept keys belong to one action. "Service charge on" sent, no answer (it was applied); then "off", answered; then
 * "on" again: a new action, never the first "on"'s reply. A free of T4 with no answer, T4 seated and billed since, freed again: new keys.
 */
describe('Jira GRW-807 review #5 — a table change’s keys are one action’s only', () => {
  beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));

  it('"service charge on" after a lost answer, then "off", then "on" again: the second "on" has its own key', async () => {
    const m = await load();
    const sent: string[] = [];
    const lost = (keys: { actionId: string }) => (sent.push(keys.actionId), Promise.reject(dropped));
    const ok = (keys: { actionId: string }) => (sent.push(keys.actionId), Promise.resolve({ ok: true }));
    await m.tableOnce('sc:bill-7:on', 'bill-7', lost).catch(() => undefined);
    await m.tableOnce('sc:bill-7:off', 'bill-7', ok);
    await m.tableOnce('sc:bill-7:on', 'bill-7', ok);
    expect(sent[2]).not.toBe(sent[0]);
  });

  it('a free of a table with a lost answer is sent again with its key; once the table moved on, a new free has a new key', async () => {
    const m = await load();
    const sent: string[] = [];
    const lost = (keys: { actionId: string }) => (sent.push(keys.actionId), Promise.reject(dropped));
    const ok = (keys: { actionId: string }) => (sent.push(keys.actionId), Promise.resolve({ ok: true }));
    await m.tableOnce('free:t4', null, lost, { scope: 't4' }).catch(() => undefined);
    await m.tableOnce('free:t4', null, lost, { scope: 't4' }).catch(() => undefined);
    expect(sent[1]).toBe(sent[0]);
    // A round on T4 was answered since (the order screen says so).
    m.tableMovedOn('t4', 'bill-9');
    await m.tableOnce('free:t4', null, ok, { scope: 't4' });
    expect(sent[2]).not.toBe(sent[0]);
  });

  it('a key kept past its time is not sent again', async () => {
    const m = await load();
    const sent: string[] = [];
    const lost = (keys: { actionId: string }) => (sent.push(keys.actionId), Promise.reject(dropped));
    vi.useFakeTimers({ now: Date.parse('2027-01-01T14:00:00Z') });
    try {
      await m.tableOnce('seat:t2:4', null, lost, { scope: 't2' }).catch(() => undefined);
      vi.setSystemTime(Date.parse('2027-01-01T14:00:00Z') + m.TABLE_KEYS_KEPT_FOR_MS + 1);
      await m.tableOnce('seat:t2:4', null, lost, { scope: 't2' }).catch(() => undefined);
    } finally {
      vi.useRealTimers();
    }
    expect(sent[1]).not.toBe(sent[0]);
  });
});
