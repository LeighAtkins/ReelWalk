export function exportError(error: string | null) {
  if (/corrupt|invalid data|decode|missing|deleted|no such file/i.test(error ?? "")) return "Open the editor to check or replace missing or unreadable media.";
  if (/out of memory|sigkill|timed? ?out/i.test(error ?? "")) return "Try exporting again. If it stops again, shorten the reel or use smaller clips.";
  return "The export stopped before it finished. Try exporting again.";
}
