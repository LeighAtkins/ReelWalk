"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEFAULT_USER_EMAIL, hashPassword, prisma, renderArtifactKeys, verifyPassword, keyframeStorageTransaction } from "@reelwalk/db";
import { checksKeyFor, exportAudioKeyFor, frameThumbKeyFor, renderSourceKeyFor, thumbKeyFor } from "@reelwalk/core";
import { pickAttribution } from "@/lib/attribution";
import { createSession, destroySession } from "@/lib/auth";
import { slugify } from "@/lib/slug";
import { loadSeats } from "@/lib/workspaces";
import { canManage } from "@/lib/workspace-access";
import { recordFunnelEvent } from "@/lib/funnel";
import { deleteObjects, keyframeObjectKeys } from "@/lib/storage";
import { clearAttempts, clientIp, countAttempt, MINUTE, overLimit, type Limit } from "@/lib/throttle";
import { getCurrentUser } from "@/lib/workspace";
import { safeNext } from "@/lib/safe-next";
import { soleMemberStudios, studioWithoutRemainingOwner } from "@/lib/sole-member-studios";
import { stripe } from "@/lib/stripe";
import { requireCurrentStudio } from "@/lib/submitted-studio";

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

type LoginState = { email: string; error: string };

export async function signIn(_previous: LoginState | null, formData: FormData): Promise<LoginState> {
  const next = safeNext(String(formData.get("next") ?? ""));
  const parsed = credentialsSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  const email = String(formData.get("email") ?? "").slice(0, 200);
  if (!parsed.success) return { email, error: "credentials" };

  // Ten wrong passwords for one email, or fifty from one address, in fifteen
  // minutes, and that email or address waits out the rest of the window.
  const emailKey = `login:email:${parsed.data.email}`;
  const limits: Limit[] = [
    { key: emailKey, max: 10, windowMs: 15 * MINUTE },
    { key: `login:ip:${await clientIp()}`, max: 50, windowMs: 15 * MINUTE },
  ];
  if (await overLimit(limits)) return { email, error: "throttled" };

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  // Verify even when the user is missing, so a wrong email takes as long as a wrong password.
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash ?? "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA$AA");
  if (!user || !ok) {
    await countAttempt(limits);
    return { email, error: "credentials" };
  }

  await clearAttempts([emailKey]);
  await createSession(user.id);
  redirect(next);
}

/** One-tap sign-in to the seeded demo studio, when the deployment allows it (DEMO_PASSWORD). */
export async function signInDemo(): Promise<void> {
  const password = process.env.DEMO_PASSWORD;
  if (!password) redirect("/login");
  const user = await prisma.user.findUnique({ where: { email: DEFAULT_USER_EMAIL } });
  if (!user || user.isAdmin || !(await verifyPassword(password, user.passwordHash))) redirect("/login?error=demo");
  await createSession(user.id);
  redirect("/");
}

const signUpSchema = z.object({
  name: z.string().trim().min(1, "Tell us your name").max(80),
  studio: z.string().trim().max(80),
  email: z.string().trim().toLowerCase().email("That email does not look right").max(200),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

export type SignupState = {
  values: { name: string; studio: string; email: string };
  error: string;
  existing?: boolean;
};

export async function signUp(_previous: SignupState | null, formData: FormData): Promise<SignupState> {
  const attribution = pickAttribution(formData);
  const values = {
    name: String(formData.get("name") ?? "").slice(0, 80),
    studio: String(formData.get("studio") ?? "").slice(0, 80),
    email: String(formData.get("email") ?? "").slice(0, 200),
  };
  const parsed = signUpSchema.safeParse({
    name: formData.get("name"),
    studio: formData.get("studio") ?? "",
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Check the form";
    return { values, error: message };
  }
  const { name, email, password } = parsed.data;
  const studio = parsed.data.studio || `${name.split(/\s+/)[0]}'s studio`;

  // Ten new accounts an hour from one address is plenty for an office.
  const signupLimit: Limit[] = [{ key: `signup:ip:${await clientIp()}`, max: 10, windowMs: 60 * MINUTE }];
  if (await overLimit(signupLimit)) {
    return { values, error: "Too many new accounts from this network. Try again in an hour." };
  }

  if (await prisma.user.findUnique({ where: { email } })) {
    return { values, error: "That email already has an account.", existing: true };
  }

  const passwordHash = await hashPassword(password);
  const user = await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: { slug: `${slugify(studio) || "studio"}-${randomBytes(3).toString("hex")}`, name: studio },
    });
    const created = await tx.user.create({ data: { email, name, passwordHash, workspaceId: workspace.id, ...(attribution ? { attribution } : {}) } });
    await tx.workspaceMember.create({ data: { userId: created.id, workspaceId: workspace.id, role: "OWNER" } });
    return created;
  }).catch(async (error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002" && await prisma.user.findUnique({ where: { email } })) return null;
    throw error;
  });
  if (!user) return { values, error: "That email already has an account.", existing: true };

  await countAttempt(signupLimit);
  await recordFunnelEvent({ name: "signup", userId: user.id, workspaceId: user.workspaceId, key: `signup:${user.id}` });
  await createSession(user.id);
  const next = safeNext(String(formData.get("next") ?? ""));
  redirect(next === "/" ? "/?welcome=1" : next);
}

