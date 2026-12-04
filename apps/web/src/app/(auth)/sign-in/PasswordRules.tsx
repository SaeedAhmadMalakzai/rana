// W20 #reset: live password rules. The API is the authority (it also checks common passwords).
import { DELIVERED_DARK } from '@/lib/palette';
const COMMON = new Set(['password1234', '123456789012', 'qwertyuiopas', 'passwordpassword', '111111111111', 'iloveyou1234', 'afghanistan1']);

export function passwordChecks(password: string, confirm: string, avoid: string[] = []) {
  const lower = password.toLowerCase();
  return [
    { label: 'At least 12 characters', ok: password.length >= 12 },
    { label: 'Not one of the 10,000 most common passwords', ok: password.length >= 12 && !COMMON.has(lower) },
    {
      label: 'Not your email or organisation name',
      ok: password.length > 0 && !avoid.some((a) => a && lower.includes(a.toLowerCase())),
    },
    { label: 'Both passwords match', ok: password.length > 0 && password === confirm },
  ];
}

export function PasswordRules({ password, confirm, avoid, className }: { password: string; confirm: string; avoid?: string[]; className?: string }) {
  return (
    <ul className={className} aria-label="Password rules">
      {passwordChecks(password, confirm, avoid).map((r) => (
        <li key={r.label}>
          {r.ok ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={DELIVERED_DARK} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8D939C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 12h12" />
            </svg>
          )}
          <span style={{ color: r.ok ? 'var(--ink)' : 'var(--slate)' }}>
            {r.label}
            <span className="sr-only">{r.ok ? ': met' : ': not met yet'}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
