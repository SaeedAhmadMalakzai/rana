// Item icons drawn for ReliefLedger (design/canvas/ItemIcon.dc.html): 24 px grid, 1.6 px stroke.
import type { ItemIconKind } from '@/lib/api/types';

const PATHS: Record<ItemIconKind, string> = {
  tent: 'M2.5 19.5h19M4.5 19.5 12 5.5l7.5 14M12 5.5v3M9.2 19.5 12 13.5l2.8 6',
  kit: 'M3.5 9.5 12 5l8.5 4.5-8.5 4.5-8.5-4.5ZM3.5 9.5v6L12 20l8.5-4.5v-6M12 14v6',
  food: 'M8.5 3.5h7L14 7c3 1.4 4.5 4.3 4.5 8a5 5 0 0 1-5 5h-3a5 5 0 0 1-5-5c0-3.7 1.5-6.6 4.5-8L8.5 3.5ZM10 7h4M9.5 14h5',
  hygiene: 'M12 3c2.3 2.8 3.6 4.7 3.6 6.4a3.6 3.6 0 0 1-7.2 0C8.4 7.7 9.7 5.8 12 3ZM4.5 16.5h15v4h-15zM7 16.5v-1.5h10v1.5',
  blanket: 'M3.5 6.5h13a3 3 0 0 1 0 6h-13zM3.5 12.5h17v5h-17zM7 6.5v6M7 12.5v5',
  cash: 'M2.5 7h19v10h-19zM12 9.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8ZM5.5 7v10M18.5 7v10',
  winter: 'M8 3.5h5v8.5l5.6 2.6c1.2.6 1.9 1.7 1.9 3v2.9H5.5V11.5L8 9.5v-6ZM5.5 17h15M8 7h5',
  water: 'M12 3c3.6 4.4 5.8 7.6 5.8 10.7a5.8 5.8 0 0 1-11.6 0C6.2 10.6 8.4 7.4 12 3ZM9 14.5c.3 1.5 1.4 2.5 3 2.7',
  health: 'M9 3.5h6v5.5h5.5v6H15v5.5H9V15H3.5V9H9z',
  heat: 'M5 20.5h14M7 20.5v-9h10v9M9 11.5V9a3 3 0 0 1 6 0v2.5M12 14.5c1 .9 1.5 1.7 1.5 2.5a1.5 1.5 0 0 1-3 0c0-.8.5-1.6 1.5-2.5Z',
};

interface ItemIconProps {
  kind: ItemIconKind | string | undefined;
  size?: number;
  color?: string;
  className?: string;
}

export function ItemIcon({ kind, size = 24, color = 'currentColor', className }: ItemIconProps) {
  const d = PATHS[(kind as ItemIconKind) ?? 'kit'] ?? PATHS.kit;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <path d={d} />
    </svg>
  );
}
