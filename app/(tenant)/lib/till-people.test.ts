import { createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contentHash, CUSTOMER_REMOVED, customerHash, openOne, pinMatches, sealOne, signedText, stripOne, wrapKeyOf } from './till-people';
import type { KeptBill } from './offline-bill-check';

/*
 * COPY — the API's fixed cases (growza test/unit/till-person-fixed-cases.test.ts at commit ef59914b), run against this folder's copy: the
 * text a till signs, and the check of a till PIN on one device. Same cases, same figures.
 */
const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const DEVICE = '33333333-3333-4333-8333-333333333333';
/** Review of GRW-803 (S9) — what the signature covers beside the total. Ids in any case, `null` and missing the same. */
const CONTENT = {
  customerId: 'AAAAAAAA-1111-4111-8111-000000000009',
  paymentMode: 'upi',
  payments: [{ mode: 'cash', amountMinor: 40_000 }, { mode: 'upi', amountMinor: 200_000 }],
  products: [
    { productId: 'BBBBBBBB-1111-4111-8111-000000000001', variantId: null, qty: 2, paidMinor: 100_000 },
    { productId: 'bbbbbbbb-1111-4111-8111-000000000002', variantId: 'CCCCCCCC-1111-4111-8111-000000000003', qty: 1, paidMinor: 140_000 },
  ],
};
const PIN = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };

describe('Jira GRW-803 — what a till signs, and how a PIN is checked, as the API does', () => {
  it('the signed text, line by line (v2: the last line is the hash of how it was paid, what was sold and to whom)', async () => {
    expect(await signedText({ tenantId: TENANT, branch: '44444444-4444-4444-8444-444444444444', deviceKey: DEVICE.toUpperCase(), key: 'AAAAAAAA-0000-4000-8000-000000000001', takenAt: '2026-12-31T10:15:00+05:30', soldBy: USER, totalMinor: 240_000, content: CONTENT })).toBe(
      'growza.bill.v2\n11111111-1111-4111-8111-111111111111\n44444444-4444-4444-8444-444444444444\n33333333-3333-4333-8333-333333333333\naaaaaaaa-0000-4000-8000-000000000001\n2026-12-31T04:45:00.000Z\n22222222-2222-4222-8222-222222222222\n240000\n537f9f0d8e36e3b2475adb2016650b17a9d3795b8e2f8cb529142fe043a15fa3',
    );
  });

  it('the content hash: fixed cases, and any change of a payment, a line or the customer changes it', async () => {
    expect(await contentHash(CONTENT)).toBe('537f9f0d8e36e3b2475adb2016650b17a9d3795b8e2f8cb529142fe043a15fa3');
    expect(await contentHash({})).toBe('57a48709764f5342995b956d875509a3e37247d1d06e5496df67775b27a788c8');
    expect(await contentHash({ customerId: null, paymentMode: null, payments: null, products: null })).toBe(await contentHash({}));
    expect(await contentHash({ ...CONTENT, payments: [{ mode: 'cash', amountMinor: 240_000 }] })).not.toBe(await contentHash(CONTENT));
    expect(await contentHash({ ...CONTENT, customerId: null })).not.toBe(await contentHash(CONTENT));
  });

  it("round 2 (R5) — a walk-in's name and phone: the API's fixed cases, trimmed, bound to the bill, and part of the content hash", async () => {
    const walkIn = await customerHash('AAAAAAAA-0000-4000-8000-000000000001', '  Meena Rao ', ' 98450 12345 ');
    expect(walkIn).toBe('b1cb30f066e8a063348d04543450edebc9e26a64414a624f9e2218a164e7ab8e');
    expect(await customerHash('aaaaaaaa-0000-4000-8000-000000000001', 'Meena Rao', '98450 12345')).toBe(walkIn);
    expect(await customerHash('aaaaaaaa-0000-4000-8000-000000000002', 'Meena Rao', '98450 12345')).not.toBe(walkIn);
    expect(await customerHash('aaaaaaaa-0000-4000-8000-000000000001', 'Meena Rao', null)).not.toBe(walkIn);
    expect(await customerHash('aaaaaaaa-0000-4000-8000-000000000001', ' ', '')).toBeNull();
    expect(await contentHash({ ...CONTENT, customerId: null, customer: walkIn })).toBe('48816fe0ae224199d9e900b7cb4876e000dce392676056524177c18bc7d7af97');
    expect(await contentHash({ ...CONTENT, customer: null })).toBe(await contentHash(CONTENT));
    // Round 3 (M2) — the second signature of a walk-in's bill.
    expect(CUSTOMER_REMOVED).toBe('removed');
    expect(await contentHash({ ...CONTENT, customerId: null, customer: CUSTOMER_REMOVED })).toBe('ad10583fe158bd8c877072a276eda25ff88c67e3f2f00d6b6423f8d7888e6d8a');
  });

  it('a Web Crypto signature is the 64 bytes the API checks, and its private key cannot be exported', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    await expect(crypto.subtle.exportKey('jwk', pair.privateKey)).rejects.toThrow();
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const sig = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode('bill')));
    expect(sig.length).toBe(64);
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! }, format: 'jwk' });
    expect(verify('sha256', Buffer.from('bill'), { key, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
  });

  it('the PIN check: fixed salt, 1,000 rounds, PIN 4827; another PIN or device does not match', async () => {
    expect(await pinMatches(PIN, { tenantId: TENANT, userId: USER, deviceKey: DEVICE.toUpperCase() }, '4827')).toBe(true);
    expect(await pinMatches(PIN, { tenantId: TENANT, userId: USER, deviceKey: DEVICE }, '4828')).toBe(false);
    expect(await pinMatches(PIN, { tenantId: TENANT, userId: USER, deviceKey: '55555555-5555-4555-8555-555555555555' }, '4827')).toBe(false);
  });

  it('S1 (c) — the key a PIN opens a signing key with, as the API gives it to its own session', async () => {
    expect(await wrapKeyOf(PIN, { tenantId: TENANT, userId: USER, deviceKey: DEVICE.toUpperCase() }, '4827')).toBe('Zpbhs5JcZg2ZIbWBAbA6nUB86TYUp8yNvEkwYKsNvaA=');
  });
});

