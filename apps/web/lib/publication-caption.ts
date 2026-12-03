import { countHashtags, INSTAGRAM } from "@reelwalk/core";

export function publicationCaptionProblem(caption: string) {
  const characters = caption.length - INSTAGRAM.captionMaxChars;
  const hashtags = countHashtags(caption) - INSTAGRAM.maxHashtags;
  return [
    characters > 0 && `Remove ${characters} character${characters === 1 ? "" : "s"} to post.`,
    hashtags > 0 && `Remove ${hashtags} hashtag${hashtags === 1 ? "" : "s"} to post.`,
  ].filter(Boolean).join(" ");
}
