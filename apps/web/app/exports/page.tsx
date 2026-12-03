import { exportError } from "@/lib/export-error";
import { mediaUrl } from "@/lib/storage";
import Link from "next/link";
import { LocalTime } from "@/components/local-time";
import { exportProgressText, isActive } from "@reelwalk/core";
import { prisma } from "@reelwalk/db";
import { retryRenderJob } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { StatusBadge } from "@/components/status-badge";
import { TabBar } from "@/components/tab-bar";
import { coverUrls, readTimeline } from "@/lib/reels";
import { getCurrentUser } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function ExportsPage({ searchParams }: { searchParams: Promise<{ busy?: string; status?: string; page?: string }> }) {
  const { busy, status, page } = await searchParams;
  const user = await getCurrentUser();
  const filter = ["Ready", "Rendering", "Failed"].find(value => value === status) ?? "All";
  const index = Math.max(0, Math.min(1_000_000, Math.floor(Number(page) || 0)));
  const limit = 50;
  const rows = await prisma.renderJob.findMany({
    where: { workspaceId: user.workspaceId, kind: { not: "PREVIEW" }, status: filter === "Ready" ? "SUCCEEDED" : filter === "Failed" ? "FAILED" : filter === "Rendering" ? { in: ["QUEUED", "RUNNING"] } : undefined },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: index * limit,
    take: limit + 1,
    include: { output: { select: { objectKey: true } }, reel: { select: { id: true, title: true, timeline: true } } },
  });
  const jobs = rows.slice(0, limit);
  const downloads = await Promise.all(jobs.map(job => job.status === "SUCCEEDED" && job.output ? mediaUrl(job.output.objectKey, { downloadAs: `reelwalk-${job.id}.mp4` }) : null));
  const now = new Date();
  const covers = await coverUrls(jobs.map((job) => readTimeline(job.reel?.timeline)));

  return (
    <>
      <main className="shell">
        <AutoRefresh active={jobs.some((job) => isActive(job.status))} />
        <h1 style={{ marginBottom: 16 }}>Exports</h1>
        <nav style={{ flexWrap: "wrap", justifyContent: "flex-start" }} aria-label="Filter exports" className="field-row">
          {["All", "Ready", "Rendering", "Failed"].map(value => <Link key={value} className="btn btn-quiet small" aria-current={value === filter ? "page" : undefined} href={`/exports?status=${value}`}>{value}</Link>)}
        </nav>
        {busy ? (
          <p className="error small" role="alert" style={{ marginBottom: 12 }}>
            Several exports are already rendering. Retry when one of them has finished.
          </p>
        ) : null}
        {jobs.length === 0 && index > 0 ? (
          <div className="empty"><strong>No exports on this page.</strong>
            <Link href={`/exports?status=${filter}`}>Back to first page</Link>
          </div>
        ) : jobs.length === 0 ? (
          <div className="empty">
            <strong>{filter === "All" ? "No exports yet." : "No matching exports."}</strong>
            <span className="muted small">Open a reel and tap Export to make a video for Instagram.</span>
            <Link href="/">Open your reels</Link>
          </div>
        ) : (
          <ul className="export-list">
            {jobs.map((job, index) => (
              <li key={job.id} className="export-row" data-testid="export-row">
                <span className="mini-frame">
                  {covers[index] ? <img src={covers[index]!} alt="" /> : null}
                </span>
                <span className="export-row-body">
                  {job.reel ? (
                    <Link href={`/reels/${job.reel.id}/export?v=${job.id}`} prefetch={false}>
                      {job.reel.title}
                    </Link>
                  ) : (
                    <span>{job.caption ?? "Earlier render"}</span>
                  )}
                  <span className="muted small">
                    <LocalTime date={job.createdAt} />
                    {job.status === "RUNNING" ? `, ${job.progress}%` : ""}
                    {job.attempt > 1 ? `, attempt ${job.attempt}` : ""}
                  </span>
                  <StatusBadge status={job.status} />
                  {isActive(job.status) ? (
                    <span className="small muted">{[exportProgressText(job, now).phase, exportProgressText(job, now).detail].filter(Boolean).join(" · ")}</span>
                  ) : null}
                  {job.status === "FAILED" && job.error ? (
                    <span className="small muted">
                      {exportError(job.error)}
                    </span>
                  ) : null}
                </span>
                {job.status === "FAILED" ? (
                  <form action={retryRenderJob}>
                    <input type="hidden" name="jobId" value={job.id} />
                    <button className="btn btn-quiet" type="submit">
                      Retry
                    </button>
                  </form>
                ) : (
                  downloads[index] ? <a className="btn btn-quiet" download href={downloads[index]!}>Download</a> : <span />
                )}
              </li>
            ))}
          </ul>
        )}
        {index > 0 && <Link className="btn btn-quiet" href={`/exports?status=${filter}&page=${index - 1}`}>Previous page</Link>}
        {rows.length > limit && <Link className="btn btn-quiet" href={`/exports?status=${filter}&page=${index + 1}`}>Next page</Link>}
      </main>
      <TabBar />
    </>
  );
}
