// Coordination pages (W13–W17) are for coordinators and admins only. The API enforces the
// role on every call; this check keeps organisation users from seeing empty coordinator screens.
import { notFound } from 'next/navigation';
import { authedGet } from '@/lib/api/server';
import type { Me } from '@/lib/api/types';
import { isCoordinator } from '@/lib/roles';

export default async function CoordinationLayout({ children }: { children: React.ReactNode }) {
  const me = await authedGet<Me>('/me');
  if (!isCoordinator(me)) notFound();
  return children;
}
