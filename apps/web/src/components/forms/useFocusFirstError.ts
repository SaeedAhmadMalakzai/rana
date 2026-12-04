'use client';
import { useEffect, type RefObject } from 'react';

/** After a failed submit, move focus to the first invalid field in the form. */
export function useFocusFirstError(formRef: RefObject<HTMLElement | null>, attempt: number): void {
  useEffect(() => {
    if (!attempt) return;
    const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]');
    if (!el) return;
    if (el.getAttribute('role') === 'alert') el.setAttribute('tabindex', '-1');
    el.focus();
  }, [attempt, formRef]);
}
