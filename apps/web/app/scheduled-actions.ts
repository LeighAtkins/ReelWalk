"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { postOnce, postRequestId } from "@/lib/post-request";
import { publicationCaptionProblem } from "@/lib/publication-caption";
import { parseInstagramAudioChoice, POST_SPACING_MS, publishAtProblem, spacingWarning, zonedLocalToUtc } from "@reelwalk/core";
import { prisma, setScheduledPostAudio } from "@reelwalk/db";
import { mediaUrl } from "@/lib/storage";
import { ensureStoryCut, postableJob, reelPostData, storyPostData } from "@/lib/posting";
import { postingProblem } from "@/lib/scheduled-posts";
import { getCurrentUser } from "@/lib/workspace";
import { postAnywayLine, postGate } from "@/lib/render-verify";

/** Queued posts a studio may have waiting at once: a few months of daily posts. */
const MAX_WAITING = 120;

export type ScheduleResult =
  | { ok: true; id: string; publishAt: string; storyId: string | null; storyError: string | null }
  /** `spacing`: the refusal is the spacing guard (ADR 0065); sending `confirmSpacing` schedules anyway. */
  | { ok: false; error: string; spacing?: true; blocked?: string[] };

/**
 * Other posts and stories of the account near a time, for the spacing guard
 * (ADR 0065). Posts that went out, are going out or are waiting all count; a
 * story following a reel is at that reel's time and is counted once, as the reel.
 */
async function neighbours(workspaceId: string, publishAt: Date, except: string[] = []) {
  const rows = await prisma.scheduledPost.findMany({
    where: {
      workspaceId,
      id: { notIn: except },
      status: { in: ["SCHEDULED", "PUBLISHING", "PUBLISHED"] },
      publishAt: { gte: new Date(publishAt.getTime() - POST_SPACING_MS), lte: new Date(publishAt.getTime() + POST_SPACING_MS) },
    },
    select: { kind: true, afterPostId: true, publishAt: true, renderJob: { select: { reel: { select: { title: true } }, sourceJob: { select: { reel: { select: { title: true } } } } } } },
  });
  return rows
    .filter((row) => !(row.kind === "STORY" && row.afterPostId))
    .map((row) => ({ publishAt: row.publishAt, kind: row.kind, title: row.renderJob.reel?.title ?? row.renderJob.sourceJob?.reel?.title ?? null }));
}

/**
 * Queues a finished export to be posted as a Reel at a wall-clock time in
 * the viewer's time zone, and with `story` (the default) a story cut of its
 * opening right after it. The caption is the reel's, as saved right now.
 */
type ScheduleInput = {
  requestId?: string;
  jobId: string;
  caption?: string;
  local: string;
  timeZone: string;
  audio?: unknown;
  aiGenerated?: boolean;
  story?: boolean;
  confirmSpacing?: boolean;
  postAnyway?: boolean;
};

export async function schedulePost(input: ScheduleInput): Promise<ScheduleResult> {
  const user = await getCurrentUser();
  if (!input.requestId) return createScheduled(input, user);
  const id = postRequestId(user.workspaceId, "schedule:" + input.requestId);
  const replay = async (): Promise<ScheduleResult | null> => {
    const post = await prisma.scheduledPost.findFirst({
      where: { id, workspaceId: user.workspaceId },
      include: { stories: { select: { id: true }, take: 1 } },
    });
    if (!post) return null;
    const storyId = post.stories[0]?.id ?? null;
    return { ok: true, id, publishAt: post.publishAt.toISOString(), storyId,
      storyError: !storyId && input.story !== false ? "Open Scheduled posts to add the Story." : null };
  };
  return postOnce<ScheduleResult>(replay, async () => {
    const result = await createScheduled(input, user, id);
    // Another submit can commit while this one is checking spacing or quota.
    return result.ok ? result : (await replay()) ?? result;
  });
}

