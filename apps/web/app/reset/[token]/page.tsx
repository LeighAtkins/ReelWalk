import type { Metadata } from "next";
import Link from "next/link";
import { resetPassword } from "@/app/password-reset-actions";
import { BrandMark } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { openPasswordReset } from "@/lib/password-reset";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Choose a new password · ReelWalk" };

export default async function ResetPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const reset = await openPasswordReset(token);

  return (
    <main id="main-content" tabIndex={-1} className="auth">
      <header className="auth-brand">
        <span className="brand">
          <BrandMark />
          ReelWalk
        </span>
        <h1>Choose a new password.</h1>
        {reset ? <p className="muted">For {reset.user.email}. You are signed in on this device once it is saved; other devices are signed out.</p> : null}
      </header>

      {reset ? (
        <form action={resetPassword} className="auth-card" data-testid="reset-form">
          <input type="hidden" name="token" value={token} />
          <label className="field">
            New password <span className="muted small">(8+ characters)</span>
            <input className="text-input" name="password" type="password" autoComplete="new-password" maxLength={200} aria-describedby={error === "password" ? "password-error" : undefined} minLength={8} required autoFocus />
          </label>
          {error === "password" ? <p id="password-error" role="alert" className="error small">Use a password between 8 and 200 characters.</p> : null}
          <SubmitButton className="btn btn-block" pendingLabel="Saving…">
            Save and sign in
          </SubmitButton>
        </form>
      ) : (
        <section className="auth-card" data-testid="reset-expired">
          <p role="alert">This link has expired or was already used. Links work once, for an hour.</p>
          <Link href="/forgot" className="btn btn-block">
            Ask for a new link
          </Link>
        </section>
      )}
    </main>
  );
}
