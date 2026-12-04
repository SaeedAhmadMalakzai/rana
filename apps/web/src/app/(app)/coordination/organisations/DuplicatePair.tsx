'use client';
// W17 "Same organisation, different spellings" (W-24): one suspected pair at a time. An administrator
// merges the duplicate into the record chosen to keep; the API refuses a duplicate that holds records.
// "Next pair" stores nothing (the API has no "not the same" decision).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RegistryDuplicatePair } from '@/lib/api/types';
import { bff } from '@/lib/client';
import { fmt } from '@/lib/format';
import styles from './registry.module.css';

type Props = { pair: RegistryDuplicatePair; index: number; total: number; canMerge: boolean; nextHref: string };

export function DuplicatePair({ pair, index, total, canMerge, nextHref }: Props) {
  const router = useRouter();
  const sides = [pair.a, pair.b];
  // Keep the record that holds more (a member's own record first).
  const preferred = [...sides].sort((x, y) => Number(y.status !== 'listed') - Number(x.status !== 'listed') || y.records - x.records)[0]!;
  const [keep, setKeep] = useState(preferred.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const kept = sides.find((o) => o.id === keep) ?? preferred;
  const other = sides.find((o) => o.id !== kept.id)!;

  async function merge() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await bff(`/organisations/${encodeURIComponent(other.id)}/merge`, { method: 'POST', body: { intoId: kept.id } });
    setBusy(false);
    if (!res.ok) {
      setError(res.problem.detail ? `${res.problem.title}. ${res.problem.detail}` : res.problem.title);
      return;
    }
    setDone(`${other.name} was merged into ${kept.name}. The other spelling stays searchable.`);
    router.refresh();
  }

  return (
    <div className={styles.dup}>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Spellings found, scrolls sideways">
        <table className={styles.dupTable}>
          <thead>
            <tr className={`${styles.dupGrid} ${styles.thead}`}>
              <th scope="col">
                <span className="sr-only">Keep</span>
              </th>
              <th scope="col">Spelling found</th>
              <th scope="col">Seen in</th>
              <th scope="col" className={styles.dupNum}>
                Rows
              </th>
            </tr>
          </thead>
          <tbody>
            {sides.map((o) => (
              <tr key={o.id} className={`${styles.dupGrid} ${styles.row}`}>
                <td>
                  <input
                    type="radio"
                    id={`keep-${o.id}`}
                    name={`keep-${index}`}
                    className={styles.dupRadio}
                    checked={keep === o.id}
                    onChange={() => setKeep(o.id)}
                  />
                </td>
                <td>
                  <label htmlFor={`keep-${o.id}`} className={styles.dupName}>
                    {o.name}
                    {o.acronym ? ` (${o.acronym})` : ''}
                  </label>
                  {keep === o.id && <span className={styles.dupKeep}> · keep this record</span>}
                </td>
                <td className={styles.small}>{o.status === 'listed' ? '3W lists' : '3W lists, Rana member'}</td>
                <td className={styles.dupNum}>{fmt(o.records)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.dupFoot}>
        <span className={styles.footnote}>
          Match: {pair.similarityPct}% name similarity{pair.sameAcronym ? ', same acronym' : ''}. Pair {fmt(index)} of {fmt(total)}.
        </span>
        <div className={styles.dupButtons}>
          <Link href={nextHref} className="btn btn-sm">
            Next pair
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!canMerge || busy}
            aria-describedby={canMerge ? undefined : 'merge-hint'}
            onClick={() => void merge()}
          >
            {busy ? 'Merging…' : 'Merge into one'}
          </button>
        </div>
      </div>
      {!canMerge && (
        <span id="merge-hint" className={styles.footnote}>
          Only an administrator can merge organisations, and only a record that holds no entries.
        </span>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.done}>
        {done}
      </p>
    </div>
  );
}
