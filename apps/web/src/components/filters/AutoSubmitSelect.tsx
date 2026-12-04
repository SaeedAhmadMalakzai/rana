'use client';
// A native select inside a GET form that submits when it changes. Without JavaScript the form's
// own "Apply" button does the same.
import type { ChangeEvent } from 'react';

interface AutoSubmitSelectProps {
  name: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  className?: string;
}

export function AutoSubmitSelect({ name, label, value, options, className }: AutoSubmitSelectProps) {
  function handleChange(e: ChangeEvent<HTMLSelectElement>) {
    e.currentTarget.form?.requestSubmit();
  }
  return (
    <label className={className}>
      <span className="sr-only">{label}</span>
      <select name={name} defaultValue={value} onChange={handleChange} className="select input-36">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
