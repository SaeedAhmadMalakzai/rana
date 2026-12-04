// W17 applications (decision 1): which proposed values differ from the registry record, for a
// coordinator to accept field by field when someone claims an organisation that is already listed.
import type { ClaimField, OrgClaim } from './api/types';
import { ORG_TYPE_LABEL } from './labels';

export interface ClaimChange {
  field: ClaimField;
  label: string;
  proposed: string;
  current: string;
}

const FIELDS: { field: ClaimField; label: string }[] = [
  { field: 'name', label: 'Name' },
  { field: 'acronym', label: 'Acronym' },
  { field: 'type', label: 'Type' },
  { field: 'registrationNo', label: 'Registration no.' },
  { field: 'website', label: 'Website' },
  { field: 'contactName', label: 'Contact person' },
  { field: 'provinces', label: 'Provinces' },
  { field: 'networks', label: 'Networks' },
  { field: 'clusters', label: 'Clusters' },
  { field: 'publicEmail', label: 'Public email' },
];

function text(field: ClaimField, value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  if (field === 'type' && typeof value === 'string') return ORG_TYPE_LABEL[value as keyof typeof ORG_TYPE_LABEL] ?? value;
  return typeof value === 'string' ? value.trim() : '';
}

/** The proposed values that would change the record; empty proposals never replace a value. */
export function claimChanges(claim: Pick<OrgClaim, 'proposed' | 'registry'>): ClaimChange[] {
  const out: ClaimChange[] = [];
  for (const { field, label } of FIELDS) {
    const proposed = text(field, claim.proposed[field]);
    const current = text(field, claim.registry[field]);
    if (proposed && proposed !== current) out.push({ field, label, proposed, current });
  }
  return out;
}
