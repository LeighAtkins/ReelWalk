export async function pollJob(jobId: string, signal: AbortSignal): Promise<{ ok: true; result: unknown } | { ok: false; message: string; reconnect?: boolean }> {
  let failures = 0;
  for (;;) {
    if (signal.aborted) return { ok: false, message: "Stopped." };
    const response = await fetch(`/api/ai-jobs/${jobId}`, { cache: "no-store", signal }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { status?: string; result?: unknown; error?: string } | null;
    if (response?.status === 401) return { ok: false, reconnect: true, message: "Sign in again to continue." };
    if (!response || response.status >= 500 || !body?.status) {
      if (++failures >= 3) return { ok: false, reconnect: true, message: "Clip status is unavailable. Check your connection." };
    } else {
      failures = 0;
      if (body.status === "DONE") return { ok: true, result: body.result };
      if (body.status === "FAILED" || body?.status === "UNRESOLVED") return { ok: false, message: body.error ?? "That did not work. Try again." };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
