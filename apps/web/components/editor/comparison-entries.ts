import { VARIANT_HOOK_LABELS, type VariantHook } from "@reelwalk/core";

type Reel = { id: string; title: string };
type Group = {
  sourceReelId: string | null;
  sourceReel: Reel | null;
  variants: { reelId: string; reel: { title: string }; hook: string; lengthS: number }[];
};

export function comparisonEntries(current: Reel, group: Group | null) {
  const entries = new Map<string, { reelId: string; title: string; label: string | null }>();
  if (!group) return [{ reelId: current.id, title: current.title, label: null }];
  if (group.sourceReelId) {
    entries.set(group.sourceReelId, { reelId: group.sourceReelId, title: group.sourceReel?.title ?? "Original reel", label: "the original" });
  }
  for (const variant of group.variants) {
    if (entries.has(variant.reelId)) continue;
    const hook = VARIANT_HOOK_LABELS[variant.hook as VariantHook] ?? variant.hook;
    entries.set(variant.reelId, { reelId: variant.reelId, title: variant.reel.title, label: `${hook} · ${variant.lengthS} s` });
  }
  return [...entries.values()];
}
