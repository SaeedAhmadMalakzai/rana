'use client';
// Error inside a public page: the header stays, the page body shows the W22 500 state.
import { ErrorState } from '@/components/states/ErrorState';

export default function ErrorPage(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState {...props} />;
}
