"use client";

import { useDeliveryDraft } from "./export-delivery-panel";
import { useCallback, useEffect, useState } from "react";
import { parseInstagramAudioChoice, type InstagramAudioChoice } from "@reelwalk/core";
import { continueInstagramPost, startInstagramPost, type PostStep } from "@/app/instagram-actions";
import { InstagramSoundPicker } from "./instagram-sound-picker";
import { SchedulePost } from "./schedule-post";
import { DeliveryLock, useDeliveryIntent, type SubmittedOptions } from "./use-delivery-intent";
import { InstagramIcon } from "./icons";

type Step = PostStep | { state: "idle" } | { state: "starting" };

/** The reasons the render checks (ADR 0071) give for stopping a post: known from the page, or learnt from the server's refusal. */
type Blocked = string[] | null;

/**
 * One tap from a finished export to a published Reel, for workspaces with a
 * connected Instagram professional account. The post is a row the server
 * publishes (ADR 0065); this screen only watches it, every few seconds,
 * and can be closed at any point without losing the post. With `story`, a
 * story cut goes out as a Story right after the Reel.
 */
export function PostToInstagram({
  jobId,
  username,
  audio = null,
  aiGenerated = false,
  story = false,
  blocked = null,
}: {
  jobId: string;
  username: string;
  audio?: InstagramAudioChoice | null;
  aiGenerated?: boolean;
  story?: boolean;
  /** The render checks' block reasons when the export failed a hard check; the button then posts anyway, logged. */
  blocked?: string[] | null;
}) {
  const draft = useDeliveryDraft();
  const [step, setStep] = useState<Step>({ state: "idle" });
  const [storyStep, setStoryStep] = useState<PostStep | null>(null);
  const [refused, setRefused] = useState<Blocked>(null);
  const stop: Blocked = refused ?? (blocked && blocked.length ? blocked : null);
  const storyPostId = step.state === "processing" || step.state === "published" ? step.storyPostId : undefined;

  const request = useDeliveryIntent(jobId, "reel", startInstagramPost, () => {
    setStep({ state: "starting" });
    setStoryStep(null);
  }, (next) => {
    // Refused by checks the page did not know about yet: show why, and offer to post anyway.
    if (next.state === "failed" && next.blocked?.length) {
      setRefused(next.blocked);
      setStep({ state: "idle" });
      return;
    }
    setStep(next);
  }, () => setStep({ state: "failed", error: "Could not confirm the Reel. Retry to check the same request." }), setStep);

  const { reconcile } = request;
  useEffect(() => {
    if (step.state !== "processing") return;
    const { postId, storyPostId: storyId, storyError } = step;
    let active = true;
    const poll = setTimeout(async () => {
      const next = await continueInstagramPost({ postId }).catch((): PostStep => ({ state: "processing", postId }));
      // The story's id was known at the start; the poll does not repeat it.
      if (!active) return;
      const updated = next.state === "failed" ? next : { ...next, storyPostId: storyId, storyError };
      reconcile(updated);
      setStep(updated);
    }, 5000);
    return () => { active = false; clearTimeout(poll); };
  }, [step, reconcile]);

  // Once the Reel is out, follow the Story the same way.
  useEffect(() => {
    if (step.state !== "published" || !storyPostId) return;
    if (storyStep && storyStep.state !== "processing") return;
    let active = true;
    const poll = setTimeout(async () => {
      const next = await continueInstagramPost({ postId: storyPostId }).catch((): PostStep => ({ state: "processing", postId: storyPostId }));
      if (!active) return;
      if (next.state !== "processing") reconcile(next);
      setStoryStep(next);
    }, storyStep ? 5000 : 0);
    return () => { active = false; clearTimeout(poll); };
  }, [step.state, storyPostId, storyStep, reconcile]);

  function post() {
    return request.run(async () => {
      const caption = await draft?.flush();
      if (caption === null) {
        setStep({ state: "failed", error: "Save your caption before posting." });
        return null;
      }
      return { caption, jobId, audio, aiGenerated, story, postAnyway: stop !== null };
    });
  }

  if (step.state === "published") {
    return (
      <>
        <p className="toast" role="status" style={{ gridColumn: "1 / -1" }} data-testid="instagram-published">
          Posted to @{username}.{" "}
          {step.permalink ? (
            <a className="link" href={step.permalink} target="_blank" rel="noopener">
              Open the Reel
            </a>
          ) : null}
        </p>
        {storyPostId ? (
          storyStep?.state === "published" ? (
            <p className="toast" role="status" style={{ gridColumn: "1 / -1" }} data-testid="instagram-story-published">
              Story posted to @{username}.
            </p>
          ) : storyStep?.state === "failed" ? (
            <p className="error small" role="alert" style={{ gridColumn: "1 / -1" }} data-testid="instagram-story-error">
              The story was not posted: {storyStep.error}
            </p>
          ) : (
            <p className="muted small" role="status" style={{ gridColumn: "1 / -1" }} data-testid="instagram-story-processing">
              Posting the story next… You can leave this screen; it goes out on its own.
            </p>
          )
        ) : null}
        {step.storyError ? (
          <p className="error small" role="alert" style={{ gridColumn: "1 / -1" }}>
            {step.storyError}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <>
      {stop ? (
        <p className="error small" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }} data-testid="post-blocked">
          Posting is blocked: {stop[0]}
          {stop.length > 1 ? ` (+${stop.length - 1} more)` : ""}
        </p>
      ) : null}
      <button
        className={stop ? "btn btn-quiet" : "btn btn-signal"}
        type="button"
        onClick={post}
        disabled={step.state === "starting" || step.state === "processing"}
        data-testid="post-to-instagram"
        data-anyway={stop ? "true" : undefined}
      >
        <InstagramIcon size={18} />
        {step.state === "starting" ? "Sending…" : step.state === "processing" ? "Instagram is processing…" : request.unresolved ? "Retry post request" : stop ? "Post anyway" : `Post to @${username}`}
      </button>
      {step.state === "processing" ? (
        <p className="muted small" style={{ gridColumn: "1 / -1", margin: 0 }} data-testid="instagram-processing">
          ReelWalk is posting this on its own{storyPostId ? ", then the story" : ""}. You can close this screen; it shows up under Scheduled posts.
        </p>
      ) : null}
      {step.state === "processing" && step.storyError && <p className="error small" role="status">{step.storyError}</p>}
      {step.state === "failed" ? (
        <p className="error small" role="alert" style={{ gridColumn: "1 / -1" }}>
          {step.error}
        </p>
      ) : null}
    </>
  );
}

/** Legacy exports can still be published. Their missing timeline cannot supply a Story cut or AI disclosure. */
export function LegacyReelPublishing({ jobId, username, live, blocked, initialAudio }: {
  jobId: string; username: string; live: boolean; blocked: Blocked; initialAudio?: InstagramAudioChoice | null;
}) {
  const [audio, setAudio] = useState(initialAudio ?? null);
  const [aiGenerated, setAiGenerated] = useState(false);
  const [locks, setLocks] = useState<Record<string, boolean>>({});
  const lock = useCallback((kind: string, locked: boolean, saved?: SubmittedOptions) => {
    if (saved && "audio" in saved) setAudio(parseInstagramAudioChoice(saved.audio));
    if (typeof saved?.aiGenerated === "boolean") setAiGenerated(saved.aiGenerated);
    setLocks(previous => Boolean(previous[kind]) === locked ? previous : { ...previous, [kind]: locked });
  }, []);
  return (
    <DeliveryLock.Provider value={lock}>
      <label className="field">
        <span><input type="checkbox" checked={aiGenerated} disabled={Object.values(locks).some(Boolean)} onChange={event => setAiGenerated(event.target.checked)} /> Label this post as AI-generated on Instagram</span>
      </label>
      {live && <div inert={Object.values(locks).some(Boolean)} className="export-sound"><InstagramSoundPicker value={audio} onChange={setAudio} /></div>}
      <PostToInstagram audio={audio} jobId={jobId} username={username} aiGenerated={aiGenerated} blocked={blocked} />
      {live && <SchedulePost audio={audio} jobId={jobId} username={username} aiGenerated={aiGenerated} blocked={blocked} />}
    </DeliveryLock.Provider>
  );
}
