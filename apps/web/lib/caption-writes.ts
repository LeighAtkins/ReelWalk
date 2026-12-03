export type CaptionStatus = "saved" | "saving" | "error";

export function captionWrites(initial: string, save: (text: string) => Promise<boolean>, report: (status: CaptionStatus) => void) {
  let disposed = false;
  let draft = initial;
  let revision = 0;
  let confirmed = 0;
  let pending: Promise<string | null> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function drain() {
    while (!disposed && confirmed < revision) {
      clearTimeout(timer);
      const writing = revision;
      const ok = await save(draft).catch(() => false);
      if (disposed) return null;
      if (ok) confirmed = writing;
      if (writing !== revision) continue;
      report(ok ? "saved" : "error");
      if (!ok) return null;
    }
    return disposed ? null : draft;
  }

  function flush() {
    clearTimeout(timer);
    return pending ??= drain().finally(() => { pending = undefined; });
  }
  return {
    flush,
    change(text: string) {
      if (disposed) return;
      draft = text;
      revision++;
      report("saving");
      clearTimeout(timer);
      timer = setTimeout(flush, 600);
    },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}
