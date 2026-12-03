"use client";

import { useState, useTransition } from "react";
import { setShareLink } from "@/app/actions";
import { copyText } from "@/lib/clipboard";
import { useDeliveryDraft } from "./export-delivery-panel";
import { CheckIcon, LinkIcon } from "./icons";

/**
 * A link anyone can open: the video, the caption and a Save button, no
 * sign-in. Works from every phone and messenger, including where the share
 * sheet cannot attach a file (plain HTTP). The owner can switch it off.
 */
export function ShareLink({ reelId, initialUrl, older = false }: { older?: boolean; reelId: string; initialUrl: string | null }) {
  const draft = useDeliveryDraft();
  const [captionError, setCaptionError] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [url, setUrl] = useState(initialUrl);
  const [state, setState] = useState<"idle" | "copied" | "shared" | "manual">("idle");
  const [pending, start] = useTransition();

  async function share(link: string) {
    if (await draft?.flush() === null) {
      setCaptionError(true);
      return;
    }
    setCaptionError(false);
    if (navigator.share) {
      try {
        await navigator.share({ url: link });
        setState("shared");
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    if (!(await copyText(link))) { setState("manual"); return; }
    setState("copied");
    setTimeout(() => setState(current => current === "copied" ? "idle" : current), 2000);
  }

  function enable() {
    start(async () => {
      setLinkError("");
      if (await draft?.flush() === null) { setCaptionError(true); return; }
      setCaptionError(false);
      const result = await setShareLink({ id: reelId, enabled: true }).catch(() => null);
      if (!result?.url) { setLinkError("Could not confirm the link. Try sharing again."); return; }
      if (result.url) {
        setUrl(result.url);
        await share(result.url);
      }
    });
  }

  function disable() {
    start(async () => {
      setLinkError("");
      try { await setShareLink({ id: reelId, enabled: false }); }
      catch { setLinkError("Could not confirm the link was turned off. Try again."); return; }
      setUrl(null);
      setState("idle");
    });
  }

  if (!url) {
    return (
      <>
      <button className="btn btn-quiet" type="button" onClick={enable} disabled={pending} data-testid="share-link">
        <LinkIcon size={18} />
        {pending ? "Making link…" : older ? "Share latest export" : "Share a link"}
      </button>
      {captionError && <p role="alert">Save your caption before sharing the link.</p>}
      {linkError && <p role="alert">{linkError}</p>}
      </>
    );
  }

  return (
    <div className="share-link" data-testid="share-link-box">
      <button className="btn btn-quiet" type="button" onClick={() => share(url)} data-testid="copy-share-link">
        {state === "copied" ? <CheckIcon size={18} /> : <LinkIcon size={18} />}
        {state === "copied" ? "Link copied" : state === "shared" ? "Link shared" : older ? "Share latest export" : "Share the link"}
      </button>
      {captionError && <p role="alert">Your caption could not be saved. Retry saving it before sharing the link.</p>}
      {linkError && <p role="alert">{linkError}</p>}
      {state === "manual" && <label>Select and copy the link<input readOnly value={url} onFocus={event => event.target.select()} /></label>}
      <a className="share-link-url small" href={url} target="_blank" rel="noopener" data-testid="share-link-url">
        {url.replace(/^https?:\/\//, "")}
      </a>
      <button className="btn btn-quiet small" type="button" onClick={disable} disabled={pending}>
        Turn link off
      </button>
    </div>
  );
}
