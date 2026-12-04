// Distribution history as a timeline. "rail" = W12 aside (left rule), "dots" = W24.
import type { HistoryEntry } from '@/lib/api/types';
import { fmtDayTime } from '@/lib/format';
import { changeText, historyText, historyTone } from '@/lib/history';
import styles from './History.module.css';

type Extra = { at: string; title: string; by: string; note?: string | null; tone?: 'alert' | 'blue' | 'ink' | 'pending' };

export function History({ entries, extra = [], variant }: { entries: HistoryEntry[]; extra?: Extra[]; variant: 'rail' | 'dots' }) {
  const all = [
    ...entries.map((h) => ({ at: h.at, kind: 'h' as const, h })),
    ...extra.map((e) => ({ at: e.at, kind: 'x' as const, e })),
  ].sort((a, b) => (variant === 'rail' ? b.at.localeCompare(a.at) : a.at.localeCompare(b.at)));
  if (!all.length) return <p className={styles.empty}>No history yet.</p>;
  return (
    <ol className={variant === 'rail' ? styles.rail : styles.dots}>
      {all.map((x, i) => {
        if (x.kind === 'x') {
          const tone = x.e.tone ?? 'ink';
          return (
            <li key={`x-${i}`} className={styles.item}>
              <span className={`${styles.dot} ${styles[tone]}`} aria-hidden="true" />
              {variant === 'dots' && i < all.length - 1 && <span className={styles.line} aria-hidden="true" />}
              <span className={styles.body}>
                {variant === 'rail' ? (
                  <>
                    <span className={styles.when}>{x.e.at ? fmtDayTime(x.e.at) : ''}</span>
                    <span className={styles.text}>
                      <strong>{x.e.by}</strong> {x.e.title}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={styles.title}>{x.e.title}</span>
                    <span className={styles.meta}>
                      {x.e.at ? `${fmtDayTime(x.e.at)} · ` : ''}
                      {x.e.by}
                    </span>
                  </>
                )}
                {x.e.note && <span className={styles.note}>{x.e.note}</span>}
              </span>
            </li>
          );
        }
        const h = x.h;
        const tone = historyTone(h.action);
        return (
          <li key={`h-${i}`} className={styles.item}>
            <span className={`${styles.dot} ${styles[tone]}`} aria-hidden="true" />
            {variant === 'dots' && i < all.length - 1 && <span className={styles.line} aria-hidden="true" />}
            <span className={styles.body}>
              {variant === 'rail' ? (
                <>
                  <span className={styles.when}>{fmtDayTime(h.at)}</span>
                  <span className={styles.text}>
                    <strong>{h.by}</strong> {historyText(h)}
                  </span>
                </>
              ) : (
                <>
                  <span className={styles.title}>{capital(historyText({ action: h.action, note: null }).replace(/\.$/, ''))}</span>
                  <span className={styles.meta}>
                    {fmtDayTime(h.at)} · {h.by}
                  </span>
                  {h.note && <span className={styles.note}>{h.note}</span>}
                </>
              )}
              {(h.changes ?? []).map((c, k) => {
                const t = changeText(c);
                return (
                  <span key={k} className={styles.diff}>
                    <del>{t.from}</del> → <ins>{t.to}</ins>
                  </span>
                );
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
