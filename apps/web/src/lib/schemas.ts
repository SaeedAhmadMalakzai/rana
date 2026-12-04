// Form validation that mirrors the API contract. The API stays the authority;
// these rules catch mistakes before a round trip on a slow connection.
import { z } from 'zod';
import type { Problem } from './api/types';

// No runtime code generation: zod otherwise probes `Function('')`, which the content security
// policy refuses (no 'unsafe-eval' in production, SEC-19) and reports as a violation.
z.config({ jitless: true });

const today = (): string => new Date().toISOString().slice(0, 10);

export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date');
const pcode = z.string().regex(/^AF\d{2,4}$/, 'Choose a district');
const qty = z
  .number({ error: 'Enter a whole number' })
  .int('Enter a whole number')
  .positive('Enter a number above 0');

export const loginSchema = z.object({
  email: z.email('Enter your work email'),
  password: z.string().min(1, 'Enter your password').max(200),
  keep: z.boolean().default(false),
});

export const verifySchema = z.object({
  challengeId: z.string().min(1).max(200),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  keep: z.boolean().default(false),
});

export const resendSchema = z.object({ challengeId: z.string().min(1).max(200) });

/** Account deletion request (`POST /me/deletion-request`): a deliberate confirmation and an optional reason. */
export const deletionRequestSchema = z.object({
  confirm: z.literal(true, { error: 'Tick the box to confirm' }),
  reason: z.string().trim().min(1).max(1000, 'Keep the reason under 1,000 characters').optional(),
});

/** Join step 2 (decision 2): the code mailed to the applicant. */
export const joinVerifySchema = z.object({
  joinId: z.uuid(),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const passwordRule = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(200, 'Use at most 200 characters');

export const orgTypes = [
  'national_ngo',
  'international_ngo',
  'un_agency',
  'red_cross_red_crescent',
  'government',
  'private_sector',
  'coordination',
] as const;

/** W07 "Your role" is a job title (v1.1 User.jobTitle), not the access role. */
export const JOB_TITLES = [
  { value: 'Data officer', label: 'Data officer: reports and uploads' },
  { value: 'Field staff', label: 'Field staff: phone app only' },
  { value: 'Manager', label: 'Manager: approves entries' },
  { value: 'Admin', label: 'Admin: manages users' },
] as const;

/** Networks the join board offers; the API takes ACBAR | ANCB | AWN | other (AWN added for W-18). */
export const NETWORKS = [
  { value: 'ACBAR', label: 'ACBAR member' },
  { value: 'AWN', label: 'AWN member' },
  { value: '', label: 'None' },
] as const;

export const CLUSTERS = [
  'Shelter and NFI',
  'Food security',
  'Health',
  'Nutrition',
  'Protection',
  'Water, sanitation and hygiene',
  'Education',
] as const;

const phoneRule = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ]{6,20}$/, 'Enter a phone number with country code');

export const joinSchema = z.object({
  orgName: z.string().trim().min(2, 'Enter the registered name').max(200),
  acronym: z.string().trim().max(40).optional(),
  orgType: z.enum(orgTypes, { error: 'Choose a type' }).exclude(['coordination']),
  registrationNo: z.string().trim().max(80).optional(),
  website: z.url('Enter a full web address, starting https://').optional(),
  contactName: z.string().trim().min(2, 'Enter your name').max(120),
  jobTitle: z.string().trim().max(80).optional(),
  email: z.email('Enter a work email'),
  phone: phoneRule.optional(),
  password: passwordRule,
  provinces: z.array(z.string().regex(/^AF\d{2}$/)).min(1, 'Choose at least one province').max(34),
  networks: z.array(z.enum(['ACBAR', 'ANCB', 'AWN', 'other'])).optional(),
  clusters: z.array(z.string().max(80)).max(12).optional(),
  existingOrgId: z.string().optional(),
  consent: z.literal(true, { error: 'Confirm what will be public' }),
});

/** Join step 1 again (`POST /auth/join/resend`): a new code for the same application. */
export const joinResendSchema = z.object({ joinId: z.uuid() });

/**
 * Joining after Google confirmed the email (contract 2026-11-21): the same form without the email
 * (it comes from Google, in an httpOnly cookie) and without a password (one can be set later).
 */
export const googleJoinSchema = joinSchema.omit({ email: true, password: true });

export const acceptInvitationSchema = z
  .object({ token: z.string().min(20, 'This link is not complete'), name: z.string().trim().min(2, 'Enter your name').max(120).optional(), password: passwordRule, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], error: 'The two passwords differ' });

export const forgotSchema = z.object({ email: z.email('Enter your work email') });
export const resetSchema = z
  .object({ token: z.string().min(1), password: passwordRule, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], error: 'The two passwords differ' });

export const pledgeSchema = z.object({
  clientId: z.uuid(),
  emergencySlug: z.string().min(1, 'Choose an emergency'),
  districtPcode: pcode,
  placeId: z.string().optional(),
  lines: z.array(z.object({ itemCode: z.string().min(1, 'Choose an item'), quantity: qty })).min(1).max(10),
  expectedBy: dateString.refine((d) => d >= today(), 'Choose a date from today on').optional(),
  force: z.boolean().optional(),
  reason: z.string().max(500).optional(),
});