describe('FR-5 — a waiting bill after a sign-out keeps no customer name or number readable', () => {
  const KEY = 'aaaaaaaa-0000-4000-8000-000000000001';
  // Round 3 (M2) — a bill signed twice at the sale: with its customer, and with the customer removed.
  const signedBill = (): KeptBill =>
    ({ ...bill(), body: { ...bill().body, offline: { ...bill().body.offline, signature: 'FULL', bareSignature: 'BARE' } } }) as unknown as KeptBill;
  const without = () => ({ ...bill().body.offline, signature: 'BARE', customerRemoved: true });
  const bill = (): KeptBill =>
    ({
      v: 1, app: 'dev', id: 'b1', tenantId: TENANT, branch: 'main', letter: 'A', takenAt: '2026-12-31T05:00:00.000Z', day: '2026-12-31', tokenNo: 7,
      lines: [], discountMinor: 0, offers: { offMinor: 0 }, gst: { onTop: false, taxMinor: 0, quoted: false }, totalMinor: 80_000, payments: [],
      customer: { name: 'Rahul Mehta', phone: '+919811122233' },
      body: { idempotencyKey: KEY, customerName: 'Rahul Mehta', customerPhone: '+919811122233', offline: { deviceKey: DEVICE, tokenNo: 7, takenAt: '2026-12-31T05:00:00.000Z' } },
    }) as unknown as KeptBill;

  it('sealed: nothing of them is left in the text; opened by the same key: as it was', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const sealed = (await sealOne(bill(), key))!;
    expect(JSON.stringify(sealed)).not.toMatch(/Rahul|9811122233/);
    expect(await sealOne(sealed, key)).toBeNull(); // once
    expect(sealed.body.offline).toEqual(bill().body.offline);
    expect(await openOne(sealed, key)).toEqual(bill());
  });

  it('round 3 (M2) — sealed or let go: the second signature goes with the bill, the first is closed with the customer, no hash of them is kept', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const sealed = (await sealOne(signedBill(), key))!;
    expect(sealed.body.offline).toEqual(without());
    const text = JSON.stringify(sealed);
    expect(text).not.toMatch(/FULL|Rahul|9811122233/);
    expect(text).not.toContain((await customerHash(KEY, 'Rahul Mehta', '+919811122233'))!);
    expect(text).not.toMatch(/customerHash|[0-9a-f]{64}/);
    expect(await openOne(sealed, key)).toEqual(signedBill());
    const stripped = (await stripOne(signedBill()))!;
    expect(stripped.body.offline).toEqual(without());
    expect(JSON.stringify(stripped)).not.toMatch(/FULL|Rahul|9811122233|[0-9a-f]{64}/);
  });

  it("another business's key opens nothing", async () => {
    const ours = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const theirs = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(9), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    expect(await openOne((await sealOne(bill(), ours))!, theirs)).toBeNull();
  });

  it('a bill with nobody on it, or only a customer on file, is left as it is', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const onFile = { ...bill(), customer: { id: 'c1' }, body: { idempotencyKey: KEY, offline: bill().body.offline } } as unknown as KeptBill;
    expect(await sealOne(onFile, key)).toBeNull();
  });

  it('S6 — with no seal key, the name and number go and the bill and its money stay', async () => {
    const stripped = (await stripOne(bill()))!;
    expect(JSON.stringify(stripped)).not.toMatch(/Rahul|9811122233/);
    expect(stripped).toMatchObject({ id: 'b1', totalMinor: 80_000, customer: {}, body: { offline: bill().body.offline } });
    expect(await stripOne(stripped)).toBeNull();
  });
});
