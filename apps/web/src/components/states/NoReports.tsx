// The honest state while nothing is recorded (22 Nov 2026; accuracy pass the same day). The page shows
// the estimated need, and this says once that ReliefLedger cannot tell how much of it was met: aid may
// well have been delivered, it is just not recorded here. It never calls the need "missing".
import Link from 'next/link';

interface NoReportsProps {
  /** "for this emergency", "in Asadabad". */
  where: string;
  /** One line, for lists and side columns. */
  compact?: boolean;
  /** A closed emergency: past tense, and only deliveries made before closing can still be sent in. */
  closed?: boolean;
  /** Where the damage figures come from, e.g. "OCHA incident records, 31 Aug 2025 to 1 Sep 2025". */
  source?: string | null;
}

export function NoReports({ where, compact = false, closed = false, source }: NoReportsProps) {
  if (compact) {
    return closed ? (
      <p className="caption">Rana has no deliveries or promises recorded {where}.</p>
    ) : (
      <p className="caption">
        No organisation has reported deliveries or promises {where} yet. <Link href="/sign-in#join">Register your organisation</Link> to report
        what you deliver.
      </p>
    );
  }
  const from = source ? `the damage figures (${source})` : 'the damage figures';
  return (
    <div className="callout">
      <p>
        <strong>Rana has no deliveries or promises recorded {where}</strong>, so it cannot say how much of the need {closed ? 'was' : 'is'}{' '}
        met. The figures here are the estimated need, worked out from {from} with the item catalogue&apos;s need rules.
      </p>
      <p className="caption">
        {closed ? (
          <>
            Did your organisation respond? <Link href="/sign-in#join">Register</Link> or <Link href="/sign-in">sign in</Link> to send the
            deliveries you made before it closed for approval.
          </>
        ) : (
          <>
            Working here? <Link href="/sign-in#join">Register your organisation</Link> or <Link href="/sign-in">sign in</Link> to record deliveries
            and promises; they appear here once recorded.
          </>
        )}
      </p>
    </div>
  );
}
