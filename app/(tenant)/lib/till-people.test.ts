import { createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openOne, pinMatches, sealOne, signedText } from './till-people';
import type { KeptBill } from './offline-bill-check';

/*
 * COPY — the API's fixed cases (growza test/unit/till-person-fixed-cases.test.ts at commit cbdad8f0), run against this folder's copy: the
 * text a till signs, and the check of a till PIN on one device. Same cases, same figures.
 */
const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const DEVICE = '33333333-3333-4333-8333-333333333333';
const PIN = { salt: 'ABEiM0RVZneImaq7zN3u/w==', iterations: 1000, check: 'VOWNtLxQiguFENL9zDzDk5mQxrsVilV8J0U/AE6PkEE=' };

describe('Jira GRW-803 — what a till signs, and how a PIN is checked, as the API does', () => {
  it('the signed text, line by line', () => {
    expect(signedText({ tenantId: TENANT, branch: '44444444-4444-4444-8444-444444444444', deviceKey: DEVICE.toUpperCase(), key: 'AAAAAAAA-0000-4000-8000-000000000001', takenAt: '2026-12-31T10:15:00+05:30', soldBy: USER, totalMinor: 240_000 })).toBe(
      'growza.bill.v1\n11111111-1111-4111-8111-111111111111\n44444444-4444-4444-8444-444444444444\n33333333-3333-4333-8333-333333333333\naaaaaaaa-0000-4000-8000-000000000001\n2026-12-31T04:45:00.000Z\n22222222-2222-4222-8222-222222222222\n240000',
    );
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
});

describe('FR-5 — a waiting bill after a sign-out keeps no customer name or number readable', () => {
  const bill = (): KeptBill =>
    ({
      v: 1, app: 'dev', id: 'b1', tenantId: TENANT, branch: 'main', letter: 'A', takenAt: '2026-12-31T05:00:00.000Z', day: '2026-12-31', tokenNo: 7,
      lines: [], discountMinor: 0, offers: { offMinor: 0 }, gst: { onTop: false, taxMinor: 0, quoted: false }, totalMinor: 80_000, payments: [],
      customer: { name: 'Rahul Mehta', phone: '+919811122233' },
      body: { customerName: 'Rahul Mehta', customerPhone: '+919811122233', offline: { deviceKey: DEVICE, tokenNo: 7, takenAt: '2026-12-31T05:00:00.000Z' } },
    }) as unknown as KeptBill;

  it('sealed: nothing of them is left in the text; opened by the same key: as it was', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const sealed = (await sealOne(bill(), key))!;
    expect(JSON.stringify(sealed)).not.toMatch(/Rahul|9811122233/);
    expect(await sealOne(sealed, key)).toBeNull(); // once
    expect(await openOne(sealed, key)).toEqual(bill());
  });

  it("another business's key opens nothing", async () => {
    const ours = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const theirs = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(9), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    expect(await openOne((await sealOne(bill(), ours))!, theirs)).toBeNull();
  });

  it('a bill with nobody on it, or only a customer on file, is left as it is', async () => {
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const onFile = { ...bill(), customer: { id: 'c1' }, body: { offline: bill().body.offline } } as unknown as KeptBill;
    expect(await sealOne(onFile, key)).toBeNull();
  });
});