async function createScheduled(input: ScheduleInput, user: Awaited<ReturnType<typeof getCurrentUser>>, id?: string): Promise<ScheduleResult> {
  const problem = await postingProblem(user.workspaceId);
  if (problem) return { ok: false, error: problem };
  const audio = input.audio == null ? null : parseInstagramAudioChoice(input.audio);
  if (input.audio != null && !audio) return { ok: false, error: "That Instagram sound could not be read. Pick it again." };

  const publishAt = zonedLocalToUtc(String(input.local), String(input.timeZone));
  if (!publishAt) return { ok: false, error: "Pick a date and time." };
  const tooSoonOrFar = publishAtProblem(publishAt, new Date());
  if (tooSoonOrFar) return { ok: false, error: tooSoonOrFar };

  const account = await prisma.socialAccount.findUnique({ where: { workspaceId_provider: { workspaceId: user.workspaceId, provider: "instagram" } } });
  if (!account) return { ok: false, error: "Connect an Instagram professional account first (Account tab)." };
  if (account.expiresAt && account.expiresAt.getTime() < publishAt.getTime()) {
    return { ok: false, error: "Your Instagram connection runs out before then. Reconnect it on the Account tab, then schedule." };
  }

  const job = await postableJob(user.workspaceId, String(input.jobId));
  if (!job) return { ok: false, error: "This export has not finished." };
  // The render checks (ADR 0071) stop a scheduled post the same way as an immediate one.
  const gate = await postGate(job);
  if (gate.blocked && !input.postAnyway) return { ok: false, error: gate.reason ?? "This export failed its checks.", blocked: gate.reasons };
  if (gate.blocked) console.warn(postAnywayLine({ jobId: job.id, userId: user.id, action: "schedule", reasons: gate.reasons }));
  const caption = job.reel?.caption ?? job.caption ?? "";
  if (input.caption !== undefined && input.caption !== caption) return { ok: false, error: "The saved caption changed. Review it before scheduling." };
  const captionProblem = publicationCaptionProblem(caption);
  if (captionProblem) return { ok: false, error: captionProblem };

  const waiting = await prisma.scheduledPost.count({ where: { workspaceId: user.workspaceId, status: { in: ["SCHEDULED", "PUBLISHING"] } } });
  if (waiting >= MAX_WAITING) return { ok: false, error: `You have ${waiting} posts waiting. Cancel one, or wait for some to go out.` };

  if (!input.confirmSpacing) {
    const warning = spacingWarning(publishAt, await neighbours(user.workspaceId, publishAt));
    if (warning) return { ok: false, error: `${warning[0].toUpperCase()}${warning.slice(1)}`, spacing: true };
  }

  const story = input.story !== false;
  let cut: { id: string } | null = null;
  let storyError: string | null = null;
  if (story) {
    try {
      cut = await ensureStoryCut(user, job, account.username);
    } catch (error) {
      console.error("Scheduled story cut failed", error);
      storyError = "The reel is scheduled. Open Scheduled posts to try adding its Story again.";
    }
  }
  const aiGenerated = input.aiGenerated === true;
  const { post, storyPost } = await prisma.$transaction(async (tx) => {
    const post = await tx.scheduledPost.create({ data: { ...reelPostData(user, job, { publishAt, audio, aiGenerated }), id } });
    const storyPost = cut ? await tx.scheduledPost.create({ data: storyPostData(user, { renderJobId: cut.id, publishAt, afterPostId: post.id, aiGenerated }) }) : null;
    return { post, storyPost };
  });
  revalidatePath("/scheduled");
  return { ok: true, id: post.id, publishAt: publishAt.toISOString(), storyId: storyPost?.id ?? null, storyError };
}

const storyRemovalLate = "The Reel is already publishing or published, so its Story can no longer be removed.";

