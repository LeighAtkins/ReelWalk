"use client";

import { useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { respondReview } from "@/app/campaigns/actions";

export function ReviewForm({ token, requestKey }: { token: string; requestKey: string }) {
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  return <form className="stack" action={async form => {
    if (!name.trim()) { setError("Enter your name."); nameField.current?.focus(); return; }
    if (form.get("decision") === "comment" && !comment.trim()) {
      setError("Describe the change you want.");
      field.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await respondReview(form);
      if (result?.error) { setError(result.error); requestAnimationFrame(() => (result.field === "name" ? nameField : result.field === "comment" ? field : summary).current?.focus()); }
    } catch (error) {
      unstable_rethrow(error);
      setError("Could not send your response. Check your connection and try again.");
      requestAnimationFrame(() => summary.current?.focus());
    } finally { setBusy(false); }
  }}>
    <input type="hidden" name="token" value={token} /><input type="hidden" name="requestKey" value={requestKey} />
    <label className="field">Your name<input ref={nameField} className="text-input" name="name" required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field">Comment<textarea ref={field} className="text-input" name="message" rows={4} maxLength={1200} value={comment} onChange={e => setComment(e.target.value)} /></label>
    <p ref={summary} hidden={!error} tabIndex={-1} role="alert">{error}</p>
    <button className="btn btn-quiet" name="decision" value="comment" disabled={busy}>Request a change</button>
    <button className="btn" name="decision" value="approve" disabled={busy}>Approve this exact version</button>
  </form>;
}
