"use client";

import { useRef, useState } from "react";
import type { SampleReel } from "@/lib/sample-reels";
import styles from "./landing.module.css";

export function Sample({ sample, index }: { sample: SampleReel; index: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [raw, setRaw] = useState(false);
  const name = `sample-${index}-view`;
  return (
    <div className={styles.sample} data-testid="sample-reel">
      {sample.label ? <p className={styles.sampleLabel}>{sample.label}</p> : null}
      <div className={styles.phone}>
        <video
          src={sample.src}
          poster={sample.poster ?? sample.raw ?? "/landing/living.jpg"}
          ref={video}
          inert={raw}
          controls={!raw}
          playsInline
          preload={index === 0 ? "metadata" : "none"}
          aria-label={sample.label ? `Sample reel: ${sample.label}` : `Sample reel ${index + 1}`}
        />
        {sample.raw ? (
          <img className={styles.raw} src={sample.raw} alt="The phone clips this reel was cut from, as they were shot" loading="lazy" />
        ) : null}
      </div>
      {sample.raw ? (
        <fieldset className={styles.sampleSwitch}>
          <legend className="visually-hidden">Show the raw clips or the finished reel</legend>
          <label>
            <input type="radio" name={name} value="raw" onChange={() => { video.current?.pause(); setRaw(true); }} />
            <span>Your clips</span>
          </label>
          <label>
            <input type="radio" name={name} value="reel" onChange={() => setRaw(false)} defaultChecked />
            <span>Your reel</span>
          </label>
        </fieldset>
      ) : null}
    </div>
  );
}
