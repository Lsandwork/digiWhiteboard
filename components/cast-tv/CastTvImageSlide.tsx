"use client";

import { useEffect, useRef } from "react";
import type { CastTvObjectFit, CastTvPlaylistItem } from "@/lib/cast-tv/types";

type CastTvImageSlideProps = {
  item: CastTvPlaylistItem;
  slideKey: string;
  active: boolean;
  outgoing: boolean;
  objectFit: CastTvObjectFit;
  transitionMs: number;
  onStatus: (key: string, status: "ready" | "failed" | null) => void;
};

export function CastTvImageSlide({
  item, slideKey, active, outgoing, objectFit, transitionMs, onStatus
}: CastTvImageSlideProps) {
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    let cancelled = false;
    const loaded = async () => {
      try {
        if (typeof image.decode === "function") await image.decode();
        if (!cancelled) onStatus(slideKey, image.naturalWidth ? "ready" : "failed");
      } catch {
        if (!cancelled) onStatus(slideKey, "failed");
      }
    };
    const failed = () => onStatus(slideKey, "failed");
    image.addEventListener("load", loaded);
    image.addEventListener("error", failed);
    if (image.complete) {
      if (image.naturalWidth) void loaded();
      else failed();
    }
    return () => {
      cancelled = true;
      image.removeEventListener("load", loaded);
      image.removeEventListener("error", failed);
      onStatus(slideKey, null);
    };
  }, [slideKey, onStatus]);

  return (
    <div
      className={`cast-tv-slide cast-tv-slide--image ${active || outgoing ? "is-active" : ""}`}
      style={{ transitionDuration: `${transitionMs}ms`, backgroundColor: "#000", zIndex: outgoing ? 1 : undefined }}
      aria-hidden={!active}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imageRef}
        src={item.src}
        alt=""
        className={`cast-tv-slide__media cast-tv-slide__media--${objectFit}`}
        style={{ objectFit }}
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
