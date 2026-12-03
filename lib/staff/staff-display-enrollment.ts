import { createHash, randomBytes } from "crypto";
import { loadAdminSettingsJsonKey, saveAdminSettingsJsonKey } from "@/lib/admin/settings-json-store";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export const STAFF_DISPLAY_ENROLLMENT_KEY = "staff_display_enrollments";
export const STAFF_DISPLAY_PROOF_HEADER = "x-staff-display-proof";
export const STAFF_DISPLAY_PAIRING_TTL_MS = 10 * 60 * 1000;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_DEVICES = 40;

export type StaffDisplayEnrollmentStatus = "pending" | "enrolled" | "revoked";

export type StaffDisplayEnrollment = {
  id: string;
  secretHash: string;
  scope: "staff-display";
  status: StaffDisplayEnrollmentStatus;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  enrolledAt: string | null;
  revokedAt: string | null;
  enrolledBy: string | null;
  label: string;
  createdAt: string;
  updatedAt: string;
};

export type StaffDisplayEnrollmentState = {
  devices: StaffDisplayEnrollment[];
};

export function emptyStaffDisplayEnrollmentState(): StaffDisplayEnrollmentState {
  return { devices: [] };
}

export function hashStaffDisplaySecret(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function generateStaffDisplaySecret() {
  return randomBytes(32).toString("base64url");
}

export function generatePairingCode() {
  const bytes = randomBytes(8);
  return [...bytes].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

function newEnrollmentId() {
  return `sd_${randomBytes(8).toString("hex")}`;
}

function parseState(value: unknown): StaffDisplayEnrollmentState {
  if (!value || typeof value !== "object") return emptyStaffDisplayEnrollmentState();
  const devices = (value as { devices?: unknown }).devices;
  if (!Array.isArray(devices)) return emptyStaffDisplayEnrollmentState();
  return {
    devices: devices.filter((device): device is StaffDisplayEnrollment => {
      if (!device || typeof device !== "object") return false;
      const row = device as Partial<StaffDisplayEnrollment>;
      return typeof row.id === "string" && typeof row.secretHash === "string" && typeof row.status === "string";
    })
  };
}

/** The device secret is accepted only from its header. Query parameters are ignored. */
export function readStaffDisplayProof(request: Request) {
  const url = new URL(request.url);
  if ([...url.searchParams.keys()].some((key) => key.toLowerCase() === "proof")) return null;
  const header = request.headers.get(STAFF_DISPLAY_PROOF_HEADER)?.trim() ?? "";
  if (header.length < 32 || header.length > 200) return null;
  if (header.includes(" ") || header.includes(".")) return null;
  return header;
}

function unusedPairingCode(state: StaffDisplayEnrollmentState, nowMs: number) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = generatePairingCode();
    const taken = state.devices.some(
      (device) =>
        device.status === "pending" &&
        device.pairingCode === code &&
        Date.parse(device.pairingExpiresAt ?? "") > nowMs
    );
    if (!taken) return code;
  }
  return generatePairingCode();
}

function remember(state: StaffDisplayEnrollmentState, device: StaffDisplayEnrollment, dropHash?: string) {
  const devices = [
    device,
    ...state.devices.filter((row) => row.id !== device.id && !(dropHash && row.secretHash === dropHash && row.status === "pending"))
  ].slice(0, MAX_DEVICES);
  return { devices };
}

/**
 * Proof of possession. A staff session enrolls this secret immediately.
 * An unattended TV gets a pairing code until a staff member confirms it.
 * A device id, user agent, or record age is not an input.
 */
