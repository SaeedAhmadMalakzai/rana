'use client';
// Side-menu link that marks itself as the current page.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

type Props = { href: string; match?: string; className?: string; ariaLabel?: string; children: ReactNode };

export function NavLink({ href, match, className, ariaLabel, children }: Props) {
  const path = usePathname() ?? '';
  const current = match ? new RegExp(`^${match}`).test(path) : path === href || path.startsWith(`${href}/`);
  return (
    <Link href={href} className={className} aria-current={current ? 'page' : undefined} aria-label={ariaLabel}>
      {children}
    </Link>
  );
}
