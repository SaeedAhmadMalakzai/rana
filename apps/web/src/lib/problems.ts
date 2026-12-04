// Words for the structured parts of API problems (contract rows of 2026-11-20), so the
// web never shows a bare id or a sentence written for developers.
import type { PledgeConflictReason, Problem, ProblemError } from './api/types';
import { fmtDate } from './format';

const PLEDGE_REASON: Record<PledgeConflictReason, string> = {
  withdrawn: 'This promise was withdrawn.',
  expired: 'This promise is past its date and has expired.',
  fulfilled: 'This promise is already fully delivered.',
  draft: 'This promise is still a draft. Publish it first.',
  other_org: 'This promise belongs to another organisation.',
};

/** The message to show for one `errors[]` item. */
export function problemErrorMessage(e: ProblemError): string {
  if (e.mergedInto) {
    return `Coordination merged this village into ${e.mergedInto.name}${e.mergedInto.code ? ` (${e.mergedInto.code})` : ''}.`;
  }
  if (e.closedOn) return `This emergency was closed on ${fmtDate(e.closedOn)}.`;
  if (e.reason && e.reason in PLEDGE_REASON) return PLEDGE_REASON[e.reason as PledgeConflictReason];
  return e.message;
}

/** The entry a 409 duplicate matched, from the structured field (top level first, then the lines). */
export function duplicateMatch(problem: Problem): { id: string | null; reference: string } | null {
  const match = problem.duplicateOf ?? problem.errors?.find((e) => e.duplicateOf)?.duplicateOf;
  if (match) return { id: match.id, reference: match.reference };
  // Older API builds named the entry only in the text.
  const ref = /RL-\d{2}-\d+/.exec(`${problem.detail ?? ''} ${problem.errors?.map((e) => e.message).join(' ') ?? ''}`)?.[0];
  return ref ? { id: null, reference: ref } : null;
}

/** The village a 409 said was merged, if any. */
export function mergedVillage(problem: Problem): { field: string; id: string; name: string; code: string | null } | null {
  const e = problem.errors?.find((x) => x.mergedInto);
  return e?.mergedInto ? { field: e.field, ...e.mergedInto } : null;
}

/** The closing day of a closed emergency (409), if any. */
export function closedOn(problem: Problem): string | null {
  return problem.errors?.find((x) => x.closedOn)?.closedOn ?? null;
}
