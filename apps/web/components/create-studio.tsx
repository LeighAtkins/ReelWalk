"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { acceptFor, DEFAULT_VOICE, VOICES } from "@reelwalk/core";
import { availableSlots, CREATE_MEDIA_LIMIT } from "@/lib/upload-selection";
import { uploadFile } from "./editor/upload";
import { SparkIcon } from "./icons";

type Upload = { id: string; file: File; progress: number; assetId: string | null; error: string | null };
type Option = { reelId: string; title: string; angle: string; noteId: string };
type ThreadState = {
  working: { reply: string } | null;
  notes: { id: string; status: string; reply: string }[];
  versions: { exportId: string; status: string; label: string }[];
};

const EXAMPLES = [
  "Just listed: a 3-bed weatherboard cottage in Fitzroy with a north-facing garden. Open home Saturday 10am.",
  "Five reasons buyers love living near the beach in Cronulla.",
  "A day at our café: first coffee at 6am to the last pastry, cosy and warm.",
];

/** Where one option is, from its reel's thread: the run, then the render, then ready. */
function stage(thread: ThreadState | null, noteId: string): { label: string; done: boolean; failed: boolean; exportId: string | null; reply: string | null } {
  if (!thread) return { label: "Starting…", done: false, failed: false, exportId: null, reply: null };
  const note = thread.notes.find((entry) => entry.id === noteId);
  const version = thread.versions[0] ?? null;
  if (thread.working || note?.status === "working") return { label: "Finding footage and cutting it…", done: false, failed: false, exportId: null, reply: null };
  if (version?.status === "SUCCEEDED") return { label: "Ready", done: true, failed: false, exportId: version.exportId, reply: note?.reply ?? null };
  if (version?.status === "FAILED") return { label: "The render failed", done: true, failed: true, exportId: null, reply: note?.reply ?? null };
  if (version) return { label: "Rendering…", done: false, failed: false, exportId: null, reply: note?.reply ?? null };
  return { label: note?.status === "failed" ? "It did not work" : "No video was made", done: true, failed: true, exportId: null, reply: note?.reply ?? null };
}

