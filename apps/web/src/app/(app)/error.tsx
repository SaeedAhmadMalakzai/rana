'use client';
// Error inside a signed-in page: the workspace frame stays, the body shows the W22 500 state.
import { ErrorState } from '@/components/states/ErrorState';

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState {...props} embedded />;
}
