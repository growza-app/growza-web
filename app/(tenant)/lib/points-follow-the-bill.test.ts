import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * QA 2026-11-17, finding 1 — with points on, a 90% discount on ₹520 showed "Total ₹0 — ₹52 less ₹78 in points" until
 * the points were asked again. Points now count only for the bill they were quoted for, and every till that takes
 * money with points (the till's own step, Pickup and tables, the salon's visit sheet) holds payment meanwhile.
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const hook = read('use-reward-quote.ts');
const row = read('../components/RedeemRow.tsx');
const till = read('../appointments/new/PayFlow.tsx');
const pickup = read('../pos/PosClient.tsx');
const visit = read('../components/NewVisitSheet.tsx');

describe('points follow the bill they were quoted for', () => {
  it('the answer remembers its bill; a different bill spends nothing until it is answered', () => {
    expect(hook).toContain('const key = clientId && billMinor > 0 ? `${clientId}:${billMinor}` : null;');
    expect(hook).toContain('const fresh = answer !== null && answer.key === key;');
    expect(hook).toContain('const spends = wanted && allowed;');
    expect(hook).toContain('redeemPoints: spends ? rewards.maxRedeemable : 0,');
    expect(hook).toContain('redeemMinor: spends ? rewards.discountMinor : 0,');
    expect(hook).toContain('const checking = wanted && key !== null && !fresh;');
  });
  it('the points row says it is checking', () => {
    expect(row).toContain("{checking ? t('checking') : t('off', { amount: money(rewards.discountMinor) })}");
  });
  it('every till holds the payment while checking', () => {
    // QA of the overnight stack (item 1) — the till HOLDS the tap while the points are asked, and completes once they are in.
    expect(till).toContain('if (saving || lines.length === 0 || freeBlock || splitTooBig) return;');
    expect(till).toContain('const quoting = pointsChecking ||');
    expect(till).toMatch(/if \(quoting\) \{\s*setHeldTap\(\{ mode, pending \}\);\s*return;/);
    expect(till).toContain('const redeemPoints = quotedPoints;');
    expect(pickup).toContain('const busy = saving !== null || checking;');
    expect(pickup).toContain('if (freeBlock || checking || splitTooBig) return;');
    expect(visit).toContain('    if (pointsChecking) return;\n');
  });
});

describe('the cashier\'s points choice outlives a bill that cannot take them (QA 2026-11-17, finding 3)', () => {
  it('is kept apart from what the bill allows, and only a tap or another guest clears it', () => {
    // QA 2026-12-29 — kept as whose points they are, so a bill back from Hold brings its client and the choice together.
    expect(hook).toContain('const [wantedFor, setWantedFor] = useState<string | null>(null);');
    expect(hook).toContain('const wanted = clientId !== null && wantedFor === clientId;');
    expect(hook).toContain('setWantedFor((was) => (was === clientId ? was : null));');
    expect(hook).toContain('const allowed = fresh && rewards !== null && rewards.maxRedeemable > 0;');
    expect(hook).toContain('const usePoints = wanted && (!fresh || allowed);');
    expect(hook).toContain('toggle: () => setWantedFor(wanted ? null : clientId),');
    expect(hook).not.toContain('setUsePoints(false)');
  });
});
