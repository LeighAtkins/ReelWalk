"use client";
import { useRef, useState } from "react";
import { insertShotCard, moveShotCard, removeShotCard, shotCards, updateShotCard, type ShotCard, type Timeline } from "@reelwalk/core";
import type { LibraryAsset } from "@/lib/library";
import { uploadFile } from "./upload";
import styles from "./shot-board.module.css";

function pendingShotWork(card: ShotCard): string[] {
  const work = new Set<string>();
  if (card.request) work.add("video");
  const pair = card.framePair;
  if (pair && !pair.startAssetId) work.add("guided Start frame");
  if (pair && !(pair.endRevision ? pair.endRevision.assetId : pair.endAssetId)) work.add(pair.endRevision ? "End frame revision" : "guided End frame");
  // A submitted manual request becomes a choice containing the job ID before generation finishes.
  for (const [key, value] of Object.entries(card.recovery ?? {})) {
    if (value) work.add(key.endsWith(":furniture:end") ? "furniture image" : key.endsWith(":start") ? "manual Start frame" : key.endsWith(":end") ? "manual End frame" : "saved frame");
  }
  return [...work];
}

export function hasPendingShotWork(card: ShotCard): boolean {
  return pendingShotWork(card).length > 0;
}

function confirmUnlink(card: ShotCard, action: string) {
  return !hasPendingShotWork(card) || window.confirm(
    `Paid generation may still be running (${pendingShotWork(card).join(", ")}). ${action} detaches this card from those requests. You can no longer recover them from this card. Continue?`,
  );
}

