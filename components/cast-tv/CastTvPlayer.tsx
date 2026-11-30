"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { CastTvImageSlide } from "@/components/cast-tv/CastTvImageSlide";
import { CastTvVideoSlide } from "@/components/cast-tv/CastTvVideoSlide";
import { useCastTvPlaylist } from "@/components/cast-tv/useCastTvPlaylist";
import { CAST_TV_MEDIA_FAIL_TIMEOUT_MS, type CastTvPlaylistItem } from "@/lib/cast-tv/types";
import { KioskDebugOverlay } from "@/components/display/KioskDebugOverlay";

type CastTvPlayerProps = {
  screenId?: string;
};

type Slide = { key: string; item: CastTvPlaylistItem };
type SlideStatus = "ready" | "failed";

function slideIdentity(item: CastTvPlaylistItem) {
  return JSON.stringify([item.id, item.src]);
}

function CastTvPlayback({
  currentItem,
  nextItem,
  advance,
  playlist,
  settings
}: ReturnType<typeof useCastTvPlaylist>) {
  const [displayed, setDisplayed] = useState<Slide | null>(null);
  const [outgoing, setOutgoing] = useState<Slide | null>(null);
  const [statuses, setStatuses] = useState<Record<string, SlideStatus>>({});
  const [retry, setRetry] = useState(0);
  const failedInARow = useRef(0);

  const candidate = currentItem && {
    item: currentItem,
    key: displayed && slideIdentity(displayed.item) === slideIdentity(currentItem)
      ? displayed.key
      : JSON.stringify([slideIdentity(currentItem), retry])
  };
  const candidateKey = candidate?.key;
  const candidateStatus = candidateKey ? statuses[candidateKey] : undefined;
  const isShowingCandidate = !!displayed && displayed.key === candidateKey;
  const transitionMs = settings.transition_style === "none" ? 0 : settings.transition_ms;

  const onStatus = useCallback((key: string, status: SlideStatus | null) => {
    setStatuses((previous) => {
      if (status === null) {
        if (!previous[key]) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      }
      return previous[key] === status ? previous : { ...previous, [key]: status };
    });
  }, []);

  useEffect(() => {
    if (!candidateKey || !currentItem || isShowingCandidate) return;

    if (candidateStatus === "ready") {
      const frame = window.requestAnimationFrame(() => {
        failedInARow.current = 0;
        setOutgoing(transitionMs > 0 ? displayed : null);
        setDisplayed({ key: candidateKey, item: currentItem });
      });
      return () => window.cancelAnimationFrame(frame);
    }

    if (candidateStatus === "failed") {
      const retryDelay = failedInARow.current >= playlist.length ? 15_000 : 500;
      const timer = window.setTimeout(() => {
        failedInARow.current += 1;
        if (playlist.length === 1) setRetry((value) => value + 1);
        else advance();
      }, retryDelay);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(
      () => onStatus(candidateKey, "failed"),
      CAST_TV_MEDIA_FAIL_TIMEOUT_MS
    );
    return () => window.clearTimeout(timer);
  }, [advance, candidateKey, candidateStatus, currentItem, displayed, isShowingCandidate, onStatus, playlist.length, transitionMs]);

  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(null), transitionMs);
    return () => window.clearTimeout(timer);
  }, [outgoing, transitionMs]);

  const displaySeconds = isShowingCandidate ? currentItem?.imageDisplaySeconds : undefined;
  useEffect(() => {
    if (!isShowingCandidate || !displaySeconds || displayed?.item.mediaType !== "image") return;
    const timer = window.setTimeout(advance, Math.max(1000, displaySeconds * 1000));
    return () => window.clearTimeout(timer);
  }, [advance, displayed, displaySeconds, isShowingCandidate]);

  const preload = isShowingCandidate && nextItem
    ? { item: nextItem, key: JSON.stringify([slideIdentity(nextItem), retry]) }
    : null;
  const slides = new Map<string, CastTvPlaylistItem>();
  for (const slide of [outgoing, displayed, candidate, preload]) {
    if (slide) slides.set(slide.key, slide.item);
  }

  return [...slides].map(([key, item]) => {
    const active = displayed?.key === key;
    const props = {
      item,
      slideKey: key,
      active,
      outgoing: outgoing?.key === key && !active,
      objectFit: settings.object_fit,
      transitionMs,
      onStatus
    };
    return item.mediaType === "video" ? (
      <CastTvVideoSlide key={key} {...props} onEnded={advance} onError={advance} />
    ) : (
      <CastTvImageSlide key={key} {...props} />
    );
  });
}

export function CastTvPlayer({ screenId = "default" }: CastTvPlayerProps) {
  const playback = useCastTvPlaylist(screenId);
  const { settings, ready, isEmpty, isPaused } = playback;
  useEffect(() => {
    document.documentElement.classList.add("cast-tv-root");
    document.body.classList.add("cast-tv-root");

    return () => {
      document.documentElement.classList.remove("cast-tv-root");
      document.body.classList.remove("cast-tv-root");
    };
  }, []);

  const showStandby = ready && (isEmpty || isPaused);

  return (
    <main className="cast-tv-player" aria-label="CAST-TV slideshow">
      {/* Temporary Fully/TV diagnostic — enable with ?kioskDebug=true */}
      <KioskDebugOverlay
        surface="casttv"
        canvasSelector=".cast-tv-player"
        stageSelector="body"
      />
      {showStandby ? (
        <div className="cast-tv-standby">
          {settings.show_standby_logo ? (
            <Image
              src="/assets/fitdog-lobby-whiteboard/01-brand/logo/fitdog-logo-circle-badge-512.png"
              alt="Fitdog"
              width={160}
              height={160}
              priority
              className="cast-tv-standby__logo"
            />
          ) : null}
          <p className="cast-tv-standby__label">CAST-TV</p>
        </div>
      ) : null}

      {!isPaused && !isEmpty ? <CastTvPlayback {...playback} /> : null}

      {/* Permanent broadcast bug — outside slide map so it never remounts with media */}
      <div className="cast-tv-broadcast-brand" aria-hidden="true">
        {/* Static public PNG; plain img matches slide media and avoids next/image remount cost */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/branding/fitdog-stream.png"
          alt=""
          className="cast-tv-broadcast-brand__logo"
          draggable={false}
        />
      </div>
    </main>
  );
}
