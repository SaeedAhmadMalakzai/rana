import { describe, expect, it } from 'vitest';
import { deletionRequestSchema, joinVerifySchema, zodFieldErrors } from '../schemas';

describe('deletionRequestSchema', () => {
  it('needs the confirmation tick before anything is sent', () => {
    const r = deletionRequestSchema.safeParse({ confirm: false });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error)).toEqual({ confirm: 'Tick the box to confirm' });
  });

  it('trims the optional reason and leaves it out when empty', () => {
    expect(deletionRequestSchema.parse({ confirm: true, reason: '  Leaving  ' })).toEqual({ confirm: true, reason: 'Leaving' });
    expect(deletionRequestSchema.parse({ confirm: true })).toEqual({ confirm: true });
  });

  it('refuses a reason over 1,000 characters, as the API does', () => {
    expect(deletionRequestSchema.safeParse({ confirm: true, reason: 'x'.repeat(1000) }).success).toBe(true);
    const r = deletionRequestSchema.safeParse({ confirm: true, reason: 'x'.repeat(1001) });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error).reason).toMatch(/1,000/);
  });
});

describe('joinVerifySchema', () => {
  const joinId = '0b7c2a8e-4d3f-4a51-9f0e-6c1d2b3a4e5f';

  it('takes a join id and six digits', () => {
    expect(joinVerifySchema.safeParse({ joinId, code: '048213' }).success).toBe(true);
  });

  it('refuses a short code, letters or a made-up join id', () => {
    expect(joinVerifySchema.safeParse({ joinId, code: '04821' }).success).toBe(false);
    expect(joinVerifySchema.safeParse({ joinId, code: '04821a' }).success).toBe(false);
    expect(joinVerifySchema.safeParse({ joinId: '../auth/login', code: '048213' }).success).toBe(false);
  });
});
