import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import {
  fetchGingrCustomAnimalIcons,
  invalidateGingrCustomAnimalIconsCache
} from "@/lib/gingr-custom-animal-icons";
import { classifyHandlingIcon } from "@/lib/staff/fighter-rotation-notice";
import { evaluateFighterRotationAlertForCheckIn } from "@/lib/staff/fighter-rotation-alerts";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Isolated Fighter/Rotation check-in replay for production verification.
 * Does not modify Gingr reservations. Default is diagnose-only (no notice write).
 * Pass persist=1 to write the staff FRNOTICE without email/SMS/Shelly.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const animalId = String(url.searchParams.get("animal_id") ?? "").trim();
  const dogName = String(url.searchParams.get("dog_name") ?? "").trim() || "Unknown";
  const persist = url.searchParams.get("persist") === "1";
  const refresh = url.searchParams.get("refresh") === "1";
  const photoUrl = String(url.searchParams.get("photo_url") ?? "").trim() || null;

  if (!animalId) {
    return NextResponse.json({ error: "animal_id required" }, { status: 400 });
  }

  if (refresh) {
    invalidateGingrCustomAnimalIconsCache(animalId);
  }

  let icons;
  try {
    icons = await fetchGingrCustomAnimalIcons(animalId);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        stage: "icon_fetch",
        error: error instanceof Error ? error.message : "icon fetch failed"
      },
      { status: 502 }
    );
  }

  const iconSummary = icons.map((icon) => ({
    id: icon.id,
    animalId: icon.animalId,
    title: icon.title,
    className: icon.className,
    checkinAlert: icon.checkinAlert,
    isDeleted: icon.isDeleted,
    kind: classifyHandlingIcon(icon),
    hasComment: Boolean((icon.comment ?? "").trim()),
    commentPreview: String(icon.comment ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)
  }));

  if (!persist) {
    return NextResponse.json({
      ok: true,
      mode: "diagnose",
      animalId,
      dogName,
      iconCount: icons.length,
      icons: iconSummary
    });
  }

  const supabase = getServiceSupabase({ timeoutMs: 15_000 });
  const result = await evaluateFighterRotationAlertForCheckIn(
    supabase,
    {
      id: `replay:${animalId}`,
      gingr_animal_id: animalId,
      animal_name: dogName,
      photo_url: photoUrl
    },
    { skipNotifications: true, actor: "fighter_rotation_replay" }
  );

  return NextResponse.json({
    ok: true,
    mode: "persist",
    animalId,
    dogName,
    iconCount: icons.length,
    icons: iconSummary,
    result: {
      alerted: result.alerted,
      reason: "reason" in result ? result.reason : undefined,
      noticeId: "notice" in result ? result.notice?.id : undefined,
      expiresAt: "notice" in result ? result.notice?.expires_at : undefined,
      messagePrefix: "notice" in result ? String(result.notice?.message ?? "").slice(0, 12) : undefined
    }
  });
}
