import Link from "next/link";
import { BrandMark } from "@/components/icons";
import { SUPPORT_EMAIL } from "@/lib/email";

/** Public pages: privacy, terms, data deletion (linked from the Meta app settings), and the free guide. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="legal">
      <header className="share-head">
        <Link href="/" className="brand">
          <BrandMark />
          ReelWalk
        </Link>
      </header>
      <main id="main-content" tabIndex={-1}>{children}</main>
      <footer className="muted small" style={{ marginTop: 32 }}>
        <Link href="/privacy" className="link">
          Privacy
        </Link>
        {" · "}
        <Link href="/terms" className="link">
          Terms
        </Link>
        {" · "}
        <Link href="/data-deletion" className="link">
          Data deletion
        </Link>
        {" · "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="link">
          Contact
        </a>
      </footer>
    </div>
  );
}
