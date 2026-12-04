// A headline figure, printed as it is (3 Dec 2026). It used to count up from 0 (22 Nov 2026); the audit
// found phones, screenshots and prints keeping "0 people killed" on the Kunar–Nangarhar page while the
// server had sent 1,986. Death tolls and other figures are never animated from zero now. The component
// and its props stay so every page that uses it keeps working.
import { countFrame, type CountFormat } from '@/lib/motion';

interface CountUpProps {
  value: number;
  format?: CountFormat;
  className?: string;
  /** Kept for the pages that pass it; there is no count any more. */
  start?: 'view' | 'load';
}

export function CountUp({ value, format = 'int', className }: CountUpProps) {
  return <span className={`count-up${className ? ` ${className}` : ''}`}>{countFrame(value, 1, format)}</span>;
}
