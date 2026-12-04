import { describe, expect, it } from 'vitest';
import type { OrgClaim } from '../api/types';
import { claimChanges } from '../claims';

const base = {
  name: 'Hindu Kush Relief Committee',
  acronym: 'HKRC',
  type: 'national_ngo' as const,
  registrationNo: null,
  website: null,
  provinces: ['Kunar', 'Nangarhar'],
  networks: [],
  clusters: ['Shelter'],
  publicEmail: null,
};

function claim(proposed: Partial<OrgClaim['proposed']>, registry: Partial<OrgClaim['registry']> = {}): Pick<OrgClaim, 'proposed' | 'registry'> {
  return {
    proposed: { ...base, contactName: 'A. Applicant', ...proposed },
    registry: { ...base, id: 'o1', slug: 'hkrc', status: 'listed', contactName: null, ...registry },
  };
}

describe('claimChanges (decision 1)', () => {
  it('lists only the proposed values that differ from the record', () => {
    const changes = claimChanges(claim({ registrationNo: '1234', provinces: ['Kunar', 'Nangarhar', 'Laghman'] }));
    expect(changes.map((c) => c.field)).toEqual(['registrationNo', 'contactName', 'provinces']);
    expect(changes.find((c) => c.field === 'provinces')).toEqual({
      field: 'provinces',
      label: 'Provinces',
      proposed: 'Kunar, Nangarhar, Laghman',
      current: 'Kunar, Nangarhar',
    });
  });

  it('never offers an empty value in place of one the record has', () => {
    const changes = claimChanges(claim({ acronym: null, clusters: [] }, { acronym: 'HKRC', clusters: ['Shelter'], contactName: 'A. Applicant' }));
    expect(changes).toEqual([]);
  });

  it('words the type for people', () => {
    expect(claimChanges(claim({ type: 'international_ngo' }, { contactName: 'A. Applicant' }))[0]).toMatchObject({ field: 'type', proposed: 'International NGO' });
  });
});
