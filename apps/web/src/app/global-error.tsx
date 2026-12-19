'use client';

/** Last-resort boundary (replaces the root layout, so it cannot rely on providers or the stylesheet). */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#F5F7FA', color: '#172B3A', fontFamily: 'system-ui, sans-serif' }}>
        <main style={{ textAlign: 'center', padding: 24, maxWidth: 440 }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ fontSize: 14, lineHeight: 1.6, color: '#51616F', margin: 0 }}>
            The application hit an unexpected error. Try again; if the problem continues, contact IT support{error.digest ? ` and quote reference ${error.digest}` : ''}.
          </p>
          <button type="button" onClick={reset} style={{ marginTop: 20, height: 40, padding: '0 18px', borderRadius: 8, border: 0, background: '#12394A', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