export async function signOut(): Promise<void> {
  await destroySession();
  redirect("/login");
}

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  studio: z.string().trim().min(1).max(80),
});

export async function updateProfile(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  requireCurrentStudio(formData, user.workspaceId);
  const parsed = profileSchema.safeParse({ name: formData.get("name"), studio: formData.get("studio") });
  if (!parsed.success) redirect("/account?error=1#profile");
  if (!canManage(user.role) && parsed.data.studio !== user.workspace.name) redirect("/account?error=owner#profile");
  if (parsed.data.name === user.name && parsed.data.studio === user.workspace.name) redirect("/account?saved=unchanged#profile");
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { name: parsed.data.name } }),
    // Only an owner renames a workspace (ADR 0079).
    ...(canManage(user.role) ? [prisma.workspace.update({ where: { id: user.workspaceId }, data: { name: parsed.data.studio } })] : []),
  ]);
  redirect("/account?saved=1#profile");
}

const passwordSchema = z.object({
  current: z.string().min(1),
  password: z.string().min(8).max(200),
});

export async function changePassword(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  const parsed = passwordSchema.safeParse({ current: formData.get("current"), password: formData.get("password") });
  if (!parsed.success) redirect("/account?error=password#password");
  const limits: Limit[] = [{ key: `password:user:${user.id}`, max: 10, windowMs: 15 * MINUTE }];
  if (await overLimit(limits)) redirect("/account?error=throttled#password");
  if (!(await verifyPassword(parsed.data.current, user.passwordHash))) {
    await countAttempt(limits);
    redirect("/account?error=current#password");
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.password) } });
  redirect("/account?saved=password#password");
}

async function ignoreStripe404<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) return;
    throw error;
  }
}

async function endStudioBilling(studio: { stripeCustomerId: string | null; stripeSubscriptionId: string | null }) {
  if (!studio.stripeCustomerId && !studio.stripeSubscriptionId) return;
  const client = stripe();
  const customers = new Set<string>();
  const subscriptions = new Set<string>();
  if (studio.stripeCustomerId) customers.add(studio.stripeCustomerId);
  if (studio.stripeSubscriptionId) {
    const recorded = await ignoreStripe404(() => client.subscriptions.retrieve(studio.stripeSubscriptionId!));
    if (recorded) {
      customers.add(typeof recorded.customer === "string" ? recorded.customer : recorded.customer.id);
      if (recorded.status !== "canceled" && recorded.status !== "incomplete_expired") subscriptions.add(recorded.id);
    }
  }
  for (const customer of customers) {
    await ignoreStripe404(async () => {
      for await (const session of client.checkout.sessions.list({ customer, status: "open" })) {
        await ignoreStripe404(() => client.checkout.sessions.expire(session.id));
      }
    });
    await ignoreStripe404(async () => {
      for await (const sub of client.subscriptions.list({ customer, status: "all" })) {
        if (sub.status !== "canceled" && sub.status !== "incomplete_expired") subscriptions.add(sub.id);
      }
    });
  }
  for (const id of subscriptions) await ignoreStripe404(() => client.subscriptions.cancel(id));
}

