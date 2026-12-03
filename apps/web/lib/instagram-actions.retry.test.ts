import { beforeEach, describe, expect, it, vi } from "vitest";
import { postRequestId } from "@/lib/post-request";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), create: vi.fn(), transaction: vi.fn(), remove: vi.fn(), role: "OWNER", caption: "draft", problem: vi.fn(), account: vi.fn(), count: vi.fn() }));
vi.mock("@reelwalk/db", () => ({ prisma: { socialAccount: { findUnique: db.account, deleteMany: db.remove }, scheduledPost: { count: db.count, findFirst: db.findFirst, create: db.create }, $transaction: db.transaction } }));
vi.mock("@/lib/workspace", () => ({ getCurrentUser: async () => ({ id: "u", workspaceId: "ws", role: db.role }) }));
vi.mock("@/lib/instagram", () => ({ isInstagramConfigured: () => true }));
vi.mock("@/lib/render-jobs", () => ({ outputUrls: async () => ({ playUrl: "https://example.test/export.mp4" }) }));
vi.mock("@/lib/plans", () => ({ workspacePlan: async () => ({ plan: { instagram: true } }) }));
vi.mock("@/lib/scheduled-posts", () => ({ postingProblem: db.problem, isLocalMediaUrl: () => false, publishDueScheduledPosts: vi.fn() }));
vi.mock("@/lib/render-verify", () => ({ postGate: async () => ({ blocked: false }) }));
vi.mock("@/lib/posting", () => ({
  connectedInstagram: async () => ({ username: "studio" }),
  postableJob: async () => ({ id: "job", caption: db.caption }),
  ensureStoryCut: async () => ({ id: "cut" }),
  fullReelStoryIssue: () => null,
  postStep: (row: { id: string }) => ({ state: "processing", postId: row.id }),
  reelPostData: (_user: unknown, _job: unknown, data: { publishAt: Date }) => ({ kind: "REEL", publishAt: data.publishAt }),
  storyPostData: (_user: unknown, input: { afterPostId?: string }) => ({ kind: "STORY", afterPostId: input.afterPostId }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/storage", () => ({}));
import { cancelScheduled, schedulePost, setScheduledStory } from "@/app/scheduled-actions";
import { disconnectInstagram, startInstagramPost, startInstagramStory } from "@/app/instagram-actions";

beforeEach(() => {
  vi.clearAllMocks();
  db.caption = "draft";
  db.role = "OWNER";
  const rows = new Map<string, { id: string; afterPostId?: string }>();
  db.create.mockImplementation(async ({ data }) => {
    const id = data.id ?? "linked-story";
    if (rows.has(id)) throw { code: "P2002" };
    const row = { ...data, id };
    rows.set(id, row);
    return row;
  });
  db.findFirst.mockImplementation(async ({ where }) => {
    const row = rows.get(where.id);
    return row ? { ...row, stories: [...rows.values()].filter(child => child.afterPostId === row.id) } : null;
  });
  db.transaction.mockImplementation(async callback => callback({ scheduledPost: { create: db.create } }));
});

describe("retrying immediate delivery", () => {
  it("returns the same Reel and linked Story after an ambiguous response", async () => {
    const input = { jobId: "job", requestId: "retry", story: true };
    const first = await startInstagramPost(input);
    expect(first).toEqual({ state: "processing", postId: postRequestId("ws", "retry"), storyPostId: "linked-story" });
    expect(await startInstagramPost(input)).toEqual(first);
    expect(db.create).toHaveBeenCalledTimes(2);
  });

  it("uses the same standalone Story row on simultaneous retries", async () => {
    const input = { jobId: "job", requestId: "story", source: "full" as const };
    const [one, two] = await Promise.all([startInstagramStory(input), startInstagramStory(input)]);
    expect(one).toEqual({ state: "processing", postId: postRequestId("ws", "story") });
    expect(two).toEqual(one);
    expect(await startInstagramStory(input)).toEqual(one);
  });

  it("refuses a caption that no longer matches the saved draft", async () => {
    expect(await startInstagramPost({ jobId: "job", caption: "new edit", requestId: "other" })).toMatchObject({ state: "failed" });
    expect(db.create).not.toHaveBeenCalled();
  });
});

it("refuses captions over the publication limits before creating any post", async () => {
  for (const caption of ["x".repeat(2201), Array(40).fill("#tag").join(" ")]) {
    db.caption = caption;
    expect(await startInstagramPost({ jobId: "job", caption })).toMatchObject({ state: "failed", error: expect.stringContaining("Remove") });
  }
  expect(db.create).not.toHaveBeenCalled();
});

it("only lets an owner disconnect Instagram", async () => {
  db.role = "EDITOR";
  await expect(disconnectInstagram()).rejects.toThrow();
  expect(db.remove).not.toHaveBeenCalled();
  db.role = "OWNER";
  await expect(disconnectInstagram()).rejects.toThrow();
  expect(db.remove).toHaveBeenCalledWith({ where: { workspaceId: "ws", provider: "instagram" } });
});

it("replays the committed scheduled time and Story before checking eligibility or spacing", async () => {
  const id = postRequestId("ws", "schedule:retry");
  const publishAt = new Date("2028-01-01T00:00:00Z");
  db.findFirst.mockResolvedValueOnce({ id, publishAt, stories: [{ id: "child" }] });
  const result = await schedulePost({ jobId: "job", requestId: "retry", local: "", timeZone: "UTC" });
  expect(result).toEqual({ ok: true, id, publishAt: publishAt.toISOString(), storyId: "child", storyError: null });
  expect(db.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id, workspaceId: "ws" } }));
  expect(db.problem).not.toHaveBeenCalled();
});

it("creates one scheduled Reel and Story when a submission is retried after reaching quota", async () => {
  db.account.mockResolvedValue({ username: "studio" });
  db.count.mockResolvedValueOnce(119).mockResolvedValue(120);
  const local = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
  const input = { local, timeZone: "UTC", jobId: "job", requestId: "schedule-once", confirmSpacing: true };
  const first = await schedulePost(input);
  expect(first).toMatchObject({ ok: true, id: postRequestId("ws", "schedule:schedule-once"), storyId: "linked-story" });
  expect(await schedulePost(input)).toEqual(first);
  expect(db.create).toHaveBeenCalledTimes(2);
  expect(db.count).toHaveBeenCalledTimes(1);
});

describe.each(["queue", "toggle"])("removing a linked Story from the %s", entry => {
  it.each(["SCHEDULED", "PUBLISHING", "PUBLISHED"])("locks the parent before deciding for %s", async status => {
    const lock = vi.fn().mockResolvedValue([{ status }]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const findFirst = vi.fn().mockResolvedValue({ afterPostId: entry === "queue" ? "parent" : null });
    db.transaction.mockImplementationOnce(callback => callback({ $queryRaw: lock, scheduledPost: { findFirst, updateMany } }));
    const waiting = status === "SCHEDULED";
    if (entry === "queue") {
      const form = new FormData();
      form.set("id", "child");
      await expect(cancelScheduled(form)).rejects.toMatchObject({ digest: expect.stringContaining(`cancelled=${waiting ? "1" : "parent-late"}`) });
    } else {
      expect(await setScheduledStory({ id: "parent", story: false })).toMatchObject(waiting
        ? { ok: true, storyId: null }
        : { ok: false, error: expect.stringContaining("Reel is already publishing") });
    }
    expect(db.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(lock).toHaveBeenCalledWith(expect.arrayContaining([expect.stringContaining("FOR UPDATE")]), "parent", "ws");
    if (waiting) {
      expect(lock.mock.invocationCallOrder[0]).toBeLessThan(updateMany.mock.invocationCallOrder[0]!);
      expect(updateMany).toHaveBeenCalledWith({
        where: { workspaceId: "ws", afterPostId: "parent", status: "SCHEDULED", ...(entry === "queue" ? { id: "child" } : {}) },
        data: { status: "CANCELLED", nextCheckAt: null },
      });
    } else expect(updateMany).not.toHaveBeenCalled();
  });
});
