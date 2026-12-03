import { INSTAGRAM } from "@reelwalk/core";
import { prisma } from "@reelwalk/db";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";

const caption = z.string().max(INSTAGRAM.captionMaxChars);
const input = z.union([
  z.object({ caption, expectedCaption: z.string(), force: z.literal(false).optional() }),
  z.object({ caption, force: z.literal(true), expectedCaption: z.string().optional() }),
]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, reason: "signed-out" }, { status: 401 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({
    ok: false, reason: "invalid", message: `Use a caption of up to ${INSTAGRAM.captionMaxChars} characters.`,
  }, { status: 400 });
  const { id } = await params;
  const scope = { id, workspaceId: user.workspaceId };
  const { caption, expectedCaption } = parsed.data;
  const updated = await prisma.reel.updateMany({
    where: { ...scope, ...(!parsed.data.force && { caption: expectedCaption }) },
    data: { caption },
  });
  if (updated.count) return Response.json({ ok: true });
  const current = await prisma.reel.findFirst({ where: scope, select: { caption: true } });
  if (!current) return Response.json({ ok: false, reason: "missing" }, { status: 404 });
  return Response.json({ ok: false, reason: "conflict", serverCaption: current.caption }, { status: 409 });
}
