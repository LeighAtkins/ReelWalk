import { beforeEach, expect, it, vi } from "vitest";
import { INSTAGRAM } from "@reelwalk/core";
import { POST } from "@/app/api/reels/[id]/caption/route";

const db = vi.hoisted(() => ({ updateMany: vi.fn(), findFirst: vi.fn() }));
const session = vi.hoisted(() => vi.fn());
vi.mock("@reelwalk/db", () => ({ prisma: { reel: db } }));
vi.mock("@/lib/auth", () => ({ getSessionUser: session }));

const submit = (body: unknown) => POST(new Request("http://localhost/api/reels/r/caption",
  { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "r" }) });

beforeEach(() => { vi.resetAllMocks(); session.mockResolvedValue({ workspaceId: "w" }); });

it("returns a signed-out response before touching the reel", async () => {
  session.mockResolvedValue(null);
  const response = await submit({ caption: "" });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ ok: false, reason: "signed-out" });
  expect(db.updateMany).not.toHaveBeenCalled();
});

it("enforces the Instagram limit before writing", async () => {
  expect((await submit({ expectedCaption: "", caption: "x".repeat(INSTAGRAM.captionMaxChars + 1) })).status).toBe(400);
  expect(db.updateMany).not.toHaveBeenCalled();
});

it("checks even an empty expected caption in the atomic update and returns the competing value", async () => {
  db.updateMany.mockResolvedValue({ count: 0 });
  db.findFirst.mockResolvedValue({ caption: "Their edit" });
  const response = await submit({ expectedCaption: "", caption: "Mine" });
  expect(db.updateMany).toHaveBeenCalledWith({ where: { id: "r", workspaceId: "w", caption: "" }, data: { caption: "Mine" } });
  expect(db.findFirst).toHaveBeenCalledWith({ where: { id: "r", workspaceId: "w" }, select: { caption: true } });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, reason: "conflict", serverCaption: "Their edit" });
});

it("saves a caption against the value accepted by the user", async () => {
  db.updateMany.mockResolvedValue({ count: 1 });
  expect((await submit({ expectedCaption: "Their edit", caption: "Mine" })).status).toBe(200);
  expect(db.findFirst).not.toHaveBeenCalled();
});

it("rejects an omitted caption precondition before writing", async () => {
  expect((await submit({ caption: "Mine" })).status).toBe(400);
  expect(db.updateMany).not.toHaveBeenCalled();
  expect(db.findFirst).not.toHaveBeenCalled();
});

it("allows an explicitly forced overwrite within the current workspace", async () => {
  db.updateMany.mockResolvedValue({ count: 1 });
  expect((await submit({ caption: "", force: true })).status).toBe(200);
  expect(db.updateMany).toHaveBeenCalledWith({ where: { id: "r", workspaceId: "w" }, data: { caption: "" } });
});
