import { afterEach, expect, it, vi } from "vitest";
import { pollJob } from "./walk-job-status";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("stops immediately when the session expires", async () => {
  const fetchStatus = vi.fn(async () => Response.json({ status: "FAILED" }, { status: 401 }));
  vi.stubGlobal("fetch", fetchStatus);
  await expect(pollJob("clip", new AbortController().signal)).resolves.toMatchObject({ ok: false, reconnect: true, message: "Sign in again to continue." });
  expect(fetchStatus).toHaveBeenCalledTimes(1);
});

it("stops after three consecutive failures and can check the same job again", async () => {
  vi.useFakeTimers();
  const fetchStatus = vi.fn().mockRejectedValue(new TypeError("Offline"));
  vi.stubGlobal("fetch", fetchStatus);
  const result = pollJob("clip", new AbortController().signal);
  await vi.advanceTimersByTimeAsync(4000);
  await expect(result).resolves.toMatchObject({ ok: false, reconnect: true });
  expect(fetchStatus).toHaveBeenCalledTimes(3);
  fetchStatus.mockResolvedValue(Response.json({ status: "DONE", result: "ready" }));
  await expect(pollJob("clip", new AbortController().signal)).resolves.toEqual({ ok: true, result: "ready" });
  expect(fetchStatus.mock.calls.every(([url]) => url === "/api/ai-jobs/clip")).toBe(true);
});
