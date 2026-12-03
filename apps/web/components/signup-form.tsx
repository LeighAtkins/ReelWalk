"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { signUp } from "@/app/auth-actions";
import { SubmitButton } from "@/components/submit-button";
import { ATTRIBUTION_KEYS, type Attribution } from "@/lib/attribution";

export function SignupForm({ attribution, next }: { next: string; attribution: Attribution | null }) {
  const [state, action] = useActionState(signUp, null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (state) errorRef.current?.focus(); }, [state]);
  return (
    <form action={action} className="auth-card" data-testid="signup-form">
      <input type="hidden" name="next" value={next} />
      {ATTRIBUTION_KEYS.map((key) => (attribution?.[key] ? <input key={key} type="hidden" name={key} value={attribution[key]} /> : null))}
      <label className="field">
        Your name
        <input className="text-input" name="name" defaultValue={state?.values.name ?? ""} autoComplete="name" required autoFocus maxLength={80} />
      </label>
      <label className="field">
        Studio or business name <span className="muted small">(optional)</span>
        <input className="text-input" name="studio" defaultValue={state?.values.studio ?? ""} autoComplete="organization" maxLength={80} placeholder="Northside Realty, Café Lumen…" />
      </label>
      <label className="field">
        Email
        <input className="text-input" name="email" defaultValue={state?.values.email ?? ""} type="email" maxLength={200} autoComplete="email" inputMode="email" required />
      </label>
      <label className="field">
        Password <span className="muted small">(8+ characters)</span>
        <input className="text-input" name="password" maxLength={200} type="password" autoComplete="new-password" minLength={8} required />
      </label>
      {state?.error ? (
        <p className="error small" role="alert" ref={errorRef} tabIndex={-1}>
          {state.error} {state.existing ? <Link className="link" href={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}>Sign in</Link> : null}
        </p>
      ) : null}
      <SubmitButton className="btn btn-block" pendingLabel="Creating your studio…">
        Create studio
      </SubmitButton>
      <p className="muted small" style={{ textAlign: "center" }}>
        Already have one?{" "}
        <Link href={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`} className="link">
          Sign in
        </Link>
      </p>
    </form>
  );
}
