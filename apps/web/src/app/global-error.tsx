'use client';
// Last-resort error page when the root layout itself fails. Plain HTML, no imports beyond React.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" dir="ltr">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', color: '#0F1217' }}>
        <main style={{ maxWidth: 720, margin: '0 auto', padding: '96px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h1 style={{ margin: 0, fontSize: 32, fontWeight: 600, letterSpacing: '-0.03em' }}>Rana could not load</h1>
          <p style={{ margin: 0, fontSize: 17, lineHeight: 1.55, color: '#4B525C' }}>Please try again in a minute.</p>
          <p style={{ margin: 0 }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{ height: 40, padding: '0 16px', border: 0, borderRadius: 6, background: '#0F1217', color: '#FFFFFF', font: 'inherit', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
            >
              Try again
            </button>
          </p>
        </main>
      </body>
    </html>
  );
}