function OptionCard({ option }: { option: Option }) {
  const [thread, setThread] = useState<ThreadState | null>(null);
  const [statusError, setStatusError] = useState("");
  const current = stage(thread, option.noteId);

  useEffect(() => {
    if (current.done || statusError) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const poll = async () => {
      try {
        const response = await fetch(`/api/reels/${option.reelId}/notes`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403].includes(response.status)) { setStatusError("Sign in again to check this video."); return; }
        if (!response.ok) throw Error();
        const answer = await response.json();
        if (!answer.ok) throw Error();
        if (controller.signal.aborted) return;
        setThread(answer);
        failures = 0;
      } catch {
        if (controller.signal.aborted) return;
        if (++failures >= 3) { setStatusError("Video status is unavailable."); return; }
      }
      timer = setTimeout(poll, 4000);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [option.reelId, current.done, statusError]);

  return (
    <li className="card create-option" data-testid="create-option" data-done={current.done ? "true" : "false"}>
      <div className="create-option-head">
        {current.exportId ? (
          <img src={`/api/renders/${current.exportId}/frames?t=1000ms&w=180`} alt="" width={90} height={160} className="create-poster" />
        ) : (
          <span className="create-poster create-poster-empty" aria-hidden="true" />
        )}
        <div>
          <p className="small muted">{option.angle}</p>
          <p className="create-option-title">{option.title}</p>
          <p className={current.failed ? "error small" : "small"} role="status">
            {statusError || current.label}
          </p>
        </div>
      </div>
      {statusError && <button onClick={() => setStatusError("")}>Retry status</button>}
      {current.reply ? <p className="small muted">{current.reply}</p> : null}
      <div className="create-option-actions">
        {current.exportId ? (
          <Link href={`/reels/${option.reelId}/export`} className="btn" prefetch={false} data-testid="create-open-export">
            Watch, change and post
          </Link>
        ) : null}
        <Link href={`/reels/${option.reelId}`} className="btn btn-quiet" prefetch={false}>
          Open in the editor
        </Link>
      </div>
    </li>
  );
}

/**
 * Create (ADR 0098): describe a video, optionally add photos or videos, and
 * get up to three short options, each a reel with its first version rendered.
 * Each option opens on the export screen, where it is posted or scheduled and
 * where a note changes it.
 */
export function CreateStudio({ available, voices }: { available: boolean; voices: boolean }) {
  const [idea, setIdea] = useState("");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [count, setCount] = useState(3);
  const [captions, setCaptions] = useState(true);
  // A spoken voiceover (ADR 0099), on by default where the server can speak.
  const [voice, setVoice] = useState<string>(voices ? DEFAULT_VOICE : "");
  const [busy, setBusy] = useState(false);
  // One id per request (ADR 0098): Try again with the same words and settings sends the same id, so a lost answer
  // gets the same reels back instead of new ones; any change to the request makes a new id.
  const request = useRef<{ key: string; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const uploading = uploads.some((upload) => !upload.assetId && !upload.error);

  const failed = uploads.filter(row => row.error).length;

  const queue = useRef<Upload[]>([]);
  const active = useRef(new Map<string, AbortController>());
  useEffect(() => () => {
    queue.current = [];
    active.current.forEach(controller => controller.abort());
  }, []);

  function drain() {
    while (active.current.size < 3 && queue.current.length) {
      const row = queue.current.shift()!;
      const controller = new AbortController();
      active.current.set(row.id, controller);
      const patch = (next: Partial<Upload>) => setUploads(list => list.map(item => item.id === row.id ? { ...item, ...next } : item));
      void uploadFile(row.file, progress => patch({ progress }), { signal: controller.signal })
        .then(asset => patch({ assetId: asset.id, progress: 1 }))
        .catch(reason => patch({ error: reason instanceof Error ? reason.message : "Upload failed" }))
        .finally(() => { active.current.delete(row.id); drain(); });
    }
  }

  function send(row: Upload) {
    setUploads(list => list.map(item => item.id === row.id ? { ...item, error: null, progress: 0 } : item));
    queue.current.push(row);
    drain();
  }

  function remove(id: string) {
    queue.current = queue.current.filter(row => row.id !== id);
    active.current.get(id)?.abort();
    setUploads(list => list.filter(row => row.id !== id));
  }

  function addFiles(files: File[]) {
    const accepted = files.slice(0, availableSlots(CREATE_MEDIA_LIMIT, uploads.length));
    const skipped = files.length - accepted.length;
    setNotice(skipped ? `Skipped ${skipped} extra files. Choose up to ${CREATE_MEDIA_LIMIT} photos.` : null);
    const rows = accepted.map(file => ({ id: crypto.randomUUID(), file, progress: 0, assetId: null, error: null }));
    setUploads(list => [...list, ...rows]);
    rows.forEach(send);
  }

  async function submit() {
    if (uploading || failed || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const payload = { idea, mediaIds: uploads.flatMap((upload) => (upload.assetId ? [upload.assetId] : [])), options: count, captions, voice: voice || null };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const response = await fetch("/api/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: request.current.id, ...payload }),
      });
      const answer = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; options?: Option[]; skipped?: number } | null;
      if (!answer?.ok || !answer.options) {
        setError(answer?.message ?? "Could not start. Check your connection and try again.");
        return;
      }
      setOptions(answer.options);
      if (answer.skipped) setNotice(`${answer.skipped} option(s) could not start: ${answer.message ?? "the month's AI requests ran out"}.`);
    } catch {
      setError("Could not start. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (options.length) {
    return (
      <section aria-label="Your options">
        <p className="muted" style={{ marginBottom: 12 }}>
          Each option takes a few minutes: it finds footage, cuts it, then renders. You can leave this page; they also appear in your reels.
        </p>
        {notice ? <p className="small muted" role="status">{notice}</p> : null}
        <ul className="create-options">
          {options.map((option) => (
            <OptionCard key={option.reelId} option={option} />
          ))}
        </ul>
        <button type="button" className="btn btn-quiet" onClick={() => { setOptions([]); setIdea(""); setUploads([]); request.current = null; }} data-testid="create-again">
          Make something else
        </button>
      </section>
    );
  }

  return (
    <section className="create-form" aria-label="Describe your video">
      <label className="field">
        What should the video be?
        <textarea
          className="text-input"
          rows={4}
          maxLength={1000}
          value={idea}
          onChange={(event) => setIdea(event.target.value)}
          placeholder={EXAMPLES[0]}
          disabled={!available || busy}
          data-testid="create-idea"
        />
      </label>
      <div className="create-examples">
        {EXAMPLES.map((example) => (
          <button key={example} type="button" className="chip" onClick={() => setIdea(example)} disabled={!available || busy}>
            {example.split(":")[0].split(" ").slice(0, 5).join(" ")}…
          </button>
        ))}
      </div>

      <label className="btn btn-quiet create-upload">
        Add photos or videos (optional)
        <input
          type="file"
          multiple
          accept={acceptFor(["IMAGE", "VIDEO"])}
          disabled={!available || busy}
          data-testid="create-files"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length) addFiles(files);
          }}
        />
      </label>
      <p role="status">{uploads.length} / {CREATE_MEDIA_LIMIT} photos</p>
      {notice && <p role="status">{notice}</p>}
      {uploads.length ? (
        <ul className="create-uploads small">
          {uploads.map((upload) => (
            <li key={upload.id}>
              {upload.file.name}: {upload.error ? <><span className="error">{upload.error}</span> <button type="button" onClick={() => send(upload)}>Retry</button></> : upload.assetId ? "ready" : `${Math.round(upload.progress * 100)}%`} <button type="button" disabled={busy} onClick={() => remove(upload.id)}>Remove</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">No footage? It finds free stock clips and library shots to fit the idea.</p>
      )}

      <div className="create-settings">
        <label className="field">
          Options
          <select className="text-input" value={count} onChange={(event) => setCount(Number(event.target.value))} disabled={busy} data-testid="create-count">
            <option value={1}>1 video</option>
            <option value={2}>2 videos</option>
            <option value={3}>3 videos, three angles</option>
          </select>
        </label>
        {voices ? (
          <label className="field">
            Voiceover
            <select className="text-input" value={voice} onChange={(event) => setVoice(event.target.value)} disabled={busy} data-testid="create-voice">
              <option value="">No voiceover</option>
              {VOICES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}: {option.description}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="create-check">
          <input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} disabled={busy} data-testid="create-captions" />
          Captions on screen
        </label>
      </div>

      <button
        type="button"
        className="btn btn-block"
        disabled={!available || busy || uploading || failed > 0 || idea.trim().length < 10}
        onClick={submit}
        data-testid="create-submit"
      >
        <SparkIcon size={18} />
        {busy ? "Starting…" : uploading ? "Uploading…" : count === 1 ? "Make the video" : `Make ${count} videos`}
      </button>
      {failed > 0 && <p role="status">Retry or remove {failed} failed photos before creating</p>}
      <p className="small muted">Each video uses one of this month's AI requests. Nothing is posted until you post it.</p>
      {!available ? <p className="error small">Create needs AI, which is off for this workspace or not set up here.</p> : null}
      {error ? (
        <p className="error small" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
