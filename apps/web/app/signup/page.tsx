import type { Metadata } from "next";
import { DEFAULT_USER_EMAIL } from "@reelwalk/db";
import { safeNext } from "@/lib/safe-next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignupForm } from "@/components/signup-form";
import { BrandMark } from "@/components/icons";
import { pickAttribution } from "@/lib/attribution";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Create your studio · ReelWalk" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  // utm_* and click ids from the link that brought them here ride along in hidden fields and are stored with the new user (ADR 0080).
  const attribution = pickAttribution(params);
  const next = safeNext(params.next);
  const user = await getSessionUser();
  if (user && user.email !== DEFAULT_USER_EMAIL) redirect(next);

  return (
    <main id="main-content" tabIndex={-1} className="auth">
      <header className="auth-brand">
        <span className="brand">
          <BrandMark />
          ReelWalk
        </span>
        <h1>Your studio, in about a minute.</h1>
        <p className="muted">Comes stocked with songs whose beat is already found and 360 rooms to practise on. Bring your own photos and video for the real thing.</p>
      </header>

      <SignupForm next={next} attribution={attribution} />
      <p className="muted small auth-legal">
        By creating a studio you agree to the{" "}
        <Link href="/terms" className="link">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="link">
          Privacy Policy
        </Link>
        .
      </p>
    </main>
  );
}
