import type { PostStep } from "./posting";
import { newPostIntent } from "./post-intent";

type Saved<T> = T & { acknowledgement?: PostStep; postId?: string; storyPostId?: string };

const fallbackByStorage = new WeakMap<Storage, Map<string, string>>();
const detachedFallback = new Map<string, string>();

function memoryFor(storage: Storage | null): Map<string, string> {
  if (!storage) return detachedFallback;
  let map = fallbackByStorage.get(storage);
  if (!map) {
    map = new Map<string, string>();
    fallbackByStorage.set(storage, map);
  }
  return map;
}

export function deliveryIntent<T extends { jobId: string; requestId?: string }>(jobId: string, kind: string, storage: Storage | null) {
  const key = `reelwalk:delivery:${jobId}:${kind}`;
  const memory = memoryFor(storage);
  function loadRaw(): string | null {
    if (storage) {
      try {
        const raw = storage.getItem(key);
        if (raw !== null) return raw;
      } catch {
        /* browser storage disabled or inaccessible; fall back to in-memory intent */
      }
    }
    return memory.get(key) ?? null;
  }
  function saveRaw(value: string) {
    memory.set(key, value);
    if (storage) {
      try {
        storage.setItem(key, value);
      } catch {
        /* quota exceeded or disabled; in-memory intent still preserves requestId across retries */
      }
    }
  }
  function clearRaw() {
    memory.delete(key);
    if (storage) {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore unavailable storage */
      }
    }
  }
  function read(): Saved<T> | null {
    const raw = loadRaw();
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw) as Saved<T>;
      if (!saved || saved.jobId !== jobId || !saved.requestId) {
        clearRaw();
        return null;
      }
      if (!saved.acknowledgement && saved.postId) {
        saved.acknowledgement = { state: "processing", postId: saved.postId, storyPostId: saved.storyPostId };
      }
      return saved;
    } catch {
      clearRaw();
      return null;
    }
  }
  return {
    read,
    prepare(input: T): T {
      const saved = read();
      if (saved) return saved;
      const next = { ...input, requestId: newPostIntent() };
      saveRaw(JSON.stringify(next));
      return next;
    },
    reconcile(requestId: string | undefined, step: PostStep): boolean {
      const saved = read();
      if (!saved || saved.requestId !== requestId) return false;
      if (step.state === "processing" || (step.state === "published" && step.storyPostId)) {
        saveRaw(JSON.stringify({
          ...saved, acknowledgement: step,
          postId: step.state === "processing" ? step.postId : saved.postId,
          storyPostId: step.storyPostId,
        }));
        return true;
      }
      clearRaw();
      return false;
    },
    finish(requestId: string | undefined) {
      if (requestId && read()?.requestId === requestId) clearRaw();
    },
  };
}
