import type { Timeline } from "@reelwalk/core";

export function campaignSourceIssue(timeline: Pick<Timeline, "clips" | "voiceover">) {
  if (!timeline.clips.length) return "Add accepted footage to the source reel first.";
  if (timeline.voiceover) return "Use a source cut without voiceover, then add narration separately to each campaign cut.";
  return null;
}