export function presentStaffDisplaySecret(
  state: StaffDisplayEnrollmentState,
  input: { secretHash: string; actorEmail?: string | null },
  nowMs = Date.now()
) {
  const secretHash = input.secretHash.trim();
  const enrolled = state.devices.find((device) => device.secretHash === secretHash && device.status === "enrolled");
  if (enrolled) {
    return { state, outcome: "enrolled" as const, enrollment: enrolled, pairingCode: null as string | null };
  }

  const now = new Date(nowMs).toISOString();
  if (input.actorEmail) {
    const enrollment: StaffDisplayEnrollment = {
      id: newEnrollmentId(),
      secretHash,
      scope: "staff-display",
      status: "enrolled",
      pairingCode: null,
      pairingExpiresAt: null,
      enrolledAt: now,
      revokedAt: null,
      enrolledBy: input.actorEmail,
      label: "Staff TV",
      createdAt: now,
      updatedAt: now
    };
    enrollment.label = `Staff TV ${enrollment.id.slice(-4)}`;
    return {
      state: remember(state, enrollment, secretHash),
      outcome: "enrolled" as const,
      enrollment,
      pairingCode: null as string | null
    };
  }

  const pending = state.devices.find(
    (device) =>
      device.secretHash === secretHash &&
      device.status === "pending" &&
      Date.parse(device.pairingExpiresAt ?? "") > nowMs
  );
  if (pending?.pairingCode) {
    return { state, outcome: "pending" as const, enrollment: pending, pairingCode: pending.pairingCode };
  }

  const pairingCode = unusedPairingCode(state, nowMs);
  const enrollment: StaffDisplayEnrollment = {
    id: newEnrollmentId(),
    secretHash,
    scope: "staff-display",
    status: "pending",
    pairingCode,
    pairingExpiresAt: new Date(nowMs + STAFF_DISPLAY_PAIRING_TTL_MS).toISOString(),
    enrolledAt: null,
    revokedAt: null,
    enrolledBy: null,
    label: "Staff TV",
    createdAt: now,
    updatedAt: now
  };
  enrollment.label = `Staff TV ${enrollment.id.slice(-4)}`;
  return {
    state: remember(state, enrollment, secretHash),
    outcome: "pending" as const,
    enrollment,
    pairingCode
  };
}

export function confirmStaffDisplayPairing(
  state: StaffDisplayEnrollmentState,
  input: { code: string; actorEmail: string },
  nowMs = Date.now()
) {
  const code = input.code.trim().toUpperCase();
  if (!code || !input.actorEmail.trim()) return { ok: false as const, error: "not_found" as const };
  const index = state.devices.findIndex(
    (device) => device.status === "pending" && device.pairingCode?.toUpperCase() === code
  );
  if (index < 0) return { ok: false as const, error: "not_found" as const };
  const current = state.devices[index];
  if (Date.parse(current.pairingExpiresAt ?? "") <= nowMs) return { ok: false as const, error: "expired" as const };
  const now = new Date(nowMs).toISOString();
  const enrollment: StaffDisplayEnrollment = {
    ...current,
    status: "enrolled",
    pairingCode: null,
    pairingExpiresAt: null,
    enrolledAt: now,
    enrolledBy: input.actorEmail.trim(),
    updatedAt: now
  };
  const devices = state.devices.slice();
  devices[index] = enrollment;
  return { ok: true as const, state: { devices }, enrollment };
}

export function revokeStaffDisplayEnrollment(state: StaffDisplayEnrollmentState, id: string, nowMs = Date.now()) {
  const now = new Date(nowMs).toISOString();
  return {
    devices: state.devices.map((device) =>
      device.id === id && device.status !== "revoked"
        ? { ...device, status: "revoked" as const, revokedAt: now, pairingCode: null, updatedAt: now }
        : device
    )
  };
}

export function publicStaffDisplayEnrollment(device: StaffDisplayEnrollment) {
  return {
    id: device.id,
    label: device.label,
    status: device.status,
    scope: device.scope,
    enrolledAt: device.enrolledAt,
    revokedAt: device.revokedAt,
    createdAt: device.createdAt
  };
}

let enrollmentActiveForTests: ((enrollmentId: string) => boolean | Promise<boolean>) | null = null;

export function setStaffDisplayEnrollmentCheckForTests(
  check: ((enrollmentId: string) => boolean | Promise<boolean>) | null
) {
  enrollmentActiveForTests = check;
}

export async function loadStaffDisplayEnrollmentState(supabase: SupabaseClient) {
  const loaded = await loadAdminSettingsJsonKey(
    supabase,
    STAFF_DISPLAY_ENROLLMENT_KEY,
    parseState,
    emptyStaffDisplayEnrollmentState()
  );
  return loaded ?? emptyStaffDisplayEnrollmentState();
}

export async function saveStaffDisplayEnrollmentState(supabase: SupabaseClient, state: StaffDisplayEnrollmentState) {
  const ok = await saveAdminSettingsJsonKey(supabase, STAFF_DISPLAY_ENROLLMENT_KEY, state);
  if (!ok) throw new Error("Staff display enrollment storage is unavailable.");
}

export async function isStaffDisplayEnrollmentActive(enrollmentId: string) {
  if (enrollmentActiveForTests) return enrollmentActiveForTests(enrollmentId);
  try {
    const { getServiceSupabase } = await import("@/lib/supabase/server");
    const state = await loadStaffDisplayEnrollmentState(getServiceSupabase());
    return state.devices.some((device) => device.id === enrollmentId && device.status === "enrolled");
  } catch {
    return false;
  }
}
