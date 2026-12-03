"use client";

import { DeliveryLock, type SubmittedOptions } from "./use-delivery-intent";
import { useCallback, useState } from "react";
import { instagramAudioLabel, parseInstagramAudioChoice, STORY_LIMITS, type InstagramAudioChoice } from "@reelwalk/core";
import { PlayWithSound } from "./export-sound";
import { InstagramSoundPicker } from "./instagram-sound-picker";
import { PostStoryNow, type StoryOptions } from "./post-story-now";
import { PostToInstagram } from "./post-to-instagram";
import { SchedulePost } from "./schedule-post";

/**
 * The export screen's Instagram actions: one "Instagram sound" choice shared
 * by Post now and Schedule, so whichever is tapped posts with that sound.
 * Rendered straight into the .export-actions grid. `live`: the deployment
 * can reach Instagram (or has the local stack's pretend one), so the sound
 * library and scheduling are offered.
 *
 * `reelSound` is the Instagram sound the reel was edited to (ADR 0019). It
 * starts out chosen, and can still be changed or removed.
 *
 * `aiContent`: the reel uses AI-generated clips, so the "AI info" label starts
 * ticked. Instagram asks for that disclosure; the studio can still untick it.
 *
 * "Also post a Story" (ADR 0065, on by default): a story cut of the reel's
 * opening goes out as a Story right after the Reel, now or at the scheduled
 * time. "Post a Story now" posts the cut, or the whole reel when it fits.
 */
export function InstagramPublishing({
  jobId,
  username,
  live,
  reelSound = null,
  scheduledSound,
  aiContent = false,
  story,
  blocked = null,
}: {
  jobId: string;
  username: string;
  live: boolean;
  reelSound?: InstagramAudioChoice | null;
  scheduledSound?: InstagramAudioChoice | null;
  aiContent?: boolean;
  story: StoryOptions;
  /** The render checks' block reasons (ADR 0071): Post now and Schedule become "anyway" buttons. */
  blocked?: string[] | null;
}) {
  const [audio, setAudio] = useState<InstagramAudioChoice | null>(scheduledSound === undefined ? reelSound : scheduledSound);
  const [aiGenerated, setAiGenerated] = useState(aiContent);
  const [withStory, setWithStory] = useState(true);
  const [locks, setLocks] = useState<Record<string, boolean>>({});
  const setLock = useCallback((kind: string, locked: boolean, saved?: SubmittedOptions) => {
    if (saved) {
      if (typeof saved.story === "boolean") setWithStory(saved.story);
      if (typeof saved.aiGenerated === "boolean") setAiGenerated(saved.aiGenerated);
      if ("audio" in saved) setAudio(parseInstagramAudioChoice(saved.audio));
    }
    setLocks(previous => Boolean(previous[kind]) === locked ? previous : { ...previous, [kind]: locked });
  }, []);
  const locked = Object.values(locks).some(Boolean);
  return (
    <DeliveryLock.Provider value={setLock}>
      {live ? (
        <label className="field" style={{ gridColumn: "1 / -1" }} data-testid="ai-label">
          <span>
            <input type="checkbox" disabled={locked} checked={aiGenerated} onChange={(event) => setAiGenerated(event.target.checked)} /> Label this post as AI-generated on Instagram
          </span>
          <span className="muted small">{aiContent ? "This reel uses AI-generated clips, so Instagram's AI info label is on. " : ""}Instagram shows a small “AI info” note on the post; your caption is unchanged.</span>
        </label>
      ) : null}
      {live ? (
        <label className="field" style={{ gridColumn: "1 / -1" }} data-testid="story-option">
          <span>
            <input type="checkbox" disabled={locked} checked={withStory} onChange={(event) => setWithStory(event.target.checked)} /> Also post a Story
          </span>
          <span className="muted small">
            A cut of the opening (about {Math.round(story.hookMs / 1000)} s) with a “new reel · @{username}” plate, posted right after the reel. Stories through the API run up to{" "}
            {STORY_LIMITS.maxDurationMs / 1000} s and carry no sticker, link, caption or sound.
          </span>
        </label>
      ) : null}
      {live ? (
        <div inert={locked} className="export-sound" style={{ gridColumn: "1 / -1" }}>
          <InstagramSoundPicker value={audio} onChange={setAudio} />
          {scheduledSound !== undefined ? (
            <p className="muted small" data-testid="scheduled-sound-note">
              {scheduledSound ? `Scheduled music: ${instagramAudioLabel(scheduledSound)}. Use Play with sound to hear the Instagram mix; the video controls and download play the original export.` : "This post is scheduled with its original export audio."}
              {" "}<a href="/scheduled">Change and save scheduled music</a>. Choices here do not update an existing scheduled post.
            </p>
          ) : reelSound ? (
            <p className="muted small" data-testid="reel-sound-note">
              {audio?.audioId === reelSound.audioId
                ? `You edited this reel to “${instagramAudioLabel(reelSound)}”. The video file has only your clips' own sound; Instagram adds this one when it posts.`
                : audio
                  ? `You edited this reel to “${instagramAudioLabel(reelSound)}”; the post will use the sound chosen above instead.`
                  : `You edited this reel to “${instagramAudioLabel(reelSound)}”. Without a sound the post goes out with only your clips' own sound.`}
            </p>
          ) : null}
          {audio ? <PlayWithSound sound={audio} /> : null}
        </div>
      ) : null}
      <PostToInstagram jobId={jobId} username={username} audio={audio} aiGenerated={aiGenerated} story={live && withStory} blocked={blocked} />
      {live ? <SchedulePost jobId={jobId} username={username} audio={audio} aiGenerated={aiGenerated} story={withStory} blocked={blocked} /> : null}
      {live ? <PostStoryNow jobId={jobId} username={username} aiGenerated={aiGenerated} options={story} /> : null}
    </DeliveryLock.Provider>
  );
}
