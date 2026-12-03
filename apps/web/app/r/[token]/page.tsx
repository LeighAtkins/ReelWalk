import { cache } from "react";
import { PublicCopyCaption, PublicShareLink } from "./public-share-link";
import styles from "./share.module.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@reelwalk/db";
import { FeatureConsent } from "@/components/feature-consent";
import { BrandMark, DownloadIcon } from "@/components/icons";
import { outputUrls } from "@/lib/render-jobs";
import { appUrl } from "@/lib/app-url";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The public page behind a share link. No sign-in: anyone with the link can
 * watch the latest export, read the caption and download the file. The owner
 * turns the link off from the export screen.
 */

const loadShared = cache(async (token: string) => {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null;
  const reel = await prisma.reel.findUnique({
    where: { shareToken: token },
    include: {
      workspace: { select: { name: true } },
      renderJobs: { where: { status: "SUCCEEDED", kind: "REEL" }, orderBy: { finishedAt: "desc" }, take: 1, include: { output: true } },
    },
  });
  if (!reel) return null;
  const job = reel.renderJobs[0] ?? null;
  const urls = job ? await outputUrls(job) : null;
  return { reel, urls };
});

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const shared = await loadShared(token);
  if (!shared) return { title: "ReelWalk" };
  const base = await appUrl();
  return {
    title: `${shared.reel.title} · ${shared.reel.workspace.name}`,
    description: shared.reel.caption.split("\n")[0] || "A reel made with ReelWalk",
    openGraph: {
      type: "video.other",
      title: shared.reel.title,
      description: shared.reel.caption.split("\n")[0] || undefined,
      url: `${base}/r/${token}`,
      videos: shared.urls ? [{ url: shared.urls.playUrl, type: "video/mp4" }] : undefined,
    },
    robots: { index: false },
  };
}

export default async function SharedReelPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ featured?: string }>;
}) {
  const [{ token }, { featured }] = await Promise.all([params, searchParams]);
  const shared = await loadShared(token);
  if (!shared) notFound();
  const { reel, urls } = shared;
  // The owner, looking at their own link, gets the same consent box as the export screen.
  const viewer = await getSessionUser();
  const owner = viewer?.workspaceId === reel.workspaceId;
  const instagram = owner
    ? await prisma.socialAccount.findUnique({ where: { workspaceId_provider: { workspaceId: reel.workspaceId, provider: "instagram" } }, select: { username: true } })
    : null;

  return (
    <main id="main-content" tabIndex={-1} className={`share ${styles.page}`}>
      <header className="share-head">
        <span className="brand">
          <BrandMark />
          ReelWalk
        </span>
        <span className="muted small">{reel.workspace.name}</span>
      </header>

      <section className={`export ${styles.layout}`} data-testid="shared-reel">
        <div className={`export-frame ${styles.player}`}>
          {urls ? (
            <video src={urls.playUrl} controls playsInline autoPlay muted loop data-testid="shared-video" />
          ) : (
            <span className="export-figure" role="status">
              <strong>Not exported yet</strong>
              <span className="small">Check back once the video has finished rendering.</span>
            </span>
          )}
        </div>
        <div className={styles.details}>
        {urls ? (
          <div className="export-actions">
            <a className="btn" href={urls.downloadUrl} download>
              <DownloadIcon size={18} />
              Save video
            </a>
            {reel.caption ? <PublicCopyCaption caption={reel.caption} /> : null}
            <PublicShareLink />
            <a className="btn btn-quiet" href="https://www.instagram.com/" target="_blank" rel="noopener">
              Open Instagram
            </a>
            <p className="muted small" style={{ gridColumn: "1 / -1" }}>
              Save the video, paste the caption, post it as a Reel.
            </p>
          </div>
        ) : null}
        <div>
          <h1>{reel.title}</h1>
          {reel.caption ? (
            <p className={`caption-box ${styles.caption}`} style={{ marginTop: 10 }} data-testid="shared-caption">
              {reel.caption}
            </p>
          ) : null}
        </div>
        </div>
        {owner && urls ? (
          <FeatureConsent
            reelId={reel.id}
            consent={reel.featureConsent}
            handle={reel.featureHandle}
            suggestedHandle={instagram?.username ?? null}
            back={`/r/${token}#featured`}
            status={featured}
          />
        ) : null}
      </section>
    </main>
  );
}
