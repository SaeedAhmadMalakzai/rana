// Form-level problem line (role=alert) for errors that belong to no single field.
import type { Problem } from '@/lib/api/types';

export function FormProblem({ problem, id }: { problem: Problem | null; id?: string }) {
  if (!problem) return null;
  return (
    <p role="alert" id={id} className="form-problem" style={{ color: 'var(--orange-text)' }}>
      <strong>{problem.title}.</strong>
      {problem.detail ? ` ${problem.detail}` : ''}
    </p>
  );
}
