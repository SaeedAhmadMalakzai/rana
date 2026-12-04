import { allowedPledge, OVER_NEED_MARGIN } from './pledges.service';

describe('over-need margin', () => {
  it('accepts what is missing plus 10 %, rounded down', () => {
    expect(OVER_NEED_MARGIN).toBe(0.1);
    expect(allowedPledge(10)).toBe(11);
    expect(allowedPledge(9)).toBe(9);
    expect(allowedPledge(3007)).toBe(3307);
    expect(allowedPledge(0)).toBe(0);
  });
});
