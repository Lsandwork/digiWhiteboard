"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "fitdog_staff_display_proof";

function readOrCreateProof() {
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY)?.trim() ?? "";
    if (existing.length >= 32 && !existing.includes(".")) return existing;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const next = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    window.localStorage.setItem(STORAGE_KEY, next);
    return next;
  } catch {
    return null;
  }
}

/** Keeps a device secret on this TV and refreshes the HttpOnly cookie after staff pairing. */
export function useStaffDisplayEnrollment(enabled: boolean) {
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer = 0;

    const tick = async () => {
      const secret = readOrCreateProof();
      if (!secret || stopped) return;
      try {
        const response = await fetch("/api/staff/display-enroll", {
          method: "POST",
          cache: "no-store",
          headers: { "x-staff-display-proof": secret }
        });
        const body = (await response.json().catch(() => null)) as { enrolled?: boolean; pairingCode?: string | null } | null;
        if (stopped) return;
        const isEnrolled = response.ok && body?.enrolled === true;
        setEnrolled(isEnrolled);
        setPairingCode(isEnrolled ? null : body?.pairingCode ?? null);
        timer = window.setTimeout(tick, isEnrolled ? 10 * 60 * 1000 : 15_000);
      } catch {
        if (!stopped) timer = window.setTimeout(tick, 30_000);
      }
    };

    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [enabled]);

  return { pairingCode: enrolled ? null : pairingCode, enrolled };
}
