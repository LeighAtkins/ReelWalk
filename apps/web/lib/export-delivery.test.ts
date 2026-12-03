import { deliveryIntent } from "./delivery-intent";
import { describe, expect, it, vi } from "vitest";
import { captionWrites } from "./caption-writes";
import { postOnce, postRequestId } from "./post-request";
import { exportError } from "./export-error";

describe("immediate post requests", () => {
  it("assigns one stable primary key per workspace and intent", () => {
    const id = postRequestId("a", "b:c");
    expect(id).toMatch(/^igreq_[a-f0-9]{28}$/);
    expect(postRequestId("a", "b:c")).toBe(id);
    expect(postRequestId("a:b", "c")).not.toBe(id);
    expect(postRequestId("a", "another intent")).not.toBe(id);
  });

  it("replays a committed Reel and its Story after a lost response", async () => {
    const row = { state: "processing", postId: "reel", storyPostId: "story" };
    const insert = vi.fn().mockResolvedValue(row);
    const lookup = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(row);
    expect(await postOnce(lookup, insert)).toEqual(row);
    expect(await postOnce(lookup, insert)).toEqual(row);
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("reads the winner when two requests race to insert", async () => {
    const conflict = { code: "P2002" };
    const lookup = vi.fn().mockResolvedValueOnce(null).mockResolvedValue("published");
    expect(await postOnce(lookup, async () => { throw conflict; })).toBe("published");
    await expect(postOnce(async () => null, async () => { throw conflict; })).rejects.toBe(conflict);
  });
});

it("flushes edits made during a write before confirming the delivery caption", async () => {
  let finish!: (success: boolean) => void;
  const save = vi.fn<(text: string) => Promise<boolean>>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const report = vi.fn();
  const writes = captionWrites("", save, report);
  writes.change("first");
  const pending = writes.flush();
  writes.change("latest");
  expect(save.mock.calls).toEqual([["first"]]);
  finish(true);
  expect(await pending).toBeNull();
  expect(report).not.toHaveBeenCalledWith("saved");
  expect(await writes.flush()).toBe("latest");
  expect(save.mock.calls).toEqual([["first"], ["latest"], ["latest"]]);
});

it("gives a next action without displaying internal render paths", () => {
  expect(exportError("decode failed /private/clip.mp4")).toMatch(/replace/);
  expect(exportError("at worker (/private/render.ts:1)")).not.toContain("/private");
});

it.each(["published", "failed"] as const)("retains acknowledged IDs across remounts until the linked Story is %s", terminal => {
  const rows = new Map<string, string>();
  const storage = { getItem: (k: string) => rows.get(k) ?? null, setItem: (k: string, v: string) => { rows.set(k, v); }, removeItem: (k: string) => { rows.delete(k); } } as unknown as Storage;
  const load = () => deliveryIntent<{ jobId: string; requestId?: string; story: boolean }>("job", "reel", storage);
  const initial = load().prepare({ jobId: "job", story: true });
  expect(load().prepare({ jobId: "job", story: false })).toEqual(initial);
  const processing = { state: "processing", postId: "parent", storyPostId: "child" } as const;
  expect(load().reconcile(initial.requestId, processing)).toBe(true);
  expect(load().read()).toMatchObject({ ...initial, postId: "parent", storyPostId: "child", acknowledgement: processing });
  expect(load().reconcile(initial.requestId, { state: "published", permalink: null, storyPostId: "child" })).toBe(true);
  expect(load().read()?.storyPostId).toBe("child");
  expect(load().reconcile(initial.requestId, terminal === "failed" ? { state: terminal, error: "Story failed" } : { state: terminal, permalink: null })).toBe(false);
  expect(load().read()).toBeNull();
  const retry = load().prepare({ jobId: "job", story: false });
  expect(retry.requestId).not.toBe(initial.requestId);
  expect(retry.story).toBe(false);
});

it("discards queued changes during an in-flight caption save", async () => {
  let finish!: (ok: boolean) => void;
  const save = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const writes = captionWrites("", save, vi.fn());
  writes.change("first");
  const pending = writes.flush();
  writes.change("discard");
  writes.dispose();
  finish(true);
  expect(await pending).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
});

it("keeps a stable request ID in memory when browser storage throws", () => {
  const broken = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: () => { throw new Error("SecurityError"); },
  } as unknown as Storage;
  const load = () => deliveryIntent<{ jobId: string; requestId?: string; story: boolean }>("job-broken", "reel", broken);
  expect(load().read()).toBeNull();
  const initial = load().prepare({ jobId: "job-broken", story: true });
  expect(initial.requestId).toBeTruthy();
  expect(load().prepare({ jobId: "job-broken", story: false })).toEqual(initial);
  expect(load().reconcile(initial.requestId, { state: "processing", postId: "p1" })).toBe(true);
  expect(load().read()?.postId).toBe("p1");
  load().finish(initial.requestId);
  expect(load().read()).toBeNull();
});
