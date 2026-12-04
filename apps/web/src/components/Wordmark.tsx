// The product name beside the symbol (3 Dec 2026): "Rana" and رڼا, drawn as outlines so the Pashto reads
// the same on every phone, with or without a Pashto font. The ring under ڼ is the orange of what is missing.
// The link around it carries the accessible name; this drawing is hidden from screen readers.
import { WORDMARK } from './brand/rana-paths';
import { MISSING } from '@/lib/palette';
import styles from './Wordmark.module.css';

export function Wordmark({ compact = false, dark = false }: { compact?: boolean; dark?: boolean }) {
  const [, , w = 1, h = 1] = WORDMARK.viewBox.split(' ').map(Number);
  const height = compact ? 17 : 21;
  return (
    <svg
      className={styles.wordmark}
      viewBox={WORDMARK.viewBox}
      width={Math.round((w / h) * height)}
      height={height}
      aria-hidden="true"
      focusable="false"
    >
      <g fill={dark ? '#FFFFFF' : 'currentColor'}>
        {[...WORDMARK.latin, ...WORDMARK.pashto].map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      {WORDMARK.ring.map((d) => (
        <path key={d} d={d} fill={dark ? '#FF7A4D' : MISSING} />
      ))}
    </svg>
  );
}