async function cancelWaiting(workspaceId: string, id: string, removeStory = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const target = await tx.scheduledPost.findFirst({
          where: { id, workspaceId, ...(removeStory ? { kind: "REEL" as const } : {}) },
          select: { afterPostId: true },
        });
        if (!target) return "late";
        const parentId = target.afterPostId ?? id;
        const [parent] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "ScheduledPost" WHERE id = ${parentId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
        const childOnly = removeStory || !!target.afterPostId;
        if (parent?.status !== "SCHEDULED") {
          return childOnly && (parent?.status === "PUBLISHING" || parent?.status === "PUBLISHED") ? "parent-late" : "late";
        }
        const data = { status: "CANCELLED" as const, nextCheckAt: null };
        if (!childOnly) {
          await tx.scheduledPost.update({ where: { id: parentId }, data });
        }
        const children = { workspaceId, afterPostId: parentId, ...(target.afterPostId ? { id } : {}) };
        const changed = await tx.scheduledPost.updateMany({ where: { ...children, status: "SCHEDULED" }, data });
        if (childOnly && !changed.count) {
          if (target.afterPostId || await tx.scheduledPost.count({ where: { ...children, status: { in: ["PUBLISHING", "PUBLISHED"] } } })) return "late";
        }
        return "1";
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "P2034") throw error;
      if (attempt >= 2) return "changed";
    }
  }
}

/** Cancels a post that is still waiting (and the story waiting to follow it). One already publishing cannot be stopped. */
export async function cancelScheduled(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  const cancelled = await cancelWaiting(user.workspaceId, String(formData.get("id") ?? ""));
  revalidatePath("/scheduled");
  const previous = new URLSearchParams(String(formData.get("query") ?? ""));
  const params = new URLSearchParams({ cancelled });
  for (const key of ["status", "queue", "history"]) {
    const value = previous.get(key);
    if (value) params.set(key, value);
  }
  redirect(`/scheduled?${params}`);
}

export type StoryToggleResult = { ok: true; storyId: string | null } | { ok: false; error: string };

/**
 * Adds a story to a waiting reel post (its cut is rendered now, and goes out
 * right after the reel), or drops the one waiting. A reel already going out
 * keeps what it had.
 */
export async function setScheduledStory(input: { id: string; story: boolean }): Promise<StoryToggleResult> {
  const user = await getCurrentUser();
  if (!input.story) {
    const result = await cancelWaiting(user.workspaceId, input.id, true);
    if (result === "parent-late") return { ok: false, error: storyRemovalLate };
    if (result !== "1") return { ok: false, error: "The Story could not be removed. Refresh the queue to see its status." };
    revalidatePath("/scheduled");
    return { ok: true, storyId: null };
  }
  const post = await prisma.scheduledPost.findFirst({
    where: { id: String(input.id ?? ""), workspaceId: user.workspaceId, kind: "REEL" },
    include: { stories: { where: { status: { in: ["SCHEDULED", "PUBLISHING"] } }, select: { id: true, status: true } } },
  });
  if (!post) return { ok: false, error: "That post is gone." };
  if (post.status !== "SCHEDULED") return { ok: false, error: "That post has already started going out, so its story can no longer change." };
  const current = post.stories[0] ?? null;
  if (current) return { ok: true, storyId: current.id };
  const account = await prisma.socialAccount.findUnique({ where: { workspaceId_provider: { workspaceId: user.workspaceId, provider: "instagram" } }, select: { username: true } });
  const job = await postableJob(user.workspaceId, post.renderJobId);
  if (!account || !job) return { ok: false, error: "The export this post was made from is gone." };
  try {
    const cut = await ensureStoryCut(user, job, account.username);
    const story = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ScheduledPost" WHERE id = ${post.id} AND "workspaceId" = ${user.workspaceId} FOR UPDATE`;
      const parent = await tx.scheduledPost.findFirst({
        where: { id: post.id, workspaceId: user.workspaceId, status: "SCHEDULED" },
        include: { stories: { where: { status: { in: ["SCHEDULED", "PUBLISHING", "PUBLISHED"] } }, take: 1 } },
      });
      if (!parent) return null;
      if (parent.stories[0]) return parent.stories[0];
      return tx.scheduledPost.create({ data: storyPostData(user, {
        renderJobId: cut.id, publishAt: parent.publishAt, afterPostId: parent.id, aiGenerated: parent.aiGenerated,
      }), select: { id: true } });
    }, { isolationLevel: "Serializable" });
    if (!story) return { ok: false, error: "The post is no longer waiting." };
    revalidatePath("/scheduled");
    return { ok: true, storyId: story.id };
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2034") {
      return { ok: false, error: "The scheduled post changed. Refresh the queue and try again." };
    }
    return { ok: false, error: "The Story could not be added. Refresh the queue and try again." };
  }
}

