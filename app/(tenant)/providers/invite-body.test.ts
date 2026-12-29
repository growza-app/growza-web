import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inviteBody } from './invite-body';

/**
 * "Invite someone → Manager" failed with `Invalid option: expected one of "staff"|"receptionist"` (QA, 2026-12-29):
 * the sheet sent `role: 'manager'`, which the API refuses on purpose. A manager goes by `tenantRoleId` alone.
 */
describe('the invite request', () => {
  const base = { phone: '+919800012345', providerId: null, locationId: null, multiBranch: false, name: ' Priya Nair ' };

  it('never carries role for a manager — the role they were given says it', () => {
    const body = inviteBody({ ...base, role: 'manager', tenantRoleId: 'role-manager' });
    expect(body).not.toHaveProperty('role');
    expect(body).toEqual({ phone: '+919800012345', providerId: null, locationId: null, name: 'Priya Nair', tenantRoleId: 'role-manager' });
  });

  it('still names the kind for the desk and for staff', () => {
    expect(inviteBody({ ...base, role: 'receptionist', tenantRoleId: 'role-desk' })).toMatchObject({ role: 'receptionist', name: 'Priya Nair', tenantRoleId: 'role-desk' });
    expect(inviteBody({ ...base, role: 'staff', providerId: 'p1', tenantRoleId: 'role-staff' })).toMatchObject({ role: 'staff', providerId: 'p1', name: null });
  });

  it('sends a branch only for the desk at a business with more than one', () => {
    expect(inviteBody({ ...base, role: 'receptionist', locationId: 'b2', multiBranch: true }).locationId).toBe('b2');
    expect(inviteBody({ ...base, role: 'receptionist', locationId: 'b2', multiBranch: false }).locationId).toBeNull();
    expect(inviteBody({ ...base, role: 'manager', locationId: 'b2', multiBranch: true, tenantRoleId: 'r' }).locationId).toBeNull();
  });

  it('leaves tenantRoleId out at a business that does not use roles', () => {
    expect(inviteBody({ ...base, role: 'receptionist' })).not.toHaveProperty('tenantRoleId');
  });

  it('is what the invite sheet sends — the sheet builds no body of its own', () => {
    const sheet = readFileSync(resolve(__dirname, 'TeamLogins.tsx'), 'utf8');
    expect(sheet).toMatch(/: inviteBody\(\{ phone: e164, role, providerId, locationId, multiBranch, name, /);
    // The old inline body named the kind for everyone, a manager included.
    expect(sheet).not.toMatch(/phone: e164,\n\s+role,\n/);
  });
});
