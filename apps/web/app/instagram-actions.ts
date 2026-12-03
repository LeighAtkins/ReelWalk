"use server";

import { publicationCaptionProblem } from "@/lib/publication-caption";
import { postOnce, postRequestId } from "@/lib/post-request";
import { redirect } from "next/navigation";
import { prisma } from "@reelwalk/db";
import { parseInstagramAudioChoice } from "@reelwalk/core";
import { isInstagramConfigured } from "@/lib/instagram";
import { outputUrls } from "@/lib/render-jobs";
import { workspacePlan } from "@/lib/plans";
import { isLocalMediaUrl, publishDueScheduledPosts } from "@/lib/scheduled-posts";
import { advancePost, connectedInstagram, ensureStoryCut, fullReelStoryIssue, postableJob, postStep, reelPostData, storyPostData, type PostStep } from "@/lib/posting";
import { getCurrentUser } from "@/lib/workspace";
import { postAnywayLine, postGate } from "@/lib/render-verify";

export type { PostStep } from "@/lib/posting";

export async function disconnectInstagram(): Promise<void> {
  const user = await getCurrentUser();
  if (user.role !== "OWNER") redirect("/account?instagram=owner#instagram");
  await prisma.socialAccount.deleteMany({ where: { workspaceId: user.workspaceId, provider: "instagram" } });
  redirect("/account?instagram=disconnected#instagram");
}

/** The checks every immediate post makes, and what it needs; a string is the refusal. */
async function readyToPost(user: Awaited<ReturnType<typeof getCurrentUser>>, jobId: string) {
  if (!isInstagramConfigured()) return "Instagram posting is not set up on this deployment.";
  if (!(await workspacePlan(user.workspaceId)).plan.instagram) return "Posting straight to Instagram comes with the Agent plan.";
  const account = await connectedInstagram(user.workspaceId);
  if (!account) return "Connect an Instagram professional account first (Account tab).";
  const job = await postableJob(user.workspaceId, jobId);
  const urls = job ? await outputUrls(job) : null;
  if (!job || !urls) return "This export has not finished.";
  if (isLocalMediaUrl(urls.playUrl)) return "Instagram cannot fetch a video from this local stack. Posting works once media is on S3 or CloudFront.";
  return { user, account, job };
}

/**
 * Posts a finished export as a Reel, now (ADR 0065): the post is a row the
 * server-side publisher advances, so it goes out even if this page is closed
 * straight away. With `story`, a story cut of the reel's opening is rendered
 * and posted as a Story right after the Reel is published. The first step
 * (asking Instagram to fetch the video) is taken before answering.
 */
