"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { deliveryIntent } from "@/lib/delivery-intent";

import type { PostStep } from "@/lib/posting";

type Kind = "reel" | "story" | "schedule";
export type SubmittedOptions = { audio?: unknown; aiGenerated?: boolean; story?: boolean };
export const DeliveryLock = createContext<(kind: Kind, locked: boolean, saved?: SubmittedOptions) => void>(() => {});

function safeSessionStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

export function useDeliveryIntent<T extends SubmittedOptions & { jobId: string; requestId?: string }, R extends PostStep | { ok: boolean }>(
  jobId: string, kind: Kind, send: (input: T) => Promise<R>, onStart: (input?: T) => void,
  onResult: (result: R, input: T) => void, onError: () => void, onResume?: (step: PostStep) => void,
) {
  const lock = useContext(DeliveryLock);
  const busy = useRef(false);
  const [unresolved, setUnresolved] = useState(false);
  const requestId = useRef<string | undefined>(undefined);
  const reconcile = useCallback((step: PostStep) => {
    const pending = deliveryIntent<T>(jobId, kind, safeSessionStorage()).reconcile(requestId.current, step);
    setUnresolved(pending);
    if (!pending) lock(kind, false);
  }, [jobId, kind, lock]);
  const callbacks = useRef({ onStart, onResult, onError, onResume });
  useEffect(() => { callbacks.current = { onStart, onResult, onError, onResume }; });
  const run = useCallback(async (build?: () => Promise<T | null>) => {
    if (busy.current) return;
    busy.current = true;
    let pending = false;
    try {
      const intent = deliveryIntent<T>(jobId, kind, safeSessionStorage());
      const saved = intent.read();
      if (!saved && !build) return;
      lock(kind, true, saved ?? undefined);
      callbacks.current.onStart(saved ?? undefined);
      const input = saved ?? await build?.();
      if (!input) return;
      const submission = intent.prepare(input);
      pending = true;
      setUnresolved(true);
      requestId.current = submission.requestId;
      if (saved?.acknowledgement && callbacks.current.onResume) {
        callbacks.current.onResume(saved.acknowledgement);
        return;
      }
      const result = await send(submission);
      if ("state" in result) pending = intent.reconcile(submission.requestId, result);
      else {
        intent.finish(submission.requestId);
        pending = false;
      }
      setUnresolved(pending);
      callbacks.current.onResult(result, submission);
    } catch {
      callbacks.current.onError();
    } finally {
      busy.current = false;
      if (!pending) lock(kind, false);
    }
  }, [jobId, kind, lock, send]);
  useEffect(() => { void run(); }, [run]);
  return { run, unresolved, reconcile };
}
