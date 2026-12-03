"use server";

import { prisma } from "@reelwalk/db";
import { getCurrentUser, mediaScope } from "@/lib/workspace";
import { mediaUrl } from "@/lib/storage";

export async function refreshFurniturePhoto(id: string) {
  const user = await getCurrentUser();
  const asset = await prisma.mediaAsset.findFirst({ where: { ...mediaScope(user.workspaceId), id, kind: "IMAGE" }, select: { objectKey: true } });
  return asset ? mediaUrl(asset.objectKey) : null;
}
