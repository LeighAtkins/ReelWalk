"use client";

import { useEffect, useMemo, useState } from "react";
import { countHashtags, INSTAGRAM } from "@reelwalk/core";
import { saveCaption } from "@/app/actions";
import { captionWrites, type CaptionStatus } from "@/lib/caption-writes";
import { publicationCaptionProblem } from "@/lib/publication-caption";
import { copyText } from "@/lib/clipboard";
import { CopyIcon } from "./icons";

type Props = {
  reelId: string;
  initial: string;
  value?: string;
  managed?: boolean;
  status?: CaptionStatus;
  error?: string;
  onChange?(caption: string): void;
  onRetry?(): void;
};

export function useCaptionDraft(reelId: string, initial: string) {
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState<CaptionStatus>("saved");
  // The initial caption seeds this mounted reel once. A background refresh can
  // carry an older server snapshot while the next edit is still being saved.
  const [seed] = useState(initial);
  const [error, setError] = useState("");
  const writes = useMemo(() => {
    let expectedCaption = seed;
    return captionWrites(seed, async caption => {
      setError("");
      const result = await saveCaption({ id: reelId, caption, expectedCaption });
      if (result.ok) expectedCaption = caption;
      else if (result.reason === "signed-out") setError("Sign in again to save your caption.");
      else if (result.reason === "length") setError("Shorten the caption to 5,000 characters to save it.");
      else if (result.reason === "conflict") setError("The saved caption changed. Copy your draft, then refresh to review it.");
      return result.ok;
    }, setStatus);
  }, [reelId, seed]);
  useEffect(() => () => { void writes.flush(); }, [writes]);
  return { value, status, error, flush: writes.flush, change(caption: string) { setValue(caption); writes.change(caption); } };
}

export function CaptionEditor(props: Props) {
  return props.managed ? <CaptionFields {...props} /> : <SavingCaption {...props} />;
}

function SavingCaption(props: Props) {
  const draft = useCaptionDraft(props.reelId, props.initial);
  return <CaptionFields {...props} value={draft.value} status={draft.status} error={draft.error} onChange={value => { draft.change(value); props.onChange?.(value); }} onRetry={draft.flush} />;
}

function CaptionFields({ value, initial, status, error, onChange, onRetry }: Props) {
  const caption = value ?? initial;
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const hashtags = countHashtags(caption);
  return (
    <div className="caption-box">
      <label className="field" htmlFor="caption">
        <span className="field-row">
          Post caption
          <span className="counter" data-over={caption.length > INSTAGRAM.captionMaxChars}>
            {caption.length}/{INSTAGRAM.captionMaxChars} {publicationCaptionProblem(caption)}
          </span>
        </span>
      </label>
      <textarea
        id="caption"
        className="text-area"
        rows={4}
        value={caption}
        placeholder="Write the text for your Instagram post. Add hashtags like #justlisted."
        onChange={(event) => onChange?.(event.target.value)}
      />
      <div className="field-row">
        <span className="counter" data-over={hashtags > INSTAGRAM.maxHashtags}>
          {hashtags}/{INSTAGRAM.maxHashtags} hashtags
          {status === "saving" ? ", saving…" : status === "error" ? ", not saved" : ", saved"}
        </span>
        <button
          type="button"
          className="btn btn-quiet"
          disabled={!caption}
          onClick={async () => {
            const ok = await copyText(caption);
            setManual(!ok);
            if (!ok) { setCopied(false); return; }
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          <CopyIcon size={18} />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {status === "error" && error && <p role="alert">{error}</p>}
      {status === "error" && !error && <button className="btn btn-quiet" type="button" onClick={onRetry}>Retry caption save</button>}
      {manual && <p role="status">Select the caption above to copy it manually.</p>}
    </div>
  );
}
