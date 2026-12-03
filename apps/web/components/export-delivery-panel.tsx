"use client";

import { createContext, useContext, type ReactNode } from "react";
import { CaptionEditor, useCaptionDraft } from "./caption-editor";
import { ShareButton } from "./share-button";

const Delivery = createContext<ReturnType<typeof useCaptionDraft> | null>(null);
export const useDeliveryDraft = () => useContext(Delivery);

export function ExportDeliveryPanel({ reelId, initial, children }: { reelId: string; initial: string; children: ReactNode }) {
  const draft = useCaptionDraft(reelId, initial);
  return <Delivery.Provider value={draft}>{children}</Delivery.Provider>;
}

export function DeliveryCaption({ reelId, initial }: { reelId: string; initial: string }) {
  const draft = useDeliveryDraft()!;
  return <CaptionEditor reelId={reelId} initial={initial} managed value={draft.value} status={draft.status} error={draft.error} onChange={draft.change} onRetry={draft.flush} />;
}

export function DeliveryShare({ url, fileName }: { url: string; fileName: string }) {
  const draft = useDeliveryDraft()!;
  return <ShareButton url={url} fileName={fileName} caption={draft.value} />;
}
