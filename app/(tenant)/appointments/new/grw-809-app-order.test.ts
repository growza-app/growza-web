import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import hi from '../../../../messages/hi.json';
import { localiseApiMessage } from '../../lib/api-messages';
import { figureText, typePaise, typePoint } from './Keypad';

/** Jira GRW-809 review — an app order's number and price on the till. */
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

describe('an app order’s number', () => {
  it('Q6 — letters and digits, up to 40, said as it is typed', () => {
    const sheet = src('./AppOrderNoSheet.tsx');
    expect(sheet).toContain('/^[A-Za-z0-9]{0,40}$/');
    expect(sheet).toContain('maxLength={40}');
  });

  it('Q1, Q10 — sent in capitals, the card’s words for a duplicate, and the error goes when the mode changes', () => {
    const flow = src('./PayFlow.tsx');
    expect(flow).toContain('const no = appOrderNo.trim().toUpperCase();');
    expect(flow).toContain("e.code === 'already_recorded' && fromApp");
    expect(flow).toMatch(/setError\(null\);\s+pickFrom\(key\);/);
    expect(hi.payFlow.offline.appKept).toBe('{app} ऑर्डर {no} इस till पर पहले से है।');
  });

  it('J1 — a cooked order’s refusal is said in Hindi', () => {
    expect(localiseApiMessage('This order is cooked. Only the owner, a manager or counter staff can cancel it.', 'hi')).toBe('यह ऑर्डर बन चुका है। इसे सिर्फ़ मालिक, मैनेजर या काउंटर स्टाफ़ रद्द कर सकते हैं।');
  });
});

describe('Q9 — a price with paise on the pad', () => {
  it('types ₹299.50, with two digits after the point and no more', () => {
    let v = '';
    for (const d of '299') v = typePaise(v, d, 7, false);
    v = typePoint(v, false);
    for (const d of '505') v = typePaise(v, d, 7, false);
    expect([v, figureText(v)]).toEqual(['299.50', '299.50']);
    expect(typePaise('260.50', '3', 7, true)).toBe('3');
    expect(typePoint('', false)).toBe('0.');
  });
});
