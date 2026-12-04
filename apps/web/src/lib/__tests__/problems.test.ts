import { describe, expect, it } from 'vitest';
import type { Problem } from '../api/types';
import { pledgeRef } from '../labels';
import { closedOn, duplicateMatch, mergedVillage, problemErrorMessage } from '../problems';

function problem(extra: Partial<Problem>): Problem {
  return { type: 't', title: 'This conflicts with the current state', status: 409, code: 'conflict', ...extra };
}

describe('problemErrorMessage', () => {
  it('words each pledge reason instead of the API sentence', () => {
    expect(problemErrorMessage({ field: 'lines[0].pledgeId', message: 'x', reason: 'withdrawn' })).toBe('This promise was withdrawn.');
    expect(problemErrorMessage({ field: 'status', message: 'x', reason: 'expired' })).toBe('This promise is past its date and has expired.');
    expect(problemErrorMessage({ field: 'status', message: 'x', reason: 'fulfilled' })).toBe('This promise is already fully delivered.');
    expect(problemErrorMessage({ field: 'status', message: 'x', reason: 'draft' })).toBe('This promise is still a draft. Publish it first.');
    expect(problemErrorMessage({ field: 'lines[1].pledgeId', message: 'x', reason: 'other_org' })).toBe('This promise belongs to another organisation.');
  });
  it('keeps the API message for unknown reasons and plain errors', () => {
    expect(problemErrorMessage({ field: 'status', message: 'Not open', reason: 'something_new' })).toBe('Not open');
    expect(problemErrorMessage({ field: 'quantity', message: 'Too many' })).toBe('Too many');
  });
  it('never shows the bare id of a merged village', () => {
    const e = { field: 'placeId', message: '4f1c0000-0000-4000-8000-000000000000', mergedInto: { id: 'p2', name: 'Noorgal centre', code: 'AF1514-0003' } };
    expect(problemErrorMessage(e)).toBe('Coordination merged this village into Noorgal centre (AF1514-0003).');
    expect(problemErrorMessage({ ...e, mergedInto: { id: 'p2', name: 'Wadir', code: null } })).toBe('Coordination merged this village into Wadir.');
  });
  it('gives the closing day of a closed emergency', () => {
    expect(problemErrorMessage({ field: 'emergencySlug', message: 'x', closedAt: '2024-04-29T19:30:00.000Z', closedOn: '2024-04-30' })).toBe(
      'This emergency was closed on 30 Apr 2024.',
    );
  });
});

describe('duplicateMatch', () => {
  it('reads duplicateOf at the top of the problem first', () => {
    const p = problem({ code: 'duplicate', duplicateOf: { id: 'a', reference: 'RL-25-006001' }, errors: [{ field: 'lines[0]', message: 'm', duplicateOf: { id: 'b', reference: 'RL-25-006002' } }] });
    expect(duplicateMatch(p)).toEqual({ id: 'a', reference: 'RL-25-006001' });
  });
  it('falls back to the first line that has one', () => {
    const p = problem({ code: 'duplicate', errors: [{ field: 'lines[0]', message: 'm' }, { field: 'lines[1]', message: 'm', duplicateOf: { id: 'b', reference: 'RL-25-006002' } }] });
    expect(duplicateMatch(p)).toEqual({ id: 'b', reference: 'RL-25-006002' });
  });
  it('reads the reference from the text of older API builds, without an id', () => {
    expect(duplicateMatch(problem({ code: 'duplicate', detail: 'Looks like RL-25-006007. Send confirmDuplicate: true.' }))).toEqual({ id: null, reference: 'RL-25-006007' });
    expect(duplicateMatch(problem({ code: 'duplicate' }))).toBeNull();
  });
});

describe('mergedVillage and closedOn', () => {
  it('find the structured parts of a 409', () => {
    const p = problem({ errors: [{ field: 'placeId', message: 'id', mergedInto: { id: 'p2', name: 'Wadir', code: 'AF1514-0011' } }] });
    expect(mergedVillage(p)).toEqual({ field: 'placeId', id: 'p2', name: 'Wadir', code: 'AF1514-0011' });
    expect(closedOn(p)).toBeNull();
    expect(closedOn(problem({ errors: [{ field: 'emergencySlug', message: 'm', closedOn: '2024-04-30' }] }))).toBe('2024-04-30');
    expect(mergedVillage(problem({}))).toBeNull();
  });
});

describe('pledgeRef', () => {
  it('uses the API reference when there is one', () => {
    expect(pledgeRef('d29cc161-85f8-5fa5-bb4d-326cf458d508', 'PL-25-001151')).toBe('PL-25-001151');
  });
  it('makes a short form from the id for older API builds', () => {
    expect(pledgeRef('d29cc161-85f8-5fa5-bb4d-326cf458d508')).toBe('PL-58D508');
  });
});
