import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Jira GRW-807 — the code review of 2027-01-01, on the till's own code. */
const flow = readFileSync(join(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');

describe('Jira GRW-807 review', () => {
  it('#2 — a table round sends the time of its first try with the try’s key, so a retry after a lost answer is the same round', () => {
    expect(flow).toContain('takenAt: takenAtOf(attemptKey),');
    expect(flow).not.toMatch(/actionId: attemptKey,\s*takenAt: new Date\(\)/);
  });
});
