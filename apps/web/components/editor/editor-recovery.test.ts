import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { captionWrites } from "@/lib/caption-writes";
import { comparisonEntries } from "./comparison-entries";

it("includes the true original exactly once when judging from a variant", () => {
  const original = { id: "source", title: "Original" };
  const current = { id: "v", title: "Short" };
  const variant = { reelId: current.id, reel: current, hook: "Custom", lengthS: 15 };
  expect(comparisonEntries(current, { sourceReelId: original.id, sourceReel: original,
    variants: [variant, { ...variant, reelId: original.id }, variant] })).toEqual([
    { reelId: "source", title: "Original", label: "the original" },
    { reelId: "v", title: "Short", label: "Custom \u00b7 15 s" },
  ]);
});

it("keeps a variant identity after its source is deleted", () => {
  const reel = { id: "v", title: "Short" };
  expect(comparisonEntries(reel, { sourceReelId: null, sourceReel: null,
    variants: [{ reelId: reel.id, reel, hook: "Custom", lengthS: 30 }] })[0].label).toBe("Custom \u00b7 30 s");
  expect(comparisonEntries(reel, null)[0].label).toBeNull();
});

it("flushes a newer caption after a pending write and retries its failure", async () => {
  let finish!: (value: boolean) => void;
  const write = vi.fn<(text: string) => Promise<boolean>>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const report = vi.fn();
  const captions = captionWrites("", write, report);
  captions.change("first");
  const closing = captions.flush();
  captions.change("final");
  expect(write.mock.calls).toEqual([["first"]]);
  finish(true);
  expect(await closing).toBeNull();
  expect(report).not.toHaveBeenCalledWith("saved");
  expect(await captions.flush()).toBe("final");
  expect(write.mock.calls).toEqual([["first"], ["final"], ["final"]]);
});

// Exercise the editor callback with controlled upload and autosave timing, following shot-board-autosave.test.ts.
function uploadGate(flushAll: () => Promise<boolean>) {
  const source = ts.createSourceFile("editor.tsx", readFileSync(new URL("./editor.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback = "";
  function find(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "waitForUploadsAndFlush") callback = node.initializer!.getText(source);
    ts.forEachChild(node, find);
  }
  find(source);
  const uploadTasks = { current: new Set<Promise<void>>() };
  const uploadVersion = { current: 0 };
  const failures = { current: [] as { message: string }[] };
  const env = { uploadTasks, failures, uploadVersion, flushAll, snapshot: () => ({ timeline: {} }), setSheet: vi.fn() };
  const wait = new Function(...Object.keys(env), "return " + callback)(...Object.values(env)) as () => Promise<{ ok: boolean; failedCount: number; message?: string }>;
  return { wait, uploadTasks, uploadVersion, failures };
}

it("blocks the action when an awaited upload fails before flushing", async () => {
  const flush = vi.fn().mockResolvedValue(true);
  const gate = uploadGate(flush);
  const upload = Promise.resolve().then(() => {
    gate.failures.current.push({ message: "Logo upload failed" });
    gate.uploadTasks.current.delete(upload);
  });
  gate.uploadTasks.current.add(upload);
  expect(await gate.wait()).toEqual({ ok: false, failedCount: 1, message: "Logo upload failed" });
  expect(flush).not.toHaveBeenCalled();
});

it("flushes again if an upload started while saving", async () => {
  const flush = vi.fn().mockResolvedValue(true);
  const gate = uploadGate(flush);
  flush.mockImplementationOnce(async () => { gate.uploadVersion.current++; return true; });
  expect(await gate.wait()).toEqual({ ok: true, failedCount: 0 });
  expect(flush).toHaveBeenCalledTimes(2);
});
