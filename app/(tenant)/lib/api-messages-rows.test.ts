import { describe, expect, it } from 'vitest';
import { API_MESSAGES_HI, localiseApiMessage } from './api-messages';

/** Owner, 2026-10-18 — a spreadsheet import names the row, then says why. The reason is translated; the row keeps its number. */
describe('the refusals of a spreadsheet import, in Hindi', () => {
  it('keeps the row number and translates the reason', () => {
    expect(localiseApiMessage('Row 12: An HSN code is 4 to 8 digits', 'hi')).toBe('पंक्ति 12: HSN कोड 4 से 8 अंकों का होना चाहिए');
    expect(localiseApiMessage('Row 7: Another product at this branch has that barcode', 'hi')).toMatch(/^पंक्ति 7: /);
  });

  it('leaves a reason it does not know in English, under the translated row label — never blank', () => {
    expect(localiseApiMessage('Row 3: The moon is out tonight', 'hi')).toBe('पंक्ति 3: The moon is out tonight');
  });

  // Retail QA 2026-12-29 (blind QA, point 8) — `पंक्ति 1: "Hockey Stick 6" is already on this branch's shelf`: half English.
  // A reason that carries the row's own name is a sentence with a hole in it; the row's reason is read by those shapes too.
  it('a reason that names the product is translated around the name', () => {
    expect(localiseApiMessage('Row 1: "Hockey Stick 6" is already on this branch\'s shelf', 'hi')).toBe('पंक्ति 1: "Hockey Stick 6" इस ब्रांच की शेल्फ़ पर पहले से है');
    expect(localiseApiMessage('Row 3: "Gel" is in the file twice', 'hi')).toBe('पंक्ति 3: "Gel" फ़ाइल में दो बार है');
    expect(localiseApiMessage('Row 4: "Butter Chicken" is already on this branch\'s menu', 'hi')).toBe('पंक्ति 4: "Butter Chicken" इस ब्रांच के मेन्यू में पहले से है');
    expect(localiseApiMessage('Row 5: "School Shirt" size 32 is in the file twice', 'hi')).toBe('पंक्ति 5: "School Shirt" का साइज़ 32 फ़ाइल में दो बार है');
    for (const said of ['Row 1: "Hockey Stick 6" is already on this branch\'s shelf', 'Row 3: "Gel" is in the file twice']) expect(localiseApiMessage(said, 'hi')).not.toMatch(/[a-z]{3,} [a-z]{2,} [a-z]{2,}/);
    expect(localiseApiMessage('Row 1: "Hockey Stick 6" is already on this branch\'s shelf', 'en')).toBe('Row 1: "Hockey Stick 6" is already on this branch\'s shelf');
  });

  it('changes nothing in English, and nothing that is not a row', () => {
    expect(localiseApiMessage('Row 12: An HSN code is 4 to 8 digits', 'en')).toBe('Row 12: An HSN code is 4 to 8 digits');
    expect(localiseApiMessage('Rowing is fun: yes', 'hi')).toBe('Rowing is fun: yes');
  });

  it('has the file-level sentences the import dialog can show', () => {
    for (const k of ['Upload a .xlsx or .csv file.', 'That file has no rows in it.', 'That file has column headings but nothing under them.']) expect(API_MESSAGES_HI[k], k).toBeTruthy();
  });
});

/** Jira GRW-678 (RET-01) — "not enough on the shelf" carries a number and the shop's own name for the thing. */
describe('how many are left, in Hindi', () => {
  it('translates the sentence and keeps the name and the number', () => {
    expect(localiseApiMessage('Only 3 left of White Shirt', 'hi')).toBe('White Shirt: सिर्फ़ 3 बचे हैं');
    expect(localiseApiMessage('Only 2 left of Grey Trousers (28)', 'hi')).toBe('Grey Trousers (28): सिर्फ़ 2 बचे हैं');
    expect(localiseApiMessage('White Shirt is out of stock', 'hi')).toBe('White Shirt: स्टॉक ख़त्म है');
  });

  it('changes nothing in English', () => {
    expect(localiseApiMessage('Only 3 left of White Shirt', 'en')).toBe('Only 3 left of White Shirt');
    expect(localiseApiMessage('White Shirt is out of stock', 'en')).toBe('White Shirt is out of stock');
  });

  it('a whole-sentence translation still wins, and a near miss is left alone', () => {
    expect(localiseApiMessage('That item is not for sale here', 'hi')).toBe(API_MESSAGES_HI['That item is not for sale here']);
    expect(localiseApiMessage('Only a few left', 'hi')).toBe('Only a few left');
  });

  it('has the other sentences these fixes send', () => {
    for (const k of [
      'A package needs a price above ₹0',
      'Somebody has already taken payment for this booking.',
      'This booking was cancelled, so it cannot be paid for.',
      'That product was sold in sizes. Say which size is coming back',
    ]) {
      expect(API_MESSAGES_HI[k], k).toBeTruthy();
    }
  });
});
