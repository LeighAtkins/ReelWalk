import { recoverableReferenceStatuses } from "@/lib/reference-status";
import { deleteObjects } from "@/lib/storage";
import { prisma } from "@reelwalk/db";
import { getSessionUser } from "@/lib/auth";
import { getStyleReference } from "@/lib/style-references";

export const dynamic = "force-dynamic";

/** One style reference (ADR 0102): its status while it is read, then its recipe, summary and the effects not yet drawn. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, message: "You were signed out. Sign in again." }, { status: 401 });
  const { id } = await params;
  const reference = await getStyleReference(user.workspaceId, id);
  if (!reference) return Response.json({ ok: false, message: "That reference is not in this workspace." }, { status: 404 });
  return Response.json({ ok: true, reference });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  const user = await getSessionUser();
  if (!user) return new Response(null, { status: 401 });
  const { id } = await params;
  // Delete the owning asset so the cascading reference deletion can never expose it.
  const where = { workspaceId: user.workspaceId,
    styleReference: { is: { id, status: { in: [...recoverableReferenceStatuses] } } },
  };
  const asset = await prisma.mediaAsset.findFirst({ where, select: { id: true, objectKey: true, thumbKey: true, previewKey: true } });
  if (!asset) return new Response(null, { status: 409 });
  // Older references can point at media already in use. Keep their exclusion relation.
  if (!asset.objectKey.startsWith(`uploads/${user.workspaceId}/references/`)) {
    const hidden = await prisma.styleReference.updateMany({ where: { id, workspaceId: user.workspaceId, status: { in: [...recoverableReferenceStatuses] } }, data: { status: "discarded" } });
    return new Response(null, { status: hidden.count ? 204 : 409 });
  }
  const removed = await prisma.$transaction(async tx => {
    const claimed = await tx.styleReference.deleteMany({ where: { id, workspaceId: user.workspaceId, mediaAssetId: asset.id, status: { in: [...recoverableReferenceStatuses] } } });
    if (!claimed.count) return false;
    await tx.mediaAsset.delete({ where: { id: asset.id } });
    return true;
  });
  if (!removed) return new Response(null, { status: 409 });
  await deleteObjects([asset.objectKey, asset.thumbKey, asset.previewKey].filter((key): key is string => !!key))
    .catch(error => console.error("Reference storage cleanup failed", asset.id, error));
  return new Response(null, { status: 204 });
}