/**
 * Deletes the signed-in user's account: the studio, every reel, upload,
 * preview and export, in the database and in storage. Asks for the password
 * again, so a borrowed phone cannot do it.
 */
export async function deleteAccount(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  const limits: Limit[] = [{ key: `password:user:${user.id}`, max: 10, windowMs: 15 * MINUTE }];
  if (await overLimit(limits)) redirect("/account?error=delete-throttled#delete");
  const password = String(formData.get("password") ?? "");
  if (formData.get("confirm") !== "yes") redirect("/account?error=confirm#delete");
  if (!(await verifyPassword(password, user.passwordHash))) {
    await countAttempt(limits);
    redirect("/account?error=delete-password#delete");
  }

  // Workspaces that go with the person (ADR 0079): every one where they are the only soul left, home workspace
  // included. One that anybody else still uses (another sign-in with it as home, or another seat) is kept for them.
  const seats = await loadSeats(user.id, user.homeWorkspaceId);
  const studios = await soleMemberStudios(user.id, seats.map((seat) => seat.workspaceId));
  const goingWith = studios.map((studio) => studio.id);
  const retained = seats.map(seat => seat.workspaceId).filter(id => !goingWith.includes(id));
  const checkOwners = async (db: Pick<typeof prisma, "workspace">) => {
    const blocked = await studioWithoutRemainingOwner(user.id, retained, db);
    if (blocked) redirect(`/account?error=delete-last-owner&studio=${encodeURIComponent(blocked.name)}#delete`);
  };
  await checkOwners(prisma);
  // Collect the files first: the rows that name them go with the workspace.
  const [media, outputs, runFiles] = await Promise.all([
    prisma.mediaAsset.findMany({ where: { workspaceId: { in: goingWith }, shared: false }, select: { id: true, objectKey: true, thumbKey: true, previewKey: true } }),
    prisma.renderOutput.findMany({ where: { job: { workspaceId: { in: goingWith } } }, select: { objectKey: true } }),
    // Every file a render run made (ADR 0094), including runs that lost their job and PC-made render sources.
    renderArtifactKeys(prisma, goingWith),
  ]);
  const keys = [
    ...media.flatMap((asset) => [asset.objectKey, asset.thumbKey, asset.previewKey, renderSourceKeyFor(asset.id), thumbKeyFor(asset.objectKey), frameThumbKeyFor(asset.objectKey)]),
    ...outputs.flatMap((output) => [output.objectKey, checksKeyFor(output.objectKey), exportAudioKeyFor(output.objectKey)]),
    ...runFiles,
  ].filter((key): key is string => Boolean(key));
  // Everything else (sessions, reels, media rows, render jobs and outputs, connected accounts, seats) cascades from
  // the workspace or the user; the user row goes last, whether or not their home workspace went with them.
  await keyframeStorageTransaction(prisma, goingWith, async tx => {
    // Same lock as admission and worker artifact writes: no late image can appear after deletion.
    await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ANY(${seats.map(seat => seat.workspaceId)}::text[]) ORDER BY "id" FOR UPDATE`;
    const stillSole = await soleMemberStudios(user.id, goingWith, tx);
    if (stillSole.length !== goingWith.length) redirect("/account?error=delete-membership#delete");
    await checkOwners(tx);
    try {
      for (const studio of stillSole) await endStudioBilling(studio);
    } catch {
      redirect("/account?error=delete-billing#delete");
    }
    await deleteObjects(await keyframeObjectKeys(goingWith));
    await tx.workspace.deleteMany({ where: { id: { in: goingWith } } });
    await tx.user.deleteMany({ where: { id: user.id } });
  }, { timeout: 30_000 });
  await deleteObjects(keys).catch((error) => console.error(`deleteAccount: ${keys.length} objects not deleted for ${goingWith.join(",")}`, error));
  await destroySession();
  redirect(goingWith.length === seats.length ? "/login?deleted=1" : "/login?deleted=shared");
}

