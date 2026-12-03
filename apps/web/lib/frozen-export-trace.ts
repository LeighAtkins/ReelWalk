import { audioTrace, exportAudioKeyFor, parseExportLoudness, type ReelExportPayload } from "@reelwalk/core";
import { readStoredAnalysis } from "./sound";
import { readObject } from "./storage";

export async function frozenExportTrace(jobId: string, payload: ReelExportPayload, outputKey?: string) {
  const music = payload.timeline.music;
  const track = music && payload.assets[music.assetId];
  const [analysis, loudness] = await Promise.all([
    track ? readStoredAnalysis(track.objectKey).catch(() => null) : null,
    outputKey ? readObject(exportAudioKeyFor(outputKey), 2 * 1024 * 1024)
      .then(object => object && parseExportLoudness(JSON.parse(object.bytes.toString("utf8"))))
      .catch(() => null) : null,
  ]);
  const transcripts = Object.fromEntries(Object.entries(payload.assets).map(([id, asset]) => [id, asset.transcript]));
  return { ...audioTrace({ timeline: payload.timeline, analysis, loudness, transcripts }), exportJobId: jobId };
}
