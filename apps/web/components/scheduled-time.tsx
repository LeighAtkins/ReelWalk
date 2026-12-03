"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toZonedLocal } from "@reelwalk/core";
import { rescheduleScheduledPost } from "@/app/scheduled-actions";

export function QueueRefresh({ due, publishing }: { due: number | null; publishing: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (due === null && !publishing) return;
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      router.refresh();
      timer = setTimeout(refresh, 10000);
    }
    function waitUntilDue() {
      const remaining = (due ?? Date.now()) - Date.now();
      if (remaining <= 0 || publishing) {
        refresh();
      } else {
        timer = setTimeout(waitUntilDue, Math.min(remaining, 2147483647));
      }
    }
    const remaining = due === null ? Infinity : due - Date.now();
    const delay = remaining <= 0 ? 10000 : Math.min(remaining, publishing ? 10000 : 2147483647);
    timer = setTimeout(waitUntilDue, delay);
    return () => clearTimeout(timer);
  }, [due, publishing, router]);
  return null;
}

export function ScheduledTime({ id, date }: { id: string; date: Date }) {
  const [local, setLocal] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [spacing, setSpacing] = useState(false);
  const [pending, start] = useTransition();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!open) return <button className="btn btn-quiet" onClick={() => { setLocal(toZonedLocal(date, zone)); setError(""); setSpacing(false); setOpen(true); }}>Change time</button>;
  return <form onSubmit={event => {
    event.preventDefault();
    start(async () => {
      try {
        const result = await rescheduleScheduledPost({ id, local, timeZone: zone, confirmSpacing: spacing });
        if (result.ok) setOpen(false);
        else { setError(result.error); setSpacing(Boolean(result.spacing)); }
      } catch { setError("Could not confirm the new time. Refresh and try again."); }
    });
  }}>
    <label>Post time ({zone})<input required type="datetime-local" value={local} onChange={event => { setLocal(event.target.value); setSpacing(false); setError(""); }} /></label>
    <button className="btn btn-quiet" disabled={pending}>{spacing ? "Change time anyway" : "Save time"}</button>
    <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => setOpen(false)}>Keep current time</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
