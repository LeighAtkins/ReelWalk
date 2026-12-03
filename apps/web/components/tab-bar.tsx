"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AccountIcon, ExportsIcon, PlanIcon, ReelsIcon } from "./icons";

const TABS = [
  { href: "/", label: "Reels", Icon: ReelsIcon, match: (path: string) => path === "/" },
  { href: "/exports", label: "Exports", Icon: ExportsIcon, match: (path: string) => path.startsWith("/exports") },
  { href: "/account", label: "Account", Icon: AccountIcon, match: (path: string) => path.startsWith("/account") },
];

const studioLinks = [
  ["/create", "Create"], ["/plans", "Shot plans"], ["/campaigns", "Campaigns"],
  ["/references", "Style references"], ["/scheduled", "Scheduled"], ["/feedback", "Feedback"],
] as const;

// These studio destinations share the root layout and have no page-level bar.
export function StudioDestinationTabs() {
  const pathname = usePathname();
  if (!/^\/(create|plans|campaigns|references)(?:\/|$)/.test(pathname)) return null;
  return <div className="studio-nav-space"><TabBar key={pathname} /></div>;
}

export function TabBar() {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const active = studioLinks.some(([href]) => pathname === href || pathname.startsWith(href + "/"));
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map(({ href, label, Icon, match }) => (
        <Link
          key={href}
          href={href}
          className="tab"
          aria-current={match(pathname) ? "page" : undefined}
        >
          <Icon />
          {label}
        </Link>
      ))}
      <button type="button" className="tab studio-trigger" aria-haspopup="dialog" aria-expanded={open} data-active={active}
        onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
        <PlanIcon />Studio
      </button>
      <dialog ref={dialog} className="studio-dialog" aria-label="Studio" onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className="studio-panel">
          <header><h2>Studio</h2><button type="button" className="btn btn-quiet" onClick={() => dialog.current?.close()}>Close</button></header>
          {studioLinks.map(([href, label]) => (
            <Link key={href} href={href === "/feedback" && pathname !== href ? `/feedback?from=${encodeURIComponent(pathname)}` : href}
              aria-current={pathname === href ? "page" : undefined} prefetch={false} onClick={() => dialog.current?.close()}>
              {label}
            </Link>
          ))}
        </div>
      </dialog>
    </nav>
  );
}
