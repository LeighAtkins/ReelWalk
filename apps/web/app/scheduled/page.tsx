import type { Metadata } from "next";
import Link from "next/link";
import { insightsLine, instagramAudioLabel } from "@reelwalk/core";
import { prisma, type ScheduledPostStatus } from "@reelwalk/db";
import { cancelScheduled } from "@/app/scheduled-actions";
import { Suspense } from "react";
import { QueueRefresh, ScheduledTime } from "@/components/scheduled-time";
import { BackIcon, MusicIcon } from "@/components/icons";
import { LocalTime } from "@/components/local-time";
import { ScheduledSound } from "@/components/scheduled-sound";
import { ScheduledStory } from "@/components/scheduled-story";
import { SubmitButton } from "@/components/submit-button";
import { TabBar } from "@/components/tab-bar";
import { postInsights } from "@/lib/instagram-messaging";
import { getCurrentUser } from "@/lib/workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Scheduled posts · ReelWalk" };

const LABELS: Record<ScheduledPostStatus, string> = {
  SCHEDULED: "Scheduled",
  PUBLISHING: "Posting",
  PUBLISHED: "Posted",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};

type Row = Awaited<ReturnType<typeof loadPosts>>[number];

function loadPosts(workspaceId: string, upcoming: boolean, filter: ScheduledPostStatus | undefined, page: number) {
  return prisma.scheduledPost.findMany({
    where: { workspaceId, status: { in: (upcoming ? ["SCHEDULED", "PUBLISHING"] as const : ["PUBLISHED", "FAILED", "CANCELLED"] as const).filter(value => !filter || value === filter) } },
    orderBy: [{ publishAt: upcoming ? "asc" : "desc" }, { id: "asc" }],
    skip: page * 30,
    take: 31,
    include: {
      // A story cut has no reel of its own; its export (sourceJob) does (ADR 0065).
      renderJob: { select: { caption: true, reel: { select: { id: true, title: true } }, sourceJob: { select: { id: true, reel: { select: { id: true, title: true } } } } } },
      stories: { where: { status: { in: ["SCHEDULED", "PUBLISHING"] } }, select: { id: true } },
    },
  });
}

/** The studio's queue of Instagram posts: what is coming, and what happened to the rest. */
export default async function ScheduledPage({ searchParams }: { searchParams: Promise<{ cancelled?: string; status?: string; queue?: string; history?: string }> }) {
  const { cancelled, status, queue, history } = await searchParams;
  const user = await getCurrentUser();
  const filter = Object.keys(LABELS).find(key => key === status) as ScheduledPostStatus | undefined;
  const pageNumber = (value?: string) => Math.max(0, Math.min(1000000, Math.floor(Number(value) || 0)));
  const queuePage = pageNumber(queue);
  const historyPage = pageNumber(history);
  const pageHref = (q: number, h: number) => `/scheduled?status=${filter ?? "All"}&queue=${q}&history=${h}`;
  const [upcomingRows, pastRows, account] = await Promise.all([
    loadPosts(user.workspaceId, true, filter, queuePage),
    loadPosts(user.workspaceId, false, filter, historyPage),
    prisma.socialAccount.findUnique({
      where: { workspaceId_provider: { workspaceId: user.workspaceId, provider: "instagram" } },
      select: { username: true, messagingToken: true },
    }),
  ]);
  const upcoming = upcomingRows.slice(0, 30);
  const past = pastRows.slice(0, 30);
  const token = account?.messagingToken;
  return (
    <>
      <main className="shell">
        <QueueRefresh due={upcoming.find(post => post.status === "SCHEDULED")?.publishAt.getTime() ?? null} publishing={upcoming.some(post => post.status === "PUBLISHING")} />
        <header className="shell-head">
          <Link href="/account" className="btn btn-quiet" prefetch={false}>
            <BackIcon size={18} />
            Account
          </Link>
        </header>
        <h1 style={{ marginBottom: 4 }}>Scheduled posts</h1>
        <p className="muted small" style={{ marginBottom: 16 }}>
          {account ? `Reels and stories queued to post to @${account.username}. ` : "Connect Instagram on the Account tab to schedule posts. "}
          Schedule one from an export&apos;s screen; times are shown in your time zone. A story goes out right after its reel, never before.
        </p>
        <nav style={{ flexWrap: "wrap", justifyContent: "flex-start" }} className="field-row" aria-label="Filter scheduled posts">
          <Link className="btn btn-quiet small" aria-current={!filter ? "page" : undefined} href="/scheduled">All</Link>
          {Object.entries(LABELS).map(([key, label]) => <Link key={key} className="btn btn-quiet small" aria-current={filter === key ? "page" : undefined} href={`/scheduled?status=${key}`}>{label}</Link>)}
        </nav>
        {cancelled === "1" ? (
          <p className="toast" role="status">
            Cancelled. Nothing will be posted.
          </p>
        ) : null}
        {cancelled === "parent-late" && <p className="error small" role="alert">The Reel is already publishing or published, so its Story can no longer be removed.</p>}
        {cancelled === "changed" && <p className="error small" role="alert">The post changed during cancellation. Refresh the queue and try again.</p>}
        {cancelled === "late" ? (
          <p className="error small" role="alert">
            That post had already started going out, so it could not be cancelled.
          </p>
        ) : null}

        {(!filter || filter === "SCHEDULED" || filter === "PUBLISHING") && <section className="scheduled-section" aria-labelledby="upcoming-heading">
          <h2 id="upcoming-heading">Coming up</h2>
          {upcoming.length === 0 ? (
            <div className="empty">
              <strong>Nothing scheduled.</strong>
              <span className="muted small">Open a finished export and tap Schedule to post it later.</span>
              <Link href="/exports?status=Ready">View finished exports</Link>
            </div>
          ) : (
            <ul className="export-list" data-testid="scheduled-upcoming">
              {upcoming.map((post) => (
                <PostRow key={post.id} post={post} query={pageHref(queuePage, historyPage).split("?")[1]!} />
              ))}
            </ul>
          )}
          {queuePage > 0 && <Link href={pageHref(queuePage - 1, historyPage)}>Previous scheduled posts</Link>}
          {upcomingRows.length > 30 && <Link href={pageHref(queuePage + 1, historyPage)}>Load more</Link>}
        </section>}

        {(past.length > 0 || historyPage > 0 || (filter && filter !== "SCHEDULED" && filter !== "PUBLISHING")) ? (
          <section className="scheduled-section" aria-labelledby="past-heading">
            <h2 id="past-heading">Earlier</h2>
            {account && !token && past.some((post) => post.status === "PUBLISHED") ? (
              <p className="muted small" data-testid="insights-reconnect">
                To see views and watch time here, <Link href="/account#replies">reconnect Instagram on the Account tab</Link>.
              </p>
            ) : null}
            <ul className="export-list" data-testid="scheduled-past">
              {past.map((post) => (
                <PostRow key={post.id} post={post} query={pageHref(queuePage, historyPage).split("?")[1]!} token={token} />
              ))}
            </ul>
            {!past.length && <p>No matching posts. <Link href="/exports?status=Ready">View finished exports</Link></p>}
            {historyPage > 0 && <Link href={pageHref(queuePage, historyPage - 1)}>Previous posts</Link>}
            {pastRows.length > 30 && <Link href={pageHref(queuePage, historyPage + 1)}>Load more</Link>}
          </section>
        ) : null}
      </main>
      <TabBar />
    </>
  );
}

