import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Review 2026-12-17 — "Check a file" only for someone the API lets upload: owner, manager, or a role that manages Reports. */
const src = readFileSync(resolve(__dirname, 'DeliveryPayoutReport.tsx'), 'utf8');

describe('Delivery apps: who is offered Check a file', () => {
  it('asks the same question as the API', () => {
    expect(src).toContain("const mayCheck = session?.role === 'owner' || (grid ? grid.reports === 'manage' : session?.role === 'manager');");
  });
  it('a viewer gets no button anywhere: the bar, the first visit, the not-checked card, or the sheet', () => {
    expect(src).toContain('{mayCheck ? (');
    expect(src).toContain('<FirstVisit onCheck={mayCheck ? () => setUploading(true) : undefined}');
    expect(src).toContain('onCheck={mayCheck ? () => setUploading(true) : undefined} disabled={!onlyBranch} />');
    expect(src).toContain('{uploading && branch && mayCheck ? (');
  });
});
