import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Timeline } from "@reelwalk/core";
import type { SaveResult } from "@/lib/save-reel";

export type SaveStatus = "saved" | "unsaved" | "saving" | "error" | "conflict" | "signed-out";

/**
 * Saves the timeline and title shortly after each change. Saves go out one at
 * a time, each carrying the revision the previous one returned; if another tab
 * saved in between, the server refuses and the editor asks for a reload.
 */
export function useAutosave(reelId: string, initialRevision: number, timeline: Timeline, title: string) {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [message, setMessage] = useState<string | null>(null);
  const revision = useRef(initialRevision);
  const latest = useRef({ timeline, title });
  const saved = useRef({ timeline, title });
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const disposed = useRef(false);
  const blocked = useRef(false);
  const flushRef = useRef<() => Promise<boolean>>(async () => false);

  const flush = useCallback(async (pendingTimeline?: Timeline): Promise<boolean> => {
    // Durable request identities are dispatched synchronously, before React effects run.
    if (pendingTimeline) latest.current = { ...latest.current, timeline: pendingTimeline };
    clearTimeout(timer.current);
    while (inFlight.current) await inFlight.current;
    if (blocked.current) return false;
    const next = latest.current;
    if (next.timeline === saved.current.timeline && next.title === saved.current.title) {
      setStatus("saved"); setMessage(null);
      return true;
    }

    setStatus("saving");
    let ok = false;
    inFlight.current = (async () => {
      try {
        // The save API preserves omitted text fields for partial agent edits.
        // This editor sends full snapshots: removals need explicit nulls on the wire.
        const previousTexts = new Map(saved.current.timeline.texts.map(text => [text.id, text]));
        const texts = next.timeline.texts.map(text => {
          const removed = Object.keys(previousTexts.get(text.id) ?? {})
            .filter(key => text[key as keyof typeof text] === undefined).map(key => [key, null]);
          return { ...text, ...Object.fromEntries(removed) };
        });
        const response = await fetch(`/api/reels/${encodeURIComponent(reelId)}/save`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ revision: revision.current, timeline: { ...next.timeline, texts }, title: next.title }),
        });
        if (response.status === 401) {
          blocked.current = true;
          setStatus("signed-out");
          setMessage("Sign in in another tab, then retry saving here.");
          return;
        }
        if (response.status === 409) {
          const detail = await response.json().catch(() => null);
          blocked.current = true;
          setStatus("conflict");
          setMessage(detail?.message ?? "This reel changed in another tab.");
          return;
        }
        if (!response.ok && response.status !== 400 && response.status !== 403) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.message ?? `Save failed (HTTP ${response.status}).`);
        }
        const result = (await response.json()) as SaveResult;
        if (result.ok) {
          revision.current = result.revision;
          saved.current = next;
          ok = true;
          const pending = latest.current.timeline !== next.timeline || latest.current.title !== next.title;
          setStatus(pending ? "unsaved" : "saved");
          setMessage(null);
        } else {
          if (result.reason === "conflict" || result.reason === "missing") blocked.current = true;
          setStatus(result.reason === "conflict" || result.reason === "missing" ? "conflict" : "error");
          setMessage(result.message);
        }
      } catch (error) {
        setStatus("error");
        setMessage(
          navigator.onLine
            ? error instanceof Error ? error.message : "Could not reach ReelWalk. Try again."
            : "Could not save. Check your connection; changes are kept on this screen.",
        );
        // Try again by itself; a dropped connection or a server restart is usually brief.
        clearTimeout(timer.current);
        if (!blocked.current) timer.current = setTimeout(() => void flushRef.current(), 5000);
      }
    })();
    await inFlight.current;
    inFlight.current = null;
    // Changes made while that save was running go out next.
    if (ok && (latest.current.timeline !== saved.current.timeline || latest.current.title !== saved.current.title)) {
      return flush();
    }
    return ok;
  }, [reelId]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  useLayoutEffect(() => {
    latest.current = { timeline, title };
    if (timeline === saved.current.timeline && title === saved.current.title) return;
    if (disposed.current || blocked.current) return;
    setStatus("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  }, [timeline, title, flush]);

  // Leaving the page or switching apps on a phone: save now, not in 700 ms.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flush]);

  const dispose = useCallback(() => {
    disposed.current = true;
    blocked.current = true;
    clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (disposed.current) {
      disposed.current = false;
      blocked.current = false;
    }
    return dispose;
  }, [dispose]);

  const retry = async () => {
    if (status === "signed-out" && !disposed.current) blocked.current = false;
    return flush();
  };
  return { status, message, flush, retry, revision, dispose, saved };
}
