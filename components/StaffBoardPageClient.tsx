"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { BoardClient } from "@/components/BoardClient";
import { CastKeeperProvider } from "@/hooks/useCastKeeper";
import { useDisplaySync } from "@/hooks/useDisplaySync";
import { DisplayClosedHoursGate } from "@/components/display/DisplayClosedHoursGate";
import { useTvDisplayBrowser } from "@/hooks/useTvDisplayBrowser";

/**
 * Staff board — same rich layout everywhere (laptop, cast target, direct display URL).
 * Every staff whiteboard URL listens for admin Refresh / Hard Refresh Cast TVs.
 * Cast/TV additionally wraps the board in Cast Keeper for wake-lock and heartbeats.
 * Google Streamer Internet app is treated as a TV even when the URL has no ?display=tv.
 */
export function StaffBoardPageClient() {
  const searchParams = useSearchParams();
  const tvBrowser = useTvDisplayBrowser();
  const chromecastReceiver = searchParams.get("chromecast") === "1";
  const tvDisplay = searchParams.get("display") === "tv";
  const castMode = searchParams.get("castMode") === "1";
  const castDisplayMode = chromecastReceiver || tvDisplay || castMode || tvBrowser;

  useEffect(() => {
    if (!castDisplayMode) return;
    const params = new URLSearchParams();
    if (tvDisplay) params.set("display", "tv");
    if (castMode) params.set("castMode", "1");
    if (chromecastReceiver) params.set("chromecast", "1");
    void fetch(`/api/staff/display-credential?${params.toString()}`, { method: "POST", cache: "no-store" });
  }, [castDisplayMode, castMode, chromecastReceiver, tvDisplay]);

  useDisplaySync({ enabled: castDisplayMode ? false : true });

  if (!castDisplayMode) {
    return <BoardClient />;
  }

  return (
    <DisplayClosedHoursGate>
      <StaffCastDisplayBody chromecastReceiver={chromecastReceiver} />
    </DisplayClosedHoursGate>
  );
}

function StaffCastDisplayBody({ chromecastReceiver }: { chromecastReceiver: boolean }) {
  useDisplaySync({ enabled: true });
  return (
    <CastKeeperProvider
      displayType="staff_whiteboard"
      route="/"
      enabled
      allowStaleReload={!chromecastReceiver}
    >
      <BoardClient castKeeperMode overlaysEnabled />
    </CastKeeperProvider>
  );
}
