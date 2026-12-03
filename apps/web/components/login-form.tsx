"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signIn } from "@/app/auth-actions";
import { SubmitButton } from "@/components/submit-button";

export function LoginForm({ next, initialError, deleted }: { next: string; initialError?: string; deleted?: string }) {
  const [state, action] = useActionState(signIn, null);
  const error = state?.error ?? initialError;
  return (
      <form action={action} className="auth-card" data-testid="login-form">
        <input type="hidden" name="next" value={next ?? "/"} />
        <label className="field">
          Email
          <input className="text-input" name="email" defaultValue={state?.email ?? ""} type="email" autoComplete="email" inputMode="email" required autoFocus />
        </label>
        <label className="field">
          Password
          <input className="text-input" name="password" type="password" autoComplete="current-password" required />
        </label>
        {error === "credentials" ? (
          <p className="error small" role="alert">
            That email and password do not match.
          </p>
        ) : null}
        {deleted === "1" || deleted === "shared" ? (
          <p className="small" role="status">
            {deleted === "shared" ? "Your account was deleted. Shared studios remain available to their other members." : "Your account and everything in it was deleted."}
          </p>
        ) : null}
        {error === "throttled" ? (
          <p className="error small" role="alert">
            Too many attempts. Wait fifteen minutes, then try again.
          </p>
        ) : null}
        {error === "demo" ? (
          <p className="error small" role="alert">
            The demo studio is not available right now.
          </p>
        ) : null}
        <SubmitButton className="btn btn-block" pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
        <p className="muted small" style={{ textAlign: "center" }}>
          New here?{" "}
          <Link href={next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`} className="link">
            Create your studio
          </Link>
        </p>
        <p className="muted small" style={{ textAlign: "center" }}>
          <Link href="/forgot" className="link">
            Forgot your password?
          </Link>
        </p>
      </form>
  );
}
