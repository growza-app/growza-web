import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Jira GRW-314 — Mark as done: a combo is one row, and every row can come off and go back.
 *
 * Reported from a visit of Haircut + Facial (a combo) + Women's Hair Color: the combo showed as separate
 * service rows, a service could not be taken off, and a removed one could not be got back. The rules
 * run in lib/checkout-lines.test.ts and the API in test/integration/checkout.integration.test.ts;
 * these pin how the sheet uses them.
 */
const code = (p: string) => readFileSync(resolve(__dirname, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const sheet = code('CheckoutSheet.tsx');
const css = code('../styles/14-checkout-sheet.css');

describe('a combo is one row', () => {
  it('drawn once, with its services underneath, not as a row per service', () => {
    expect(sheet).toMatch(/l\.kind === 'combo' \? \(\s*<ComboRow/);
    expect(sheet).toMatch(/legs\.map\(\(l\) => l\.name\)\.join\(' \+ '\)/);
    expect(sheet).toMatch(/\{comboWord\} · \{legs\.map/);
    expect(sheet).not.toMatch(/checkout-combo-chip/);
  });

  it('is taken off whole: one button, named for the combo, on a 44px target', () => {
    expect(sheet).toMatch(/aria-label=\{t\('removeItem', \{ title \}\)\}/);
    expect(sheet).toMatch(/onRemove=\{\(\) => takeOff\(l\.key, true\)\}/);
    // Jira GRW-571 — the sheet no longer sizes its own select; the phone floor in 90-accessibility.css does.
    expect(css).not.toMatch(/\.checkout-combo-legs select\s*\{/);
    expect(readFileSync(resolve(__dirname, '../styles/90-accessibility.css'), 'utf8')).toMatch(/@media \(max-width: 860px\)[\s\S]*select \{\s*min-height: 44px;/);
  });

  it('has its price as one input; the pencil opens who did each service', () => {
    expect(sheet).toMatch(/aria-label=\{t\('priceOf', \{ title \}\)\}/);
    expect(sheet).toMatch(/className="checkout-combo-legs"/);
  });
});

describe('the way back', () => {
  it('a "Taken off" list names each line, a combo by its name, with Put back for the whole of it', () => {
    expect(sheet).toMatch(/aria-label=\{t\('takenOff'\)\}/);
    expect(sheet).toMatch(/l\.kind === 'combo' \? l\.title : l\.leg\.name/);
    expect(sheet).toMatch(/onClick=\{\(\) => takeOff\(l\.key, false\)\}/);
  });

  it('its buttons are 44px targets and read as an action, not a struck-through label', () => {
    expect(css).toMatch(/\.checkout-removed-row button\s*\{[^}]*min-height:\s*44px;/);
    expect(css).toMatch(/\.checkout-removed-row > span\s*\{\s*text-decoration:\s*line-through;/);
  });

  it('an empty bill says how to get out of it, and Save stays off', () => {
    expect(sheet).toMatch(/t\('empty',/);
    expect(sheet).toMatch(/const valid = hasAnyService && amountsAreValid/);
  });
});

describe('adding a combo', () => {
  it('the list offers the combos that are running and whole, above the services', () => {
    expect(sheet).toMatch(/o\.active && o\.comboPriceMinor && o\.serviceIds\.length > 0 && o\.serviceIds\.every/);
    expect(sheet).toMatch(/<optgroup label=\{combosWord\}>/);
    expect(sheet).toMatch(/<optgroup label={servicesWord}>/);
  });

  it('a chosen combo becomes one added row, whole, at its price, with every service in it', () => {
    expect(sheet).toMatch(/offer\.serviceIds\.map\(\(id\) =>/);
    expect(sheet).toMatch(/comboPriceMinor: Number\(offer\.comboPriceMinor\)/);
  });

  it('the flow that replaced the till carries the combos itself', () => {
    /*
     * Owner, 2026-10-10/11 — both openers have gone to Record payment, so nothing hands `CheckoutSheet`
     * offers any more. The combos ride into the flow that replaced it: `ServiceSheet` takes them as a chip
     * beside the kinds of service, which is where a combo is added at the till now.
     */
    expect(code('NewVisitSheet.tsx')).toMatch(/packages=\{combos\}/);
    expect(code('NewVisitSheet.tsx')).not.toMatch(/<CheckoutSheet/);
  });
});

describe('what is saved', () => {
  it('is built by the tested request builder, from the lines', () => {
    expect(sheet).toMatch(/const built = buildCheckoutRequest\(\{ originalId: appointment\.id, lines, addedServices, addedCombos, paymentMode \}\);/);
    // Jira GRW-806 (FR-1) — with its key: the same payment sent again is answered as taken, once.
    expect(sheet).toContain('const request = { ...built, idempotencyKey: sentAs.current.key };');
    // Jira GRW-480 — the same request, sent again with `confirmLargeAmount` when a large amount is confirmed.
    expect(sheet).toMatch(/api\.checkout\(appointment\.id, confirmed \? \{ \.\.\.request, confirmLargeAmount: true \} : request\)/);
    expect(code('../lib/api.ts')).toMatch(/cancelMemberIds\?: string\[\];/);
  });

  it('the header names what is still on the bill: a combo once, and nothing taken off', () => {
    expect(sheet).toMatch(/l\.kind === 'combo' \? l\.title : l\.leg\.name\)\), \.\.\.addedCombos\.map/);
    expect(sheet).toMatch(/summarizeServices\(billNames, locale\)/);
  });
});
