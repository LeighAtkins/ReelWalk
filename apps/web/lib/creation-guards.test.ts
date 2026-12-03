import { describe, expect, it } from "vitest";
import { emptyTimeline, parseTimeline } from "@reelwalk/core";
import { hasPendingShotWork } from "../components/editor/shot-board";
import { campaignSourceIssue } from "./campaign-source";
import { mediaScope, referenceUploadData } from "./media-scope";
import { shotBuilderRecoveryKey } from "../components/shot-builder-draft";
import { savedPlanSchema } from "./saved-shoot";
import { availableSlots, CREATE_MEDIA_LIMIT, VENUE_SHOT_LIMIT } from "./upload-selection";

describe("reference isolation before registration", () => {
  it("creates the excluding relation in the initial media write", () => {
    const data = referenceUploadData("ws", "uploads/ws/references/file.mp4", "Kitchen", null);
    expect(data).toEqual({ styleReference: { create: { workspaceId: "ws", status: "pending", title: "Kitchen", sourceUrl: null } } });
    expect(mediaScope("ws").styleReference).toEqual({ is: null });
  });
  it("does not classify ordinary uploads by the supplied display name", () => {
    expect(referenceUploadData("ws", "uploads/ws/file.mp4", "references/file.mp4", null)).toEqual({});
  });
});

it("reserves venue capacity for the entire pending batch and counts failed create rows", () => {
  expect(availableSlots(VENUE_SHOT_LIMIT, 3, 6)).toBe(1);
  expect(availableSlots(VENUE_SHOT_LIMIT, 10, 2)).toBe(0);
  expect(availableSlots(CREATE_MEDIA_LIMIT, 19)).toBe(1);
});

it("identifies an empty campaign source", () => {
  expect(campaignSourceIssue(emptyTimeline())).toBe("Add accepted footage to the source reel first.");
});

it("allows accepted footage and explains why a narrated source is unavailable", () => {
  const source = parseTimeline({ ...emptyTimeline(), clips: [{ id: "room", assetId: "asset", kind: "IMAGE", sourceStartMs: 0, sourceEndMs: 2000 }] });
  expect(campaignSourceIssue(source)).toBeNull();
  expect(campaignSourceIssue({ ...source, voiceover: { assetId: "voice", atMs: 0, volume: 1, script: "The kitchen", voice: "owner" } })).toMatch(/without voiceover/);
});

describe("stored shoot validation", () => {
  const plan = { shots: [{ room: "kitchen", title: "Kitchen", how: "Hold steady", move: "static", holdS: 2 }], note: "", source: "standard", ticked: [true] };
  it("restores valid shots with matching checkbox values", () => expect(savedPlanSchema.safeParse(plan).success).toBe(true));
  it.each([{ ticked: [] }, { ticked: ["false"] }, { shots: [{}] }])("rejects damaged saved data %o", patch => {
    expect(savedPlanSchema.safeParse({ ...plan, ...patch }).success).toBe(false);
  });
});

it("scopes standalone drafts to both identities", () => {
  const key = (workspace: string, user: string) => shotBuilderRecoveryKey(undefined, undefined, workspace, user);
  expect(key("workspace", "user")).toBe("shot-builder:workspace:user:library:new");
  expect(key("a:b", "c")).not.toEqual(key("a", "b:c"));
  expect(key("a", "one")).not.toEqual(key("a", "two"));
  expect(key("a", "one")).not.toEqual(key("b", "one"));
});

it("tracks paid requests across video, guided pairs, End revisions, manual frames and furniture", () => {
  const pair = { version: 1 as const, id: "pair", startRequestId: "start", endRequestId: "end", sourceAssetId: "photo", input: "{}", requestedAt: "now" };
  const finished = { ...pair, startAssetId: "a", endAssetId: "b" };
  expect(hasPendingShotWork({ id: "c", draft: "{}", framePair: finished, recovery: { cleared: "" } })).toBe(false);
  expect(hasPendingShotWork({ id: "c", request: { id: "video", draft: "{}" } })).toBe(true);
  expect(hasPendingShotWork({ id: "c", framePair: { ...pair, startAssetId: "a" } })).toBe(true);
  expect(hasPendingShotWork({ id: "c", framePair: { ...finished, endRevision: { requestId: "rev", input: "{}", requestedAt: "now" } } })).toBe(true);
  for (const role of ["start", "end", "furniture:end"]) {
    for (const kind of ["request", "choice"]) {
      expect(hasPendingShotWork({ id: "c", recovery: { [`shot-keyframe-${kind}:card:${role}`]: '{"id":"job"}' } })).toBe(true);
    }
  }
});
