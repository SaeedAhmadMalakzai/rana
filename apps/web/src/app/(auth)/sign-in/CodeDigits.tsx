'use client';
// The six one-digit boxes of an emailed code (W20 #code). Shared by sign-in and the join request.
// Typing or pasting fills the boxes from the one in focus; arrows and backspace move between them.
import { useEffect, useRef } from 'react';
import styles from '../auth.module.css';

export const CODE_LENGTH = 6;
export const EMPTY_CODE: readonly string[] = Array.from({ length: CODE_LENGTH }, () => '');

interface Props {
  digits: readonly string[];
  onChange: (digits: string[]) => void;
  invalid: boolean;
  disabled: boolean;
  /** Id of the error message, when there is one. */
  describedBy?: string;
  /** The first box takes focus whenever this changes (a new code was sent). */
  focusKey: string;
}

export function CodeDigits({ digits, onChange, invalid, disabled, describedBy, focusKey }: Props) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    inputs.current[0]?.focus();
  }, [focusKey]);

  function setFrom(index: number, raw: string) {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      onChange(digits.map((v, i) => (i === index ? '' : v)));
      return;
    }
    const out = [...digits];
    for (let k = 0; k < clean.length && index + k < CODE_LENGTH; k++) out[index + k] = clean.charAt(k);
    onChange(out);
    inputs.current[Math.min(CODE_LENGTH - 1, index + clean.length)]?.focus();
  }

  function onKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      e.preventDefault();
      inputs.current[index + 1]?.focus();
    }
  }

  return (
    <fieldset className={styles.code} aria-describedby={describedBy}>
      <legend className="sr-only">6-digit code</legend>
      {digits.map((v, i) => (
        <input
          key={i}
          ref={(el) => {
            inputs.current[i] = el;
          }}
          className={styles.digit}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          pattern="[0-9]*"
          maxLength={i === 0 ? CODE_LENGTH : 1}
          value={v}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid ? true : undefined}
          onChange={(e) => setFrom(i, e.target.value)}
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={(e) => {
            e.preventDefault();
            setFrom(i, e.clipboardData.getData('text'));
          }}
          onFocus={(e) => e.target.select()}
          disabled={disabled}
        />
      ))}
    </fieldset>
  );
}
