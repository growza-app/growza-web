/**
 * What the invite sheet sends for a person who is not an owner.
 *
 * `manager` is never sent as `role`: the API keeps it out of the plain role list on purpose (a manager is treated as
 * an owner, Jira GRW-73) and refuses the whole request if it sees it. A manager is invited by naming a role that works
 * like one — `tenantRoleId` — and the API works the kind out from that. Sending both made "Invite someone → Manager"
 * fail with the validator's own words (QA, 2026-12-29).
 */
export type InviteKind = 'staff' | 'receptionist' | 'manager';

export interface InviteBody {
  phone: string;
  role?: 'staff' | 'receptionist';
  providerId: string | null;
  locationId: string | null;
  name: string | null;
  tenantRoleId?: string;
}

export function inviteBody(input: {
  phone: string;
  role: InviteKind;
  providerId: string | null;
  locationId: string | null;
  multiBranch: boolean;
  name: string;
  /** The role picked from the business's own roles; undefined when the business does not use roles. */
  tenantRoleId?: string;
}): InviteBody {
  const name = input.name.trim();
  return {
    phone: input.phone,
    ...(input.role === 'manager' ? {} : { role: input.role }),
    providerId: input.role === 'staff' ? input.providerId : null,
    locationId: input.role === 'receptionist' && input.multiBranch ? input.locationId : null,
    name: (input.role === 'receptionist' || input.role === 'manager') && name ? name : null,
    ...(input.tenantRoleId !== undefined ? { tenantRoleId: input.tenantRoleId } : {}),
  };
}
