import type { Me, Role } from './api/types';

export const ROLE_LABEL: Record<Role, string> = {
  member: 'Member',
  org_admin: 'Organisation admin',
  coordinator: 'Coordinator',
  admin: 'Admin',
  applicant: 'Applicant',
};

export function isCoordinator(me: Pick<Me, 'user'> | null | undefined): boolean {
  return me?.user.role === 'coordinator' || me?.user.role === 'admin';
}

/** Joined by email code; no organisation rights until a coordinator decides the claim (decision 1). */
export function isApplicant(me: Pick<Me, 'user'> | null | undefined): boolean {
  return me?.user.role === 'applicant';
}

/** Where a signed-in account waits instead of using the workspace: an applicant, or an organisation not yet approved. */
export function waitsForApproval(me: Pick<Me, 'user' | 'org'> | null | undefined): boolean {
  return isApplicant(me) || me?.org?.status === 'pending';
}

/** A platform administrator (not a cluster coordinator): completes account deletions, merges organisations. */
export function isPlatformAdmin(me: Pick<Me, 'user'> | null | undefined): boolean {
  return me?.user.role === 'admin';
}

export function isOrgAdmin(me: Pick<Me, 'user'> | null | undefined): boolean {
  return me?.user.role === 'org_admin';
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]?.charAt(0) ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return (first + last).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
