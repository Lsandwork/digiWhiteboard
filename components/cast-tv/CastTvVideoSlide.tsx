"use client";

import { useEffect, useRef } from "react";
import type { CastTvObjectFit, CastTvPlaylistItem } from "@/lib/cast-tv/types";
import { CAST_TV_MEDIA_FAIL_TIMEOUT_MS } from "@/lib/cast-tv/types";

type CastTvVideoSlideProps = {
  item: CastTvPlaylistItem;
  active: boolean;
  outgoing: boolean;
  slideKey: string;
  onStatus: (key: string, status: "ready" | "failed" | null) => void;
  objectFit: CastTvObjectFit;
  transitionMs: number;
  onEnded: () => void;
  onError: () => void;
};

export function CastTvVideoSlide({
  item,
  active,
  outgoing,
  slideKey,
  onStatus,
  objectFit,
  transitionMs,
  onEnded,
  onError
}: CastTvVideoSlideProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);


  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const ready = () => onStatus(slideKey, "ready");
    const failed = () => onStatus(slideKey, "failed");
    video.addEventListener("loadeddata", ready);
    video.addEventListener("error", failed);
    if (video.error) failed();
    else if (video.readyState >= 2) ready();
    return () => {
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("error", failed);
      onStatus(slideKey, null);
    };
  }, [slideKey, onStatus]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!active) {
      video.pause();
      return;
    }

    video.currentTime = 0;
    let cancelled = false;
    let retry: number | undefined;
    const watchdog = window.setTimeout(() => {
      if (video.readyState < 2) onError();
    }, CAST_TV_MEDIA_FAIL_TIMEOUT_MS);
    void video.play().catch(() => {
      if (cancelled) return;
      retry = window.setTimeout(() => {
        void video.play().catch(() => {
          if (!cancelled) onError();
        });
      }, 400);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
      window.clearTimeout(watchdog);
      video.pause();
    };
  }, [active, slideKey, onError]);

  return (
    <div
      className={`cast-tv-slide cast-tv-slide--video ${active || outgoing ? "is-active" : ""}`}
      style={{ transitionDuration: `${transitionMs}ms`, backgroundColor: "#000", zIndex: outgoing ? 1 : undefined }}
      aria-hidden={!active}
    >
      <video
        ref={videoRef}
        className={`cast-tv-slide__media cast-tv-slide__media--${objectFit}`}
        style={{ objectFit }}
        src={item.src}
        muted
        playsInline
        controls={false}
        preload="auto"
        onEnded={active ? onEnded : undefined}
        onStalled={() => {
          const video = videoRef.current;
          if (!video || !active) return;
          void video.play().catch(() => onError());
        }}
      />
    </div>
  );
}
