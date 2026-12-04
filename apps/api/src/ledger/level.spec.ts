import { canTransition, computeLevel, coordinatorLevel, isCounted, isEditable, isNearDuplicateQuantity } from './level';

describe('computeLevel', () => {
  const none = { photoGpsInsideDistrict: false, hasSignedList: false, thirdPartyConfirmed: false };

  it('is 1 (self-reported) without evidence', () => {
    expect(computeLevel(none)).toBe(1);
  });

  it('is 2 when a photo has GPS inside the district', () => {
    expect(computeLevel({ ...none, photoGpsInsideDistrict: true })).toBe(2);
  });

  it('is 3 when a signed list is attached, with or without photos', () => {
    expect(computeLevel({ ...none, hasSignedList: true })).toBe(3);
    expect(computeLevel({ ...none, hasSignedList: true, photoGpsInsideDistrict: true })).toBe(3);
  });

  it('is 4 only when a coordinator confirmed a third-party check', () => {
    expect(computeLevel({ ...none, thirdPartyConfirmed: true })).toBe(4);
    expect(computeLevel({ photoGpsInsideDistrict: true, hasSignedList: true, thirdPartyConfirmed: false })).toBe(3);
  });
});

describe('status rules', () => {
  it('only allows edits while submitted or flagged', () => {
    expect(isEditable('submitted')).toBe(true);
    expect(isEditable('flagged')).toBe(true);
    expect(isEditable('verified')).toBe(false);
    expect(isEditable('rejected')).toBe(false);
  });

  it('never leaves rejected', () => {
    expect(canTransition('rejected', 'verified')).toBe(false);
    expect(canTransition('submitted', 'verified')).toBe(true);
    expect(canTransition('verified', 'flagged')).toBe(true);
  });
});

describe('isNearDuplicateQuantity', () => {
  it('matches quantities within 5%', () => {
    expect(isNearDuplicateQuantity(100, 100)).toBe(true);
    expect(isNearDuplicateQuantity(100, 95)).toBe(true);
    expect(isNearDuplicateQuantity(100, 94)).toBe(false);
    expect(isNearDuplicateQuantity(0, 0)).toBe(false);
  });
});

describe('contract v1.1 statuses', () => {
  it('counts only submitted, verified and flagged entries in the gap', () => {
    expect(isCounted('submitted')).toBe(true);
    expect(isCounted('verified')).toBe(true);
    expect(isCounted('flagged')).toBe(true);
    expect(isCounted('pending_approval')).toBe(false);
    expect(isCounted('rejected')).toBe(false);
    expect(isCounted('withdrawn')).toBe(false);
  });

  it('lets a withdrawn or rejected entry go nowhere', () => {
    expect(canTransition('withdrawn', 'submitted')).toBe(false);
    expect(canTransition('rejected', 'withdrawn')).toBe(false);
    expect(canTransition('pending_approval', 'submitted')).toBe(true);
    expect(canTransition('verified', 'withdrawn')).toBe(true);
  });
});

describe('coordinatorLevel', () => {
  it('keeps the computed level when none is asked for', () => {
    expect(coordinatorLevel(3, undefined)).toBe(3);
  });
  it('allows lowering and allows 4 (third-party confirmed)', () => {
    expect(coordinatorLevel(3, 1)).toBe(1);
    expect(coordinatorLevel(1, 4)).toBe(4);
  });
  it('refuses raising to 2 or 3 without the evidence', () => {
    expect(coordinatorLevel(1, 2)).toBe('needs_evidence');
    expect(coordinatorLevel(2, 3)).toBe('needs_evidence');
  });
});