function PostRow({ post, token, query }: { post: Row; query: string; token?: string | null }) {
  const reel = post.renderJob.reel ?? post.renderJob.sourceJob?.reel ?? null;
  const version = post.renderJob.sourceJob?.id ?? post.renderJobId;
  const story = post.kind === "STORY";
  return (
    <li className="export-row scheduled-row" data-testid="scheduled-row" data-status={post.status} data-id={post.id} data-kind={post.kind}>
      <div className="export-row-body">
        {reel ? (
          <Link href={`/reels/${reel.id}/export?v=${version}`} prefetch={false}>
            {story ? `Story · ${reel.title}` : reel.title}
          </Link>
        ) : (
          <span>{story ? "Story · earlier export" : "Earlier export"}</span>
        )}
        {story ? (
          <span className="muted small" data-testid="scheduled-kind">
            {post.afterPostId ? "Goes out right after the reel" : "A story on its own"}
            {post.status === "PUBLISHING" && !post.containerId ? ", waiting for it" : ""}
          </span>
        ) : null}
        <span className="muted small">
          <LocalTime date={post.publishedAt ?? post.publishAt} />
          {post.status === "PUBLISHING" && post.attempts > 0 ? `, retry ${post.attempts}` : ""}
        </span>
        <span className={`badge badge-${post.status.toLowerCase()}`} data-testid="scheduled-status">
          {LABELS[post.status]}
        </span>
        {post.caption ? (
          <span className="small muted" title={post.caption} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {post.caption}
          </span>
        ) : null}
        {post.status === "SCHEDULED" && !story ? <ScheduledStory postId={post.id} initial={post.stories.length > 0} /> : null}
        {post.status === "SCHEDULED" && !story ? (
          <ScheduledSound
            postId={post.id}
            initial={
              post.audioId
                ? { audioId: post.audioId, title: post.audioTitle ?? post.audioId, artist: post.audioArtist, audioVolume: post.audioVolume ?? 100, videoVolume: post.videoVolume ?? 0 }
                : null
            }
          />
        ) : post.audioId && !story ? (
          <span className="small muted sound-label" data-testid="scheduled-sound-label">
            <MusicIcon size={14} />
            {instagramAudioLabel({ title: post.audioTitle ?? post.audioId, artist: post.audioArtist })}
          </span>
        ) : null}
        {token && post.kind === "REEL" && post.status === "PUBLISHED" && post.mediaId && <Suspense fallback={null}><Insights token={token} mediaId={post.mediaId} /></Suspense>}
        {post.status === "PUBLISHED" && post.permalink ? (
          <a className="link small" href={post.permalink} target="_blank" rel="noopener" data-testid="scheduled-permalink">
            Open on Instagram
          </a>
        ) : null}
        {post.status === "SCHEDULED" && !post.afterPostId && <ScheduledTime id={post.id} date={post.publishAt} />}
        {post.status === "FAILED" && reel && <Link className="link" href={`/reels/${reel.id}/export?v=${version}${story ? "#story" : ""}`}>{story ? "Retry Story" : "Schedule again"}</Link>}
        {post.status === "FAILED" && post.error ? (
          <span className="small error" data-testid="scheduled-error">
            {post.error}
          </span>
        ) : null}
      </div>
      {post.status === "SCHEDULED" ? (
        <form action={cancelScheduled}>
          <input type="hidden" name="query" value={query} />
          <input type="hidden" name="id" value={post.id} />
          <SubmitButton className="btn btn-quiet" pendingLabel="Cancelling…" testId="scheduled-cancel">
            Cancel
          </SubmitButton>
        </form>
      ) : (
        <span />
      )}
    </li>
  );
}

async function Insights({ token, mediaId }: { token: string; mediaId: string }) {
  const result = await postInsights(token, mediaId);
  if (result === "permission") return <Link data-testid="insights-reconnect" href="/account#replies">Reconnect Instagram to see insights</Link>;
  return result ? <span className="small" data-testid="scheduled-insights">{insightsLine(result)}</span> : null;
}
