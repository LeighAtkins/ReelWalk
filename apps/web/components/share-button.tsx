"use client";

import { useState } from "react";
import { copyText } from "@/lib/clipboard";
import { ShareIcon } from "./icons";

/**
 * Opens the phone's share sheet with the MP4 attached, where Instagram is one
 * of the targets. Instagram ignores text sent along with a video, so the
 * caption is copied to the clipboard first, ready to paste.
 */
export function ShareButton({ url, fileName, caption }: { url: string; fileName: string; caption: string }) {
  const [state, setState] = useState<"idle" | "busy" | "copied" | "unsupported" | "ready" | "error">("idle");

  const [prepared, setPrepared] = useState<File | null>(null);
  const [manual, setManual] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState<string | null>(null);

  async function share() {
    setState("busy");
    let file = prepared;
    let copied = copiedCaption === caption;
    try {
      if (!file) {
        const name = fileName.replace(/[^\w.\- ]+/g, "") || "reel.mp4";
        if (!navigator.share || !navigator.canShare?.({ files: [new File([], name, { type: "video/mp4" })] })) {
          setState("unsupported");
          return;
        }
        copied = Boolean(caption) && await copyText(caption);
        setCopiedCaption(copied ? caption : null);
        setManual(Boolean(caption) && !copied);
        const response = await fetch(url);
        if (!response.ok) throw new Error("Download failed");
        file = new File([await response.blob()], name, { type: "video/mp4" });
        setPrepared(file);
      }
      await navigator.share({ files: [file] });
      setPrepared(null);
      setState(caption && copied ? "copied" : "idle");
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      setState(name === "NotAllowedError" && file ? (prepared ? "unsupported" : "ready") : name === "AbortError" ? "idle" : "error");
    }
  }

  return (
    <>
      <button className="btn" type="button" onClick={share} disabled={state === "busy" || state === "unsupported"}>
        <ShareIcon size={18} />
        {state === "busy" ? "Preparing video…" : state === "ready" ? "Tap to share video" : "Share to Instagram"}
      </button>
      {(manual || (prepared && caption && copiedCaption !== caption)) && <label>Select and copy your caption<textarea readOnly value={caption} /></label>}
      {state === "copied" && copiedCaption === caption ? <p className="toast" role="status">Caption copied. Paste it in Instagram.</p> : null}
      {state === "unsupported" ? (
        <p className="muted small" role="status" style={{ gridColumn: "1 / -1" }}>
          This browser could not share the video file. Use <strong>Share a link</strong>: the
          link opens on any phone with a Save button, or download the video and post it from your gallery.
        </p>
      ) : null}
      {state === "error" ? (
        <p className="error small" role="alert" style={{ gridColumn: "1 / -1" }}>
          Could not open the share sheet. Download the video instead.
        </p>
      ) : null}
    </>
  );
}
