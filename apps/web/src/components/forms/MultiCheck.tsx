'use client';
// A select-looking disclosure holding checkboxes (W07 provinces and clusters).
// Native <details>, so it opens with Enter/Space and works without extra ARIA.
import { useEffect, useRef } from 'react';
import styles from '@/app/(auth)/auth.module.css';

type Option = { value: string; label: string };
type Props = {
  id: string;
  name: string;
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  invalid?: boolean;
  describedBy?: string;
};

export function MultiCheck({ id, name, options, value, onChange, placeholder, invalid, describedBy }: Props) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (!el.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') {
          el.open = false;
          el.querySelector('summary')?.focus();
        }
        return;
      }
      if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  const chosen = options.filter((o) => value.includes(o.value)).map((o) => o.label);
  return (
    <details ref={ref} className={styles.multi} data-invalid={invalid || undefined}>
      <summary id={id} aria-describedby={describedBy}>
        <span className={chosen.length ? styles.multiValue : `${styles.multiValue} ${styles.multiPlaceholder}`}>
          {chosen.length ? chosen.join(', ') : placeholder}
        </span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className={styles.multiPanel} role="group" aria-labelledby={id}>
        {options.map((o) => (
          <label key={o.value}>
            <input
              type="checkbox"
              className="checkbox"
              name={name}
              value={o.value}
              checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
            />
            {o.label}
          </label>
        ))}
      </div>
    </details>
  );
}
