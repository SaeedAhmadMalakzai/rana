// Evidence level pips (Foundations · Evidence levels). Decorative: always paired with text.
import type { VerificationLevel } from '@/lib/api/types';
import { DELIVERED, RULE } from '@/lib/palette';

interface PipsProps {
  level: VerificationLevel | number;
  width?: number;
  height?: number;
}

export function Pips({ level, width = 7, height = 12 }: PipsProps) {
  return (
    <span style={{ display: 'inline-flex', gap: 2 }} aria-hidden="true">
      {[1, 2, 3, 4].map((i) => (
        <span key={i} style={{ width, height, background: i <= level ? DELIVERED : RULE, display: 'inline-block' }} />
      ))}
    </span>
  );
}

export const LEVEL_NAMES: Record<number, string> = {
  1: 'Self-reported',
  2: 'Photo + GPS',
  3: 'Signed list',
  4: 'Third-party check',
};

export const LEVEL_LONG: Record<number, { name: string; how: string }> = {
  1: { name: 'Level 1 · Self-reported', how: 'Organisation entry only' },
  2: { name: 'Level 2 · Photo + GPS', how: 'Geotagged, dated photos' },
  3: { name: 'Level 3 · Signed list', how: 'Distribution list or partner check' },
  4: { name: 'Level 4 · Third-party', how: 'Independent monitor visit' },
};
