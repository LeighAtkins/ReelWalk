import type { PostStep } from "./posting";
import { newPostIntent } from "./post-intent";

type Saved<T> = T & { acknowledgement?: PostStep; postId?: string; storyPostId?: string };

export function deliveryIntent<T extends { jobId: string; requestId?: string }>(jobId: string, kind: string, storage: Storage) {
  const key = `reelwalk:delivery:${jobId}:${kind}`;
  function read(): Saved<T> | null {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Saved<T>;
    if (saved.jobId !== jobId || !saved.requestId) throw new Error("Invalid saved submission");
    if (!saved.acknowledgement && saved.postId) {
      saved.acknowledgement = { state: "processing", postId: saved.postId, storyPostId: saved.storyPostId };
    }
    return saved;
  }
  return {
    read,
    prepare(input: T): T {
      const saved = read();
      if (saved) return saved;
      const next = { ...input, requestId: newPostIntent() };
      storage.setItem(key, JSON.stringify(next));
      return next;
    },
    reconcile(requestId: string | undefined, step: PostStep): boolean {
      const saved = read();
      if (!saved || saved.requestId !== requestId) return false;
      if (step.state === "processing" || (step.state === "published" && step.storyPostId)) {
        storage.setItem(key, JSON.stringify({
          ...saved, acknowledgement: step,
          postId: step.state === "processing" ? step.postId : saved.postId,
          storyPostId: step.storyPostId,
        }));
        return true;
      }
      storage.removeItem(key);
      return false;
    },
    finish(requestId: string | undefined) {
      if (requestId && read()?.requestId === requestId) storage.removeItem(key);
    },
  };
}
