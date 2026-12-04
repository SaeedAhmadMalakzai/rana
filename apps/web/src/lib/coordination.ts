// Coordinator helpers for W14, W15 and W17. Pure; unit tested.
import type { Item, QueueEntry, VerificationLevel } from './api/types';

export type CheckTone = 'ok' | 'warn' | 'none';
export type Check = { key: string; name: string; detail: string; tone: CheckTone };

const isService = (code: string, items: Map<string, Item>): boolean => items.get(code)?.needRule === 'service';

/** Automatic checks for a queue entry, in the order shown on W15. */
export function entryChecks(e: QueueEntry, items: Map<string, Item>): Check[] {
  const where = e.place ? `${e.place.name}, ${e.districtName}` : e.districtName;
  const allService = e.lines.length > 0 && e.lines.every((l) => isService(l.itemCode, items));
  const checks: Check[] = [];
  checks.push(
    e.checks.gpsInsideDistrict === true
      ? { key: 'place', name: 'Place matches', detail: `Photo GPS points are inside ${e.districtName}.`, tone: 'ok' }
      : e.checks.gpsInsideDistrict === false
        ? { key: 'place', name: 'GPS outside the district', detail: `At least one photo was taken outside ${e.districtName}.`, tone: 'warn' }
        : { key: 'place', name: 'No GPS to check', detail: 'No photo carries a GPS point.', tone: 'none' },
  );
  checks.push(
    e.checks.photoCount > 0
      ? { key: 'photos', name: 'Photos attached', detail: `${e.checks.photoCount} ${e.checks.photoCount === 1 ? 'photo' : 'photos'} with the entry.`, tone: 'ok' }
      : { key: 'photos', name: 'No photos', detail: 'The entry has no photos.', tone: 'warn' },
  );
  if (allService) {
    checks.push({ key: 'gap', name: 'Service, no gap check', detail: 'Services are tracked but have no gap.', tone: 'none' });
  } else {
    checks.push(
      e.checks.overNeed
        ? { key: 'gap', name: 'More than the gap', detail: `The quantity is more than what was still missing in ${where}.`, tone: 'warn' }
        : { key: 'gap', name: 'Fits the gap', detail: `Within what was still missing in ${where}.`, tone: 'ok' },
    );
  }
  checks.push(
    e.checks.duplicateOf
      ? { key: 'duplicate', name: 'Possible duplicate', detail: 'Another entry has the same place, item and date with a similar quantity.', tone: 'warn' }
      : { key: 'duplicate', name: 'No duplicate found', detail: 'No other entry with the same place, item and date.', tone: 'ok' },
  );
  checks.push(
    e.hasSignedList
      ? { key: 'list', name: 'Signed list attached', detail: `${e.householdsReached.toLocaleString('en-US')} households reported; compare with the list.`, tone: 'ok' }
      : { key: 'list', name: 'No signed list', detail: 'Level 3 needs a signed distribution list.', tone: 'none' },
  );
  return checks;
}

/** The one-line flag under a queue row: the first warning, or "All checks passed". */
export function queueFlag(e: QueueEntry, items: Map<string, Item>): { text: string; tone: CheckTone } {
  if (e.status === 'flagged') return { text: e.flagReason ? `Disputed: ${e.flagReason}` : 'Disputed', tone: 'warn' };
  const checks = entryChecks(e, items);
  const warn = checks.find((c) => c.tone === 'warn');
  if (warn) return { text: warn.name, tone: 'warn' };
  if (checks.some((c) => c.key === 'gap' && c.tone === 'none')) return { text: 'Service, no gap check', tone: 'none' };
  return { text: 'All checks passed', tone: 'ok' };
}

export function hasWarning(e: QueueEntry, items: Map<string, Item>): boolean {
  return entryChecks(e, items).some((c) => c.tone === 'warn');
}

/**
 * Levels a coordinator may choose (contract v1.1): any level up to what the evidence supports,
 * and 4 (third-party confirmed). 2 needs a photo with GPS inside the district, 3 a signed list.
 */
export function allowedLevels(e: Pick<QueueEntry, 'checks' | 'hasSignedList'>): Record<VerificationLevel, boolean> {
  return {
    1: true,
    2: e.checks.gpsInsideDistrict === true,
    3: e.hasSignedList,
    4: true,
  };
}

/** Default choice: the highest level the evidence supports (never 4, which needs a monitor). */
export function suggestedLevel(e: Pick<QueueEntry, 'checks' | 'hasSignedList'>): VerificationLevel {
  const a = allowedLevels(e);
  return a[3] ? 3 : a[2] ? 2 : 1;
}

export const DISPUTE_REASONS = ['Count differs from list', 'Wrong place', 'Duplicate', 'Evidence unclear', 'Other'] as const;