export type SoundResult = { ok: true } | { ok: false; error: string };

/**
 * Changes (audio set) or removes (audio null) the Instagram sound of a post
 * that is still waiting. One already publishing keeps what it had.
 */
export async function setScheduledSound(input: { id: string; audio: unknown }): Promise<SoundResult> {
  const user = await getCurrentUser();
  const audio = input.audio == null ? null : parseInstagramAudioChoice(input.audio);
  if (input.audio != null && !audio) return { ok: false, error: "That Instagram sound could not be read. Pick it again." };
  const changed = await setScheduledPostAudio(prisma, { id: String(input.id ?? ""), workspaceId: user.workspaceId, audio });
  revalidatePath("/scheduled");
  return changed ? { ok: true } : { ok: false, error: "That post has already started going out, so its sound can no longer change." };
}

/** Sign only the requested queued export, after checking workspace ownership. */
export async function scheduledSoundPreview(id: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  const post = await prisma.scheduledPost.findFirst({
    where: { id, workspaceId: user.workspaceId, status: "SCHEDULED" },
    select: { renderJob: { select: { output: { select: { objectKey: true } } } } },
  });
  const key = post?.renderJob.output?.objectKey;
  if (!key) return { ok: false, error: "This post is no longer waiting, or its export is unavailable." };
  return { ok: true, url: await mediaUrl(key) };
}

export async function rescheduleScheduledPost(input: { id: string; local: string; timeZone: string; confirmSpacing?: boolean }): Promise<{ ok: true } | { ok: false; error: string; spacing?: boolean }> {
  const { workspaceId } = await getCurrentUser();
  const publishAt = zonedLocalToUtc(input.local, input.timeZone);
  if (!publishAt) return { ok: false, error: "Pick a date and time." };
  const problem = publishAtProblem(publishAt, new Date()) ?? await postingProblem(workspaceId);
  if (problem) return { ok: false, error: problem };
  const account = await prisma.socialAccount.findUnique({ where: { workspaceId_provider: { workspaceId, provider: "instagram" } } });
  if (!account || (account.expiresAt && account.expiresAt < publishAt)) return { ok: false, error: "Reconnect Instagram before changing this time." };
  if (!input.confirmSpacing) {
    const warning = spacingWarning(publishAt, await neighbours(workspaceId, publishAt, [input.id]));
    if (warning) return { ok: false, spacing: true, error: warning };
  }
  const changed = await prisma.$transaction(async tx => {
    const parent = await tx.scheduledPost.updateMany({
      where: { workspaceId, id: input.id, afterPostId: null, status: "SCHEDULED", stories: { none: { status: "PUBLISHING" } } },
      data: { publishAt },
    });
    if (!parent.count) return false;
    await tx.scheduledPost.updateMany({ where: { workspaceId, afterPostId: input.id, status: "SCHEDULED" }, data: { publishAt } });
    return true;
  }, { isolationLevel: "Serializable" });
  revalidatePath("/scheduled");
  return changed ? { ok: true } : { ok: false, error: "This post is no longer waiting. Refresh the queue to see its status." };
}
