import { NextResponse } from "next/server";
import { emptyStaffBoardOverlays, loadStaffBoardOverlays } from "@/lib/staff/board-overlays";
import { claimFreshOverlayLoad, invalidateBoardOverlayCaches } from "@/lib/board-settings-cache";
import {
  canRevealFighterRotationNotice,
  gateFighterRotationNotice
} from "@/lib/staff/fighter-rotation-privacy";
import { debugBoardLog } from "@/lib/server-ttl-cache";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const debugBoard = url.searchParams.get("debugBoard") === "1";
  const fresh = url.searchParams.get("fresh") === "1";
  const department = url.searchParams.get("department")?.trim() || "staff_whiteboard";
  const startedAt = Date.now();
  const revealFighter = await canRevealFighterRotationNotice(request);

  try {
    // Event-driven fetch: drop this instance's overlay caches so a change
    // broadcast can never be answered with pre-change data. Polls without
    // `fresh` keep the shared TTL cache that bounds Supabase reads, and
    // fresh loads themselves are claim-bounded per instance so repeated
    // `fresh=1` requests cannot bypass that cost protection.
    if (fresh && claimFreshOverlayLoad()) invalidateBoardOverlayCaches();
    const overlays = await loadStaffBoardOverlays(getServiceSupabase(), { department });
    const body = {
      ...overlays,
      activePushNotice: gateFighterRotationNotice(overlays.activePushNotice, revealFighter)
    };
    debugBoardLog(debugBoard, "board overlays ok", {
      department,
      durationMs: Date.now() - startedAt,
      healthy: overlays.healthy
    });
    return NextResponse.json(body, {
      headers: {
        "cache-control": fresh ? "private, no-store, max-age=0" : "private, max-age=2, stale-while-revalidate=8"
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load board overlays.";
    debugBoardLog(debugBoard, "board overlays failed", { department, error: message });
    return NextResponse.json(
      { ...emptyStaffBoardOverlays(), error: message },
      {
        status: 200,
        headers: {
          "cache-control": "private, max-age=1"
        }
      }
    );
  }
}
