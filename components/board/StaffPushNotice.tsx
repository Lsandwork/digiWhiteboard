"use client";

import { FighterRotationAlertBoard } from "@/components/ops-alert/FighterRotationAlertBoard";
import { OpsAlertBoard } from "@/components/ops-alert/OpsAlertBoard";
import { opsAlertFromStaffPushNotice } from "@/lib/ops-alert";
import { isFighterRotationNotice } from "@/lib/staff/fighter-rotation-notice";
import { isDailyReminderPushNotice, type StaffPushNotice } from "@/lib/staff/push-notices";

export function StaffPushNoticeTvOverlay({ active, notice }: { active: boolean; notice?: StaffPushNotice | null }) {
  // Legacy TV flash chrome removed — the master OpsAlert board is the only alert UI.
  if (!active || !notice) return null;
  return null;
}

export function StaffPushNoticePanel({ notice }: { notice: StaffPushNotice }) {
  // Only the structured FRNOTICE payload drives the takeover mockup. Legacy
  // plain-text fighter_rotation rows fall through to OpsAlertBoard.
  if (isFighterRotationNotice(notice) && notice.message?.startsWith("FRNOTICE1\n")) {
    return (
      <aside className="ops-alert-panel" aria-label="Fighter and rotation alert" style={{ display: "flex", minHeight: 0, height: "100%" }}>
        <FighterRotationAlertBoard message={notice.message} layout="card" />
      </aside>
    );
  }
  const alert = opsAlertFromStaffPushNotice(notice);
  const isDailyReminder = isDailyReminderPushNotice(notice);
  return (
    <aside
      className="ops-alert-panel"
      aria-label={isDailyReminder ? "Active daily reminder" : "Active yard handler alert"}
      style={{
        display: "flex",
        minHeight: 0,
        height: "100%",
        alignItems: "stretch",
        justifyContent: "center",
        padding: "0.25rem"
      }}
    >
      <OpsAlertBoard alert={alert} layout="card" compact fullscreen={false} />
    </aside>
  );
}

export function StaffPushNoticeFullscreen({
  notice,
  clockTime,
  clockDate,
  lastUpdated,
  connection
}: {
  notice: StaffPushNotice;
  clockTime?: string;
  clockDate?: string;
  lastUpdated?: string;
  connection?: "connecting" | "live" | "polling" | "offline";
}) {
  if (isFighterRotationNotice(notice) && notice.message?.startsWith("FRNOTICE1\n")) {
    return (
      <FighterRotationAlertBoard
        message={notice.message}
        clockTime={clockTime}
        clockDate={clockDate}
        connection={connection ?? "polling"}
        layout="full"
      />
    );
  }
  const alert = opsAlertFromStaffPushNotice(notice);
  return (
    <OpsAlertBoard
      alert={alert}
      layout="full"
      fullscreen
      clockTime={clockTime}
      clockDate={clockDate}
      lastUpdated={lastUpdated}
      connection={connection ?? "polling"}
    />
  );
}