export function ShotBoard({ timeline, library, onChange, onPrepare, onAsset, onUseTake }: {
  timeline: Timeline; library: Record<string, LibraryAsset>;
  onChange(update: (current: Timeline) => Timeline): void;
  onPrepare(id: string): void;
  onAsset(asset: LibraryAsset): void;
  onUseTake?(id: string, asset: LibraryAsset): void;
}) {
  const cards = shotCards(timeline), [menu, setMenu] = useState<string>(), [error, setError] = useState("");
  const [uploading, setUploading] = useState<string>();
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const addTrigger = useRef<HTMLButtonElement>(null);
  const [replacement, setReplacement] = useState<{ id: string; file: File }>();
  function close(target = menu) {
    setMenu(undefined);
    (target && triggers.current.get(target) || addTrigger.current)?.focus();
  }
  const lock = useRef(false);
  const add = (before?: string) => onChange(current => insertShotCard(current, crypto.randomUUID(), before));
  function currentCard(id: string) {
    // The editor applies timeline updates synchronously, including ones React has yet to render.
    let latest: ShotCard | undefined;
    onChange(current => { latest = shotCards(current).find(card => card.id === id); return current; });
    return latest;
  }
  function choosePhoto(id: string, file?: File) {
    const original = currentCard(id);
    if (!file || !original || original.clipId) return;
    if (hasPendingShotWork(original)) {
      if (confirmUnlink(original, "Replacing the photo")) void upload(id, file, false, JSON.stringify(original));
    } else if (original.draft || original.frameAssetIds?.length || original.framePair || Object.keys(original.recovery ?? {}).length) {
      setReplacement({ id, file });
    } else void upload(id, file);
  }
  async function upload(id: string, file?: File, newShot = false, confirmedCard?: string) {
    if (!file || lock.current) return;
    if (!/\.(jpe?g|png)$/i.test(file.name) || file.type && !["image/jpeg", "image/png"].includes(file.type) || file.size > 20 * 1024 * 1024) { setError("Choose a JPEG or PNG under 20 MB."); return; }
    lock.current = true; setUploading(id); setError("");
    try {
      const asset = await uploadFile(file, () => {});
      if (asset.kind !== "IMAGE" || asset.isPano) throw Error("Choose a regular photo.");
      onAsset(asset);
      // The upload endpoint retains the media even if this card was removed meanwhile.
      const nextId = crypto.randomUUID();
      onChange(current => {
        const latest = current.shotBoard?.cards.find(card => card.id === id);
        if (!latest) { setError("The card was removed. Your photo is in Media."); return current; }
        if (confirmedCard && JSON.stringify(latest) === confirmedCard) {
          return updateShotCard(current, id, () => ({ id, sourceAssetId: asset.id }));
        }
        if (newShot || hasPendingShotWork(latest) || latest.request || latest.clipId || latest.draft || latest.frameAssetIds?.length || latest.framePair || Object.keys(latest.recovery ?? {}).length) {
          if (shotCards(current).length >= 100) { setError("The board is full. Your photo is in Media."); return current; }
          return updateShotCard(insertShotCard(current, nextId, id), nextId, card => ({ ...card, sourceAssetId: asset.id }));
        }
        return updateShotCard(current, id, card => ({ ...card, sourceAssetId: asset.id }));
      });

    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed. Your card is unchanged."); }
    finally { lock.current = false; setUploading(undefined); }
  }
  return <section className={styles.board} aria-label="Shot board" onKeyDown={event => { if (event.key === "Escape" && menu) close(); }}>
    <header><h2>Build your sequence</h2><p>Add a photo and review its frames. Only completed shots play and export.</p></header>
    <div className={styles.sequence}>
      {cards.map((card, index) => {
        const clip = timeline.clips.find(item => item.id === card.clipId), asset = library[clip?.assetId ?? card.sourceAssetId ?? ""];
        return <div className={styles.slot} key={card.id}>
          <button type="button" className={styles.insert} aria-label={`Insert shot before ${index + 1}`} title={`Insert shot before ${index + 1}`} onClick={() => add(card.id)}>+</button>
          <article className={styles.card} onContextMenu={event => { event.preventDefault(); event.currentTarget.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus({ preventScroll: true }); setMenu(card.id); }}
            onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!clip) choosePhoto(card.id, event.dataTransfer.files[0]); }}>
            <h3>Shot {index + 1} - {clip ? "Ready" : card.request ? "Checking status" : card.framePair ? (card.framePair.startAssetId && (card.framePair.endRevision ? card.framePair.endRevision.assetId : card.framePair.endAssetId) ? "Review frames" : "Checking status") : card.recovery && Object.keys(card.recovery).length ? "Checking status" : card.draft ? "Saved draft" : card.sourceAssetId ? "Prepare frames" : "Empty"}</h3>
            {asset ? clip?.kind === "VIDEO" ? <video src={asset.url} poster={asset.thumbUrl ?? undefined} controls playsInline preload="metadata" aria-label={`Shot ${index + 1} video`} /> : <img src={asset.url} alt={`Shot ${index + 1} source`} /> : <div className={styles.empty}>Drop your property photo here</div>}
            {!clip ? <><label className={styles.upload}>Upload / replace photo<input type="file" accept="image/jpeg,image/png" disabled={!!uploading} onChange={event => { choosePhoto(card.id, event.target.files?.[0]); event.target.value = ""; }} /></label>
              <button type="button" disabled={uploading === card.id} onClick={() => onPrepare(card.id)}>{card.request || card.framePair || card.recovery && Object.keys(card.recovery).length ? "Open saved shot" : card.draft ? "Continue shot" : "Prepare Start / End"}</button>
              </> : null}
            {uploading === card.id ? <p role="status">Uploading photo...</p> : null}
            {replacement?.id === card.id && !card.request && <div><p>This shot already has saved work. {cards.length >= 100 ? "The board has 100 shots. Remove a shot to make room." : "Keep it and add the new photo to a separate shot."}</p><button type="button" title={cards.length >= 100 ? "The board already has 100 shots." : undefined} disabled={cards.length >= 100} onClick={() => { setReplacement(undefined); void upload(card.id, replacement.file, true); }}>Start a new shot with this photo</button> <button type="button" onClick={() => setReplacement(undefined)}>Cancel</button></div>}
            <button type="button" ref={button => { if (button) triggers.current.set(card.id, button); else triggers.current.delete(card.id); }} aria-expanded={menu === card.id} onClick={() => setMenu(menu === card.id ? undefined : card.id)}>Shot actions ...</button>
            {menu === card.id ? <div className={styles.actions}>
              <button type="button" onClick={() => close()}>Close shot actions</button>
              {!clip && onUseTake && Object.values(library).some(asset => asset.kind === "VIDEO") ? <label className={styles.upload}>Choose a saved video<select aria-label={`Saved video for shot ${index + 1}`} disabled={uploading === card.id} value="" onChange={event => { const asset = library[event.target.value]; const latest = currentCard(card.id); if (asset?.kind === "VIDEO" && latest && !latest.clipId && confirmUnlink(latest, "Choosing a saved video")) onUseTake(card.id, asset); }}>
                <option value="">Choose from Media</option>{Object.values(library).filter(asset => asset.kind === "VIDEO").map(asset => <option key={asset.id} value={asset.id}>{asset.fileName}</option>)}
              </select></label> : null}
              <button type="button" onClick={() => add(card.id)}>Insert before</button>
              <button type="button" onClick={() => add(cards[index + 1]?.id)}>Insert after</button>
              <button type="button" disabled={index === 0} onClick={() => onChange(current => moveShotCard(current, card.id, -1))}>Move earlier</button>
              <button type="button" disabled={index === cards.length - 1} onClick={() => onChange(current => moveShotCard(current, card.id, 1))}>Move later</button>
              <button type="button" onClick={() => { const latest = currentCard(card.id); if (!latest || !confirmUnlink(latest, "Removing the shot")) return; const neighbor = cards[index + 1] ?? cards[index - 1]; onChange(current => removeShotCard(current, card.id)); close(neighbor?.id ?? ""); }}>Remove shot</button>
            </div> : null}
          </article></div>;
      })}
      <button ref={addTrigger} type="button" className={styles.insert} onClick={() => add()}>+ Add shot</button>
    </div>
    {error ? <p role="status">{error}</p> : null}
  </section>;
}
