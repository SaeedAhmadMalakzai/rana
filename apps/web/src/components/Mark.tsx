// Rana's symbol (3 Dec 2026, owner's pick: Rana, رڼا, "light"). Rays of light rise from the lower-left
// corner like bars of different lengths. The lowest ray is lit only part of the way: the rest of it, the
// open orange outline, is what is still missing. Path data: components/brand/rana-paths.ts.
//
// `animate` plays the one motion of the brand once, on page load: the rays rise one after another and
// the orange outline draws last (globals.css, .rana-rise). "Reduce motion" turns it off.
import { SYMBOL, SYMBOL_SMALL } from './brand/rana-paths';
import { DELIVERED, MISSING } from '@/lib/palette';

interface MarkProps {
  size?: number;
  dark?: boolean;
  animate?: boolean;
}

const DARK_RAY = '#8FA5FF';
const DARK_GAP = '#FF7A4D';

export function Mark({ size = 26, dark = false, animate = false }: MarkProps) {
  // Below 20 px the three-ray drawing keeps its gaps open.
  const s = size < 20 ? SYMBOL_SMALL : SYMBOL;
  const ray = dark ? DARK_RAY : DELIVERED;
  return (
    <svg
      width={size}
      height={size}
      viewBox={s.viewBox}
      aria-hidden="true"
      focusable="false"
      className={animate ? 'rana-rise' : undefined}
      style={{ flexShrink: 0 }}
    >
      {s.rays.map((d, i) => (
        <path key={d} d={d} fill={ray} className="rana-ray" style={animate ? { animationDelay: `${i * 70}ms` } : undefined} />
      ))}
      <path d={s.gap} fill="none" stroke={dark ? DARK_GAP : MISSING} strokeWidth={s.stroke} pathLength={1} className="rana-gap" />
    </svg>
  );
}
