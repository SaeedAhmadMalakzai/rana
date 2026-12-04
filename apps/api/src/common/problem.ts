/**
 * RFC 9457 problem details, as described in docs/API_CONTRACT.md.
 * Every error the API returns is one of these codes.
 */
export type ProblemCode =
  | 'validation'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'code_required'
  | 'code_invalid'
  | 'duplicate'
  | 'payload_too_large'
  | 'internal'
  | 'unavailable'
  | 'reauth_required'
  | 'client_id_reused';

/** An entry already in the ledger, named in a 409 duplicate problem. */
export interface EntryRef {
  id: string;
  reference: string;
}

/** Why a pledge named on a delivery line (or changed) is not open. */
export type PledgeNotOpenReason = 'withdrawn' | 'expired' | 'fulfilled' | 'draft' | 'other_org';

export interface FieldError {
  field: string;
  message: string;
  /** 409 duplicate: the entry already in the ledger (always the caller's own organisation). */
  duplicateOf?: EntryRef;
  reference?: string;
  itemCode?: string;
  quantity?: number;
  placeName?: string | null;
  deliveredOn?: string;
  recordedAt?: string;
  recordedBy?: string;
  recordedVia?: string | null;
  status?: string;
  /** 409 merged village: the village to use instead. */
  mergedInto?: { id: string; name: string; code: string | null; mergedBy: string | null; mergedAt: string | null };
  /** 409 closed emergency: when it was closed (timestamp) and the closing day in Kabul. */
  closedAt?: string | null;
  closedOn?: string | null;
  /** 409 pledge: why it cannot take this change or delivery. */
  reason?: PledgeNotOpenReason;
  /** 409 withdrawn pledge: who withdrew it (name; null when not recorded) and when (A-11). */
  withdrawnBy?: string | null;
  withdrawnAt?: string | null;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code: ProblemCode;
  errors?: FieldError[];
  /** 409 duplicate: the first entry already in the ledger (each `errors[]` item names its own). */
  duplicateOf?: EntryRef;
  /** 409 client_id_reused: the record this clientId already created (AND-R-1). */
  existing?: EntryRef;
}

// A reserved name (RFC 2606) until the project has a domain of its own: the type is an identifier, not a link.
export const PROBLEM_BASE = 'https://relief-ledger.example/problems/';

const DEFAULTS: Record<ProblemCode, { status: number; title: string }> = {
  validation: { status: 400, title: 'The request is not valid' },
  unauthenticated: { status: 401, title: 'Sign in required' },
  forbidden: { status: 403, title: 'You do not have access to this' },
  not_found: { status: 404, title: 'Not found' },
  conflict: { status: 409, title: 'This conflicts with the current state' },
  rate_limited: { status: 429, title: 'Too many requests' },
  code_required: { status: 401, title: 'A sign-in code is required' },
  code_invalid: { status: 401, title: 'The code is not valid' },
  duplicate: { status: 409, title: 'This looks like a duplicate' },
  payload_too_large: { status: 413, title: 'The upload is too large' },
  internal: { status: 500, title: 'Something went wrong on our side' },
  unavailable: { status: 503, title: 'The service is temporarily unavailable' },
  reauth_required: { status: 403, title: 'Sign in again to confirm this action' },
  client_id_reused: { status: 409, title: 'This clientId was already used for a different request' },
};

export class ApiError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  readonly title: string;
  readonly detail?: string;
  readonly errors?: FieldError[];
  /** Seconds, sent as the Retry-After header (rate limits, sign-in pause). */
  readonly retryAfter?: number;
  readonly duplicateOf?: EntryRef;
  readonly existing?: EntryRef;

  constructor(
    code: ProblemCode,
    opts: { detail?: string; errors?: FieldError[]; title?: string; status?: number; retryAfter?: number; duplicateOf?: EntryRef; existing?: EntryRef } = {},
  ) {
    const d = DEFAULTS[code];
    super(opts.detail ?? opts.title ?? d.title);
    this.code = code;
    this.status = opts.status ?? d.status;
    this.title = opts.title ?? d.title;
    this.detail = opts.detail;
    this.errors = opts.errors;
    this.retryAfter = opts.retryAfter;
    this.duplicateOf = opts.duplicateOf;
    this.existing = opts.existing;
  }

  toProblem(instance?: string): Problem {
    const p: Problem = { type: PROBLEM_BASE + this.code, title: this.title, status: this.status, code: this.code };
    if (this.detail) p.detail = this.detail;
    if (instance) p.instance = instance;
    if (this.errors && this.errors.length) p.errors = this.errors;
    if (this.duplicateOf) p.duplicateOf = this.duplicateOf;
    if (this.existing) p.existing = this.existing;
    return p;
  }
}

export const notFound = (what = 'This record'): ApiError => new ApiError('not_found', { detail: `${what} was not found.` });
export const forbidden = (detail?: string): ApiError => new ApiError('forbidden', { detail });
export const conflict = (detail: string, errors?: FieldError[]): ApiError => new ApiError('conflict', { detail, errors });
export const invalid = (errors: FieldError[], detail?: string): ApiError => new ApiError('validation', { errors, detail });
export const invalidField = (field: string, message: string): ApiError => invalid([{ field, message }], message);
