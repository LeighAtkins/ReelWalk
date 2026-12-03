"use client";

import { useEffect } from "react";

export default function ExportError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="auth">
      <div className="auth-card" role="alert">
        <h1 style={{ fontSize: "1.25rem", margin: 0 }}>This export could not be opened</h1>
        <p className="muted small">Try loading this export again or return to export history.</p>
        <button type="button" className="btn btn-block" onClick={() => window.location.reload()}>
          Reload export
        </button>
        <button type="button" className="btn btn-quiet btn-block" onClick={reset}>
          Try again without reloading
        </button>
        <a className="link" href="/exports">View exports</a>
      </div>
    </main>
  );
}
