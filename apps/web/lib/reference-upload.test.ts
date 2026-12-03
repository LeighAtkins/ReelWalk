import { expect, it, vi } from "vitest";
import { confirmUpload, createUpload } from "@/app/actions";

const findFirst = vi.hoisted(() => vi.fn());
const quota = vi.hoisted(() => vi.fn().mockResolvedValue(null));
const upsert = vi.hoisted(() => vi.fn().mockResolvedValue({ id: "reference-asset", kind: "VIDEO" }));
vi.mock("@reelwalk/db", () => ({ prisma: { mediaAsset: { findFirst, upsert } } }));
vi.mock("./storage", () => ({
  presignUpload: async () => "https://storage.test/upload",
  headObject: async () => ({ contentType: "video/mp4", sizeBytes: 10 }),
}));
vi.mock("./workspace", () => ({ getCurrentUser: async () => ({ id: "owner", workspaceId: "ws" }) }));
vi.mock("./quotas", () => ({ storageBlockedReason: quota }));
vi.mock("./library", () => ({ toLibraryAsset: async (asset: unknown) => asset }));
vi.mock("./style-references", () => ({ cleanSourceUrl: () => null }));
vi.mock("./auth", () => ({}));
vi.mock("./render-jobs", () => ({}));
vi.mock("./render-capacity", () => ({}));
vi.mock("./export-reel", () => ({}));
vi.mock("./save-reel", () => ({}));
vi.mock("./app-url", () => ({}));

it("confirms a reference ticket atomically and keeps its purpose on replay without a client flag", async () => {
  const ticket = await createUpload({ purpose: "reference", fileName: "house.mp4", contentType: "video/mp4", sizeBytes: 10, withThumbnail: false });
  if (!ticket.ok) throw new Error(ticket.error);
  const input = { objectKey: ticket.objectKey, fileName: "house.mp4", thumbKey: null, durationMs: 8000, width: 100, height: 200 };
  findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "reference-asset", kind: "VIDEO" });
  expect(await confirmUpload(input)).toMatchObject({ ok: true, asset: { id: "reference-asset" } });
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    where: { objectKey: ticket.objectKey }, update: {},
    create: expect.objectContaining({ workspaceId: "ws", styleReference: { create: { workspaceId: "ws", title: "house", status: "pending", sourceUrl: null } } }),
  }));
  quota.mockClear().mockResolvedValue("Storage quota reached.");
  expect(await confirmUpload(input)).toMatchObject({ ok: true, asset: { id: "reference-asset" } });
  expect(findFirst).toHaveBeenLastCalledWith({ where: { workspaceId: "ws", objectKey: ticket.objectKey } });
  expect(quota).not.toHaveBeenCalled();
  expect(upsert).toHaveBeenCalledTimes(1);
});