export async function startInstagramPost(input: { jobId: string; requestId?: string; caption?: string; audio?: unknown; aiGenerated?: boolean; story?: boolean; postAnyway?: boolean }): Promise<PostStep> {
  return withPostRequest(input.requestId, async (user, id) => {
    const ready = await readyToPost(user, String(input.jobId));
    if (typeof ready === "string") return { state: "failed", error: ready };
    const { account, job } = ready;
    // The render checks (ADR 0071): a black frame, an empty frame 0 or a title under the buttons stops the post unless the studio says anyway.
    if (input.caption !== undefined && input.caption !== (job.reel?.caption ?? job.caption ?? "")) return { state: "failed", error: "The saved caption changed. Review it before posting." };
    const captionProblem = publicationCaptionProblem(job.reel?.caption ?? job.caption ?? "");
    if (captionProblem) return { state: "failed", error: captionProblem };
    const gate = await postGate(job);
    if (gate.blocked && !input.postAnyway) return { state: "failed", error: gate.reason ?? "This export failed its checks.", blocked: gate.reasons };
    if (gate.blocked) console.warn(postAnywayLine({ jobId: job.id, userId: user.id, action: "post", reasons: gate.reasons }));
    const audio = input.audio == null ? null : parseInstagramAudioChoice(input.audio);
    if (input.audio != null && !audio) return { state: "failed", error: "That Instagram sound could not be read. Pick it again." };
    const aiGenerated = input.aiGenerated === true;

    // The cut starts rendering first, so it is ready about when the reel is published.
    let cut: { id: string } | null = null;
    let storyError: string | undefined;
    if (input.story) {
      try {
        cut = await ensureStoryCut(user, job, account.username);
      } catch (error) {
        console.error("Story cut failed", error);
        storyError = "The Reel is still posting. Try posting its Story separately.";
      }
    }
    const now = new Date();
    const { post, story } = await prisma.$transaction(async (tx) => {
      const post = await tx.scheduledPost.create({ data: { ...reelPostData(user, job, { publishAt: now, audio, aiGenerated }), id } });
      const story = cut ? await tx.scheduledPost.create({ data: storyPostData(user, { renderJobId: cut.id, publishAt: now, afterPostId: post.id, aiGenerated }) }) : null;
      return { post, story };
    });
    // A reel offered for featuring without a handle is credited to the account it was posted from.
    if (job.reel?.featureConsent && !job.reel.featureHandle) {
      await prisma.reel.update({ where: { id: job.reel.id }, data: { featureHandle: account.username } }).catch(() => undefined);
    }
    await publishDueScheduledPosts();
    const step = postStep((await prisma.scheduledPost.findFirst({ where: { id: post.id } })) ?? post);
    if (step.state === "failed") return step;
    return { ...step, ...(story ? { storyPostId: story.id } : {}), ...(storyError ? { storyError } : {}) };
  }, input.story);
}

/** Called every few seconds by the export screen until the post is published or fails. Nothing depends on it being called. */
export async function continueInstagramPost(input: { postId: string }): Promise<PostStep> {
  const user = await getCurrentUser();
  return advancePost(user.workspaceId, String(input.postId));
}

/**
 * Posts a Story now from a finished export (ADR 0065): its story cut (the
 * opening and the plate, rendered first when it is not yet), or the whole
 * reel when it is no longer than Instagram's 60 s.
 */
export async function startInstagramStory(input: { jobId: string; requestId?: string; source: "cut" | "full"; aiGenerated?: boolean }): Promise<PostStep> {
  return withPostRequest(input.requestId, async (user, id) => {
    const ready = await readyToPost(user, String(input.jobId));
    if (typeof ready === "string") return { state: "failed", error: ready };
    const { account, job } = ready;
    const aiGenerated = input.aiGenerated === true;
    let renderJobId = job.id;
    if (input.source === "full") {
      const issue = fullReelStoryIssue(job);
      if (issue) return { state: "failed", error: issue };
    } else {
      try {
        renderJobId = (await ensureStoryCut(user, job, account.username)).id;
      } catch (error) {
        console.error("Story cut failed", error);
        return { state: "failed", error: "The Story cut could not be made. Check the media in the editor and try again." };
      }
    }
    const post = await prisma.scheduledPost.create({ data: { ...storyPostData(user, { renderJobId, publishAt: new Date(), afterPostId: null, aiGenerated }), id } });
    await publishDueScheduledPosts();
    return postStep((await prisma.scheduledPost.findFirst({ where: { id: post.id } })) ?? post);
  });
}

async function withPostRequest(requestId: string | undefined, create: (user: Awaited<ReturnType<typeof getCurrentUser>>, id?: string) => Promise<PostStep>, expectsStory = false) {
  const user = await getCurrentUser();
  if (!requestId) return create(user);
  const id = postRequestId(user.workspaceId, requestId);
  return postOnce<PostStep>(async () => {
    const row = await prisma.scheduledPost.findFirst({
      where: { id, workspaceId: user.workspaceId },
      include: { stories: { select: { id: true }, take: 1 } },
    });
    if (!row) return null;
    const step = postStep(row);
    return row.stories[0] ? { ...step, storyPostId: row.stories[0].id } : expectsStory && step.state !== "failed" ? { ...step, storyError: "The linked Story could not be created. Try posting its Story separately." } : step;
  }, () => create(user, id));
}