export const distributionSchema = z.object({
  clientId: z.uuid(),
  emergencySlug: z.string().min(1, 'Choose an emergency'),
  districtPcode: pcode,
  placeId: z.string().optional(),
  newPlace: z.object({ name: z.string().trim().min(2, 'Enter the village name').max(120) }).optional(),
  deliveredOn: dateString.refine((d) => d <= today(), 'The date cannot be in the future'),
  householdsReached: qty,
  lines: z
    .array(
      z.object({
        itemCode: z.string().min(1, 'Choose an item'),
        quantity: qty,
        pledgeId: z.string().optional(),
      }),
    )
    .min(1, 'Add at least one item')
    .max(10, 'Up to 10 items per entry'),
  photoUploadIds: z.array(z.string()).max(6, 'Up to 6 photos').optional(),
  signedListUploadId: z.string().optional(),
  gps: z.object({ lon: z.number(), lat: z.number(), accuracyM: z.number() }).optional(),
  note: z.string().max(500, 'Keep the note under 500 characters').optional(),
  confirmDuplicate: z.boolean().optional(),
  confirmDistinctPlace: z.boolean().optional(),
  reached: z
    .object({
      families: qty,
      women: z.number().int().min(0).optional(),
      men: z.number().int().min(0).optional(),
      girls: z.number().int().min(0).optional(),
      boys: z.number().int().min(0).optional(),
      femaleHeadedFamilies: z.number().int().min(0).optional(),
      peopleWithDisabilities: z.number().int().min(0).optional(),
    })
    .optional(),
  submitForApproval: z.boolean().optional(),
});

export const figuresSchema = z.object({
  killed: z.number().int().min(0),
  injured: z.number().int().min(0),
  families: z.number().int().min(0),
  people: z.number().int().min(0),
  homesDestroyed: z.number().int().min(0),
  homesDamaged: z.number().int().min(0),
});

export const hazards = [
  'earthquake',
  'flood',
  'avalanche',
  'landslide',
  'extreme_cold',
  'storm',
  'drought',
  'fire',
  'extreme_heat',
  'pest',
  'other',
] as const;

export const emergencySchema = z.object({
  title: z.string().trim().min(3, 'Enter the public name').max(140),
  hazard: z.enum(hazards),
  startedOn: dateString,
  glide: z.string().trim().max(40).optional(),
  usgsId: z.string().trim().max(40).optional(),
  description: z.string().trim().min(1, 'Describe what happened').max(4000),
  districtPcodes: z.array(z.string()).min(1, 'Choose at least one district'),
  epicentre: z.object({ lon: z.number(), lat: z.number() }).optional(),
  figures: figuresSchema.optional(),
});

export const assessmentSchema = z.object({
  clientId: z.uuid(),
  emergencySlug: z.string().min(1),
  districtPcode: pcode,
  placeId: z.string().optional(),
  newPlace: z.object({ name: z.string().trim().min(2).max(120) }).optional(),
  assessedOn: dateString.refine((d) => d <= today(), 'The date cannot be in the future'),
  families: z.number().int().min(0),
  people: z.number().int().min(0).optional(),
  homesDestroyed: z.number().int().min(0),
  homesDamaged: z.number().int().min(0),
  killed: z.number().int().min(0).optional(),
  injured: z.number().int().min(0).optional(),
  priorityNeeds: z.array(z.string()),
  note: z.string().max(1000).optional(),
});

export const itemPatchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  shortName: z.string().trim().min(1).max(40).optional(),
  needRule: z
    .enum(['per_family', 'per_person', 'per_destroyed_home', 'per_damaged_home', 'per_destroyed_home_person', 'service'])
    .optional(),
  needFactor: z.number().int().min(0, 'Enter 0 or more').max(1000).optional(),
  standard: z.string().trim().max(300).nullable().optional(),
  unitCostUsdCents: z.number().int().min(0).nullable().optional(),
  inGrid: z.boolean().optional(),
  status: z.enum(['draft', 'approved']).optional(),
});

/** PATCH /me (W21). Mirrors PatchMeInput; an empty phone or job title clears it. */
/** W21, organisation admins: the organisation's public contact address (`PATCH /org/profile`); empty removes it. */
export const publicEmailSchema = z.object({
  publicEmail: z.union([z.literal(''), z.email('Enter an email address, or leave it empty').max(254)]),
});

export const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(120, 'Use at most 120 characters'),
  jobTitle: z.string().trim().max(120, 'Use at most 120 characters').optional(),
  phone: z
    .string()
    .trim()
    .max(40, 'Use at most 40 characters')
    .regex(/^(\+?[0-9 ()-]{6,40})?$/, 'Enter a phone number with country code')
    .optional(),
});

/** POST /org/invitations (W21). Mirrors InvitationInput. */
export const inviteSchema = z.object({
  email: z.email('Enter a work email').max(254),
  name: z.string().trim().min(1, 'Enter their name').max(120, 'Use at most 120 characters'),
  jobTitle: z.string().trim().max(120, 'Use at most 120 characters').optional(),
  role: z.enum(['member', 'org_admin'], { error: 'Choose the access' }),
});

export const passwordChangeSchema = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: passwordRule, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], error: 'The two passwords differ' });

/** Zod issue path → contract field path: ["lines", 0, "quantity"] → "lines[0].quantity". */
export function fieldPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, part) => {
    if (typeof part === 'number') return `${acc}[${part}]`;
    const key = String(part);
    return acc ? `${acc}.${key}` : key;
  }, '');
}

/** First message per field from a zod error. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = fieldPath(issue.path);
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export function validationProblem(error: z.ZodError): Problem {
  return {
    type: 'https://relief-ledger.example/problems/validation',
    title: 'Some fields need a fix',
    status: 400,
    code: 'validation',
    errors: error.issues.map((i) => ({ field: fieldPath(i.path), message: i.message })),
  };
}
