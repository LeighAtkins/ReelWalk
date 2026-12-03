import { prisma } from "@reelwalk/db";

export function soleMemberStudios(userId: string, ids: string[], db: Pick<typeof prisma, "workspace"> = prisma) {
  return db.workspace.findMany({
    where: { id: { in: ids }, users: { none: { id: { not: userId } } }, members: { none: { userId: { not: userId } } } },
    select: { id: true, name: true, stripeCustomerId: true, stripeSubscriptionId: true },
  });
}

/** A home user without an explicit seat is a legacy owner of this studio. */
export async function studioWithoutRemainingOwner(userId: string, retained: string[], db: Pick<typeof prisma, "workspace"> = prisma) {
  for (const workspaceId of retained) {
    const studio = await db.workspace.findFirst({
      where: {
        id: workspaceId,
        members: { none: { userId: { not: userId }, role: "OWNER" } },
        users: { none: { id: { not: userId }, memberships: { none: { workspaceId } } } },
      },
      select: { name: true },
    });
    if (studio) return studio;
  }
  return null;
}
