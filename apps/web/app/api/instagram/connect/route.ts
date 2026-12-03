import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { canManage } from "@/lib/workspace-access";
import { appUrl } from "@/lib/app-url";
import { instagramAuthUrl, isInstagramConfigured } from "@/lib/instagram";
import { workspacePlan } from "@/lib/plans";
import { getCurrentUser } from "@/lib/workspace";

/** Starts Facebook Login for the signed-in user. The state cookie ties the callback to this browser. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  const base = await appUrl();
  const submitted = new URL(request.url).searchParams.get("workspaceId");
  if (submitted !== null && submitted !== user.workspaceId) return NextResponse.redirect(`${base}/account?workspace=changed#workspaces`);
  if (!canManage(user.role)) return NextResponse.redirect(`${base}/account?instagram=owner#instagram`);
  if (!isInstagramConfigured()) return NextResponse.redirect(`${base}/account?instagram=unconfigured`);
  if (!(await workspacePlan(user.workspaceId)).plan.instagram) return NextResponse.redirect(`${base}/account?instagram=plan`);

  const state = randomBytes(16).toString("base64url");
  (await cookies()).set("rw_ig_state", `${user.id}:${user.workspaceId}:${state}`, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: base.startsWith("https://") });
  return NextResponse.redirect(instagramAuthUrl(`${base}/api/instagram/callback`, state));
}
