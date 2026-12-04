/**
 * Verification level, computed by the server (docs/API_CONTRACT.md):
 *  1 self-reported (default)
 *  2 at least one photo has GPS inside the district polygon (2 km buffer)
 *  3 a signed distribution list is attached
 *  4 a coordinator marked it third-party confirmed
 * The highest level whose condition holds wins.
 */
export type VerificationLevel = 1 | 2 | 3 | 4;

export interface Evidence {
  photoGpsInsideDistrict: boolean;
  hasSignedList: boolean;
  thirdPartyConfirmed: boolean;
}

export function computeLevel(e: Evidence): VerificationLevel {
  if (e.thirdPartyConfirmed) return 4;
  if (e.hasSignedList) return 3;
  if (e.photoGpsInsideDistrict) return 2;
  return 1;
}

/**
 * Contract v1.1 rule 3: a coordinator may lower the computed level, or set 4
 * (third-party confirmed). Raising to 2 or 3 without the evidence is refused.
 */
export function coordinatorLevel(computed: VerificationLevel, requested: VerificationLevel | undefined | null): VerificationLevel | 'needs_evidence' {
  if (requested === undefined || requested === null) return computed;
  if (requested === 4) return 4;
  if (requested <= computed) return requested;
  return 'needs_evidence';
}

/** Full status set (contract v1.1). */
export type DistributionStatus = 'pending_approval' | 'submitted' | 'verified' | 'flagged' | 'rejected' | 'withdrawn';

/** Statuses that count in the gap (delivered). */
export const COUNTED_STATUSES: readonly DistributionStatus[] = ['submitted', 'verified', 'flagged'];
export const isCounted = (s: DistributionStatus): boolean => COUNTED_STATUSES.includes(s);

/** Statuses the public can see (pending_approval stays inside the organisation). */
export const PUBLIC_STATUSES: readonly DistributionStatus[] = ['submitted', 'verified', 'flagged', 'rejected', 'withdrawn'];

const TRANSITIONS: Record<DistributionStatus, DistributionStatus[]> = {
  pending_approval: ['submitted', 'withdrawn'],
  submitted: ['verified', 'flagged', 'rejected', 'withdrawn'],
  flagged: ['verified', 'rejected', 'submitted', 'flagged', 'withdrawn'],
  verified: ['flagged', 'rejected', 'verified', 'withdrawn'],
  rejected: [],
  withdrawn: [],
};

export function canTransition(from: DistributionStatus, to: DistributionStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Organisations may edit their own entries only while pending approval, submitted or flagged. */
export const isEditable = (status: DistributionStatus): boolean => status === 'submitted' || status === 'flagged' || status === 'pending_approval';

/** Same org, place, item and day, and quantities within 5% of each other. */
export function isNearDuplicateQuantity(a: number, b: number): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) <= 0.05 * Math.max(a, b);
}

/** Pledge statuses: only open pledges count as promised; drafts are private to the organisation. */
export type PledgeStatus = 'draft' | 'open' | 'fulfilled' | 'withdrawn' | 'expired';
