import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cookedFor } from './cancel-cooked';

/** Jira GRW-809 (QA 2) — one order's cooked question never opens on the next order's cancel dialog. */
describe('the pickup cancel dialog’s cooked question', () => {
  it('is asked, and answered, for the order it was raised on only', () => {
    expect(cookedFor({ orderId: 'three', answer: true }, 'three')).toEqual({ ask: true, answer: true });
    expect(cookedFor({ orderId: 'three', answer: true }, 'four')).toEqual({ ask: false, answer: undefined });
    expect(cookedFor(null, 'four')).toEqual({ ask: false, answer: undefined });
  });

  it('is what the POS reads, and a closed dialog forgets it', () => {
    const pos = readFileSync(new URL('./PosClient.tsx', import.meta.url), 'utf8');
    expect(pos).toContain('cookedFor(cookedState, cancelTarget?.id)');
    expect(pos).toMatch(/useEffect\(\(\) => \{\s*if \(!cancelTarget\) setCookedState\(null\);/);
  });
});
