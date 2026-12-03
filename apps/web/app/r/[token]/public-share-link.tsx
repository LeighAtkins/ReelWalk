"use client";

import { useState } from "react";
import { copyText } from "@/lib/clipboard";

export function PublicShareLink() {
  const [feedback, setFeedback] = useState("");
  async function share() {
    const url = window.location.href.split("#")[0];
    if (navigator.share) {
      try { await navigator.share({ url }); return; }
      catch (error) { if (error instanceof Error && error.name === "AbortError") return; }
    }
    setFeedback(await copyText(url) ? "Link copied" : url);
  }
  return <><button type="button" className="btn btn-quiet" onClick={share}>Share link</button>
    {feedback && <span role="status">{feedback === "Link copied" ? feedback : <label>Copy this link<input readOnly value={feedback} /></label>}</span>}</>;
}

export function PublicCopyCaption({ caption }: { caption: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  return <>
    <button type="button" className="btn btn-quiet" onClick={async () => setState(await copyText(caption) ? "copied" : "manual")}>
      {state === "copied" ? "Caption copied" : "Copy caption"}
    </button>
    {state === "manual" && <p role="status">Select the caption above to copy it manually.</p>}
  </>;
}
