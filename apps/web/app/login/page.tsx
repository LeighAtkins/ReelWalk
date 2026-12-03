import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { safeNext } from "@/lib/safe-next";
import { signInDemo } from "@/app/auth-actions";
import { BrandMark } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · ReelWalk" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string; deleted?: string }> }) {
  const { error, next, deleted } = await searchParams;
  const target = safeNext(next);
  if (await getSessionUser()) redirect(target);
  const demo = Boolean(process.env.DEMO_PASSWORD);

  return (
    <main id="main-content" tabIndex={-1} className="auth">
      <header className="auth-brand">
        <span className="brand">
          <BrandMark />
          ReelWalk
        </span>
        <h1>Make the reel. Post it. Go outside.</h1>
        <p className="muted">Walkthrough reels for listings, dish-by-dish reels for restaurants. Cut on your phone, rendered in the cloud.</p>
      </header>

      <LoginForm next={target} initialError={error} deleted={deleted} />
      <p className="muted small auth-legal">
        <Link href="/terms" className="link">
          Terms
        </Link>{" "}
        ·{" "}
        <Link href="/privacy" className="link">
          Privacy
        </Link>
      </p>

      {demo ? (
        <form action={signInDemo} className="auth-demo">
          <SubmitButton className="btn btn-quiet btn-block" pendingLabel="Opening the demo…" testId="demo-login">
            Look around the demo studio
          </SubmitButton>
          <p className="muted small">A furnished home tour, music and sample reels, ready to remix.</p>
        </form>
      ) : null}
    </main>
  );
}
