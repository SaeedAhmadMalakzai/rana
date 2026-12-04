// 404 for every route (W22): unknown page or record. Says where to go next.
import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicHeader } from '@/components/PublicHeader';
import { SystemState } from '@/components/states/SystemState';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <>
      <PublicHeader />
      <SystemState
        code={404}
        title="This page is not in the ledger"
        actions={
          <>
            <Link href="/search" className="btn btn-primary">
              Search
            </Link>
            <Link href="/emergencies" className="btn">
              All emergencies
            </Link>
          </>
        }
      >
        The link may be old, or the district or village was renamed in the 2026 boundaries. Search for it, or start from the emergencies.
      </SystemState>
    </>
  );
}
