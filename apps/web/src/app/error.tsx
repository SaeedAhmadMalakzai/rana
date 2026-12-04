'use client';
// Unexpected error outside the public and signed-in groups (W22 500 state).
import { ErrorState } from '@/components/states/ErrorState';

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState {...props} />;
}
