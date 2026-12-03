import { createHash, randomBytes } from "crypto";
import {
  loadAdminSettingsJsonKey,
  saveAdminSettingsJsonKey,
  saveAdminSettingsJsonKeyIfRevision
} from "@/lib/admin/settings-json-store";
import { invalidateTtlCache } from "@/lib/server-ttl-cache";
import { STAFF_DISPLAY_TTL_MS } from "@/lib/staff/staff-display-credential";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export const STAFF_DISPLAY_ENROLLMENT_KEY = "staff_display_enrollments";
export const STAFF_DISPLAY_PROOF_HEADER = "x-staff-display-proof";
export const STAFF_DISPLAY_PAIRING_TTL_MS = 10 * 60 * 1000;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Hard ceiling for enrolled + revoked + pending rows combined. */
export const MAX_DEVICES = 40;
/** Unauthenticated pending rows cannot flood the finite device list. */
export const MAX_PENDING = 12;
const SAVE_RETRIES = 4;
const ENROLL_RATE_WINDOW_MS = 10 * 60 * 1000;
const ENROLL_RATE_IP_MAX = 12;
const ENROLL_RATE_PROOF_MAX = 8;
const ENROLL_RATE_MEMORY_MAX = 8_000;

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
  location?: string | null;
  displayType?: string | null;
  lastCredentialAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StaffDisplayAuditEvent = {
  at: string;
  actor: string;
  action: "pair" | "revoke" | "rename" | "remove" | "refresh";
  enrollmentId: string | null;
  detail: string;
};

export type StaffDisplayEnrollmentState = {
  devices: StaffDisplayEnrollment[];
  audit: StaffDisplayAuditEvent[];
  _revision?: number;
};

export type PresentStaffDisplayOutcome =
  | {
      state: StaffDisplayEnrollmentState;
      outcome: "enrolled" | "pending";
      enrollment: StaffDisplayEnrollment;
      pairingCode: string | null;
    }
  | {
      state: StaffDisplayEnrollmentState;
      outcome: "capacity";
      enrollment: null;
      pairingCode: null;
    };

export function emptyStaffDisplayEnrollmentState(): StaffDisplayEnrollmentState {
  return { devices: [], audit: [], _revision: 0 };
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
  const rawAudit = (value as { audit?: unknown }).audit;
  const audit = Array.isArray(rawAudit)
    ? rawAudit.filter((event): event is StaffDisplayAuditEvent => {
        if (!event || typeof event !== "object") return false;
        const row = event as Partial<StaffDisplayAuditEvent>;
        return typeof row.at === "string" && typeof row.actor === "string" && typeof row.action === "string";
      })
    : [];
  const revision = (value as { _revision?: unknown })._revision;
  return {
    devices: devices.filter((device): device is StaffDisplayEnrollment => {
      if (!device || typeof device !== "object") return false;
      const row = device as Partial<StaffDisplayEnrollment>;
      return typeof row.id === "string" && typeof row.secretHash === "string" && typeof row.status === "string";
    }),
    audit,
    _revision: typeof revision === "number" && Number.isFinite(revision) ? revision : 0
  };
}

export function appendStaffDisplayAudit(
  state: StaffDisplayEnrollmentState,
  event: Omit<StaffDisplayAuditEvent, "at"> & { at?: string },
  nowMs = Date.now()
): StaffDisplayEnrollmentState {
  const next: StaffDisplayAuditEvent = {
    at: event.at ?? new Date(nowMs).toISOString(),
    actor: event.actor,
    action: event.action,
    enrollmentId: event.enrollmentId,
    detail: event.detail.slice(0, 160)
  };
  return { ...state, audit: [next, ...state.audit].slice(0, 80) };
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

export function isPendingExpired(device: StaffDisplayEnrollment, nowMs = Date.now()) {
  return device.status === "pending" && Date.parse(device.pairingExpiresAt ?? "") <= nowMs;
}

/** Drop expired pending rows. Enrolled and revoked records are never removed here. */
export function pruneExpiredPending(state: StaffDisplayEnrollmentState, nowMs = Date.now()): StaffDisplayEnrollmentState {
  const devices = state.devices.filter((device) => !isPendingExpired(device, nowMs));
  if (devices.length === state.devices.length) return state;
  return { ...state, devices };
}

/**
 * Insert or replace a device without ever displacing enrolled or revoked rows.
 * Pending rows may displace other pending (expired first, then oldest). Capacity
 * rejection returns null so callers can refuse unauthenticated floods.
 */
export function remember(
  state: StaffDisplayEnrollmentState,
  device: StaffDisplayEnrollment,
  options: { dropHash?: string; nowMs?: number } = {}
): StaffDisplayEnrollmentState | null {
  const nowMs = options.nowMs ?? Date.now();
  const pruned = pruneExpiredPending(state, nowMs);
  const dropHash = options.dropHash;
  const withoutSelf = pruned.devices.filter(
    (row) => row.id !== device.id && !(dropHash && row.secretHash === dropHash && row.status === "pending")
  );

  const protectedRows = withoutSelf.filter((row) => row.status === "enrolled" || row.status === "revoked");
  let pendingRows = withoutSelf.filter((row) => row.status === "pending");

  if (device.status === "pending") {
    if (protectedRows.length >= MAX_DEVICES) return null;
    const roomForPending = Math.min(MAX_PENDING, MAX_DEVICES - protectedRows.length);
    pendingRows = [device, ...pendingRows].slice(0, roomForPending);
    if (!pendingRows.some((row) => row.id === device.id)) return null;
    return { devices: [...protectedRows, ...pendingRows], audit: state.audit ?? [], _revision: state._revision };
  }

  // enrolled / revoked: keep all protected peers; drop pending only if needed for room.
  const nextProtected = [device, ...protectedRows.filter((row) => row.id !== device.id)];
  if (nextProtected.length > MAX_DEVICES) return null;
  const pendingRoom = Math.max(0, Math.min(MAX_PENDING, MAX_DEVICES - nextProtected.length));
  pendingRows = pendingRows.slice(0, pendingRoom);
  return { devices: [...nextProtected, ...pendingRows], audit: state.audit ?? [], _revision: state._revision };
}

/**
 * Proof of possession. A staff session enrolls this secret immediately.
 * An unattended TV gets a pairing code until a staff member confirms it.
 * A device id, user agent, or record age is not an input.
 * Untrusted clients cannot set enrollment type or authorization — scope is fixed.
 */
export function presentStaffDisplaySecret(
  state: StaffDisplayEnrollmentState,
  input: { secretHash: string; actorEmail?: string | null },
  nowMs = Date.now()
): PresentStaffDisplayOutcome {
  const secretHash = input.secretHash.trim();
  const working = pruneExpiredPending(state, nowMs);

  const enrolled = working.devices.find((device) => device.secretHash === secretHash && device.status === "enrolled");
  if (enrolled) {
    const stamped: StaffDisplayEnrollment = {
      ...enrolled,
      lastCredentialAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString()
    };
    return {
      state: { ...working, devices: working.devices.map((device) => (device.id === enrolled.id ? stamped : device)) },
      outcome: "enrolled" as const,
      enrollment: stamped,
      pairingCode: null as string | null
    };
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
    const next = remember(working, enrollment, { dropHash: secretHash, nowMs });
    if (!next) {
      return { state: working, outcome: "capacity" as const, enrollment: null, pairingCode: null };
    }
    return {
      state: next,
      outcome: "enrolled" as const,
      enrollment,
      pairingCode: null as string | null
    };
  }

  const pending = working.devices.find(
    (device) =>
      device.secretHash === secretHash &&
      device.status === "pending" &&
      Date.parse(device.pairingExpiresAt ?? "") > nowMs
  );
  if (pending?.pairingCode) {
    return { state: working, outcome: "pending" as const, enrollment: pending, pairingCode: pending.pairingCode };
  }

  const pairingCode = unusedPairingCode(working, nowMs);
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
  const next = remember(working, enrollment, { dropHash: secretHash, nowMs });
  if (!next) {
    return { state: working, outcome: "capacity" as const, enrollment: null, pairingCode: null };
  }
  return {
    state: next,
    outcome: "pending" as const,
    enrollment,
    pairingCode
  };
}

export function confirmStaffDisplayPairing(
  state: StaffDisplayEnrollmentState,
  input: { code: string; actorEmail: string; label?: string | null; location?: string | null; displayType?: string | null },
  nowMs = Date.now()
) {
  const code = input.code.trim().toUpperCase();
  if (!code || !input.actorEmail.trim()) return { ok: false as const, error: "not_found" as const };
  // Resolve the code before prune so an expired match still returns "expired".
  const index = state.devices.findIndex(
    (device) => device.status === "pending" && device.pairingCode?.toUpperCase() === code
  );
  if (index < 0) return { ok: false as const, error: "not_found" as const };
  const current = state.devices[index];
  if (Date.parse(current.pairingExpiresAt ?? "") <= nowMs) return { ok: false as const, error: "expired" as const };
  const working = pruneExpiredPending(state, nowMs);
  const liveIndex = working.devices.findIndex((device) => device.id === current.id);
  if (liveIndex < 0) return { ok: false as const, error: "not_found" as const };
  const now = new Date(nowMs).toISOString();
  const enrollment: StaffDisplayEnrollment = {
    ...current,
    status: "enrolled",
    pairingCode: null,
    pairingExpiresAt: null,
    enrolledAt: now,
    enrolledBy: input.actorEmail.trim(),
    lastCredentialAt: now,
    // Display type is admin-chosen metadata only; it never grants authorization.
    label: input.label?.trim() || current.label,
    location: input.location?.trim() || current.location || null,
    displayType: input.displayType?.trim() || current.displayType || null,
    updatedAt: now
  };
  const devices = working.devices.slice();
  devices[liveIndex] = enrollment;
  return { ok: true as const, state: { ...working, devices }, enrollment };
}

export function revokeStaffDisplayEnrollment(state: StaffDisplayEnrollmentState, id: string, nowMs = Date.now()) {
  const now = new Date(nowMs).toISOString();
  return {
    ...state,
    devices: state.devices.map((device) =>
      device.id === id && device.status !== "revoked"
        ? { ...device, status: "revoked" as const, revokedAt: now, pairingCode: null, updatedAt: now }
        : device
    ),
    audit: state.audit ?? []
  };
}

export function renameStaffDisplayEnrollment(
  state: StaffDisplayEnrollmentState,
  input: { id: string; label: string; location?: string | null },
  nowMs = Date.now()
) {
  const id = input.id.trim();
  const label = input.label.trim();
  if (!id || !label) return { ok: false as const, error: "not_found" as const };
  const current = state.devices.find((device) => device.id === id);
  if (!current) return { ok: false as const, error: "not_found" as const };
  const now = new Date(nowMs).toISOString();
  const enrollment: StaffDisplayEnrollment = {
    ...current,
    label: label.slice(0, 80),
    location: input.location === undefined ? current.location ?? null : input.location?.trim() || null,
    updatedAt: now
  };
  return {
    ok: true as const,
    enrollment,
    state: { ...state, devices: state.devices.map((device) => (device.id === id ? enrollment : device)) }
  };
}

export function removeStaffDisplayEnrollment(state: StaffDisplayEnrollmentState, id: string) {
  const current = state.devices.find((device) => device.id === id);
  if (!current) return { ok: false as const, error: "not_found" as const };
  if (current.status === "enrolled") return { ok: false as const, error: "revoke_first" as const };
  return {
    ok: true as const,
    state: { ...state, devices: state.devices.filter((device) => device.id !== id) }
  };
}

export function staffDisplayViewStatus(device: StaffDisplayEnrollment, nowMs = Date.now()) {
  if (device.status === "revoked") return "revoked" as const;
  if (device.status === "enrolled") return "connected" as const;
  if (Date.parse(device.pairingExpiresAt ?? "") <= nowMs) return "expired" as const;
  return "pending" as const;
}

export function publicStaffDisplayEnrollment(device: StaffDisplayEnrollment, nowMs = Date.now()) {
  const lastCredentialAt = device.lastCredentialAt ?? null;
  return {
    id: device.id,
    label: device.label,
    location: device.location ?? null,
    displayType: device.displayType ?? null,
    status: device.status,
    viewStatus: staffDisplayViewStatus(device, nowMs),
    scope: device.scope,
    enrolledAt: device.enrolledAt,
    revokedAt: device.revokedAt,
    createdAt: device.createdAt,
    updatedAt: device.updatedAt,
    pairingExpiresAt: device.status === "pending" ? device.pairingExpiresAt : null,
    lastCredentialAt,
    authExpiresAt: lastCredentialAt ? new Date(Date.parse(lastCredentialAt) + STAFF_DISPLAY_TTL_MS).toISOString() : null,
    hasSecret: Boolean(device.secretHash)
  };
}

export function publicStaffDisplayAudit(event: StaffDisplayAuditEvent) {
  return {
    at: event.at,
    actor: event.actor,
    action: event.action,
    enrollmentId: event.enrollmentId,
    detail: event.detail
  };
}

// ---------- Unauthenticated enroll rate limit (in-memory; no new paid deps)

type EnrollRateRecord = { count: number; windowStartedAt: number };
const enrollRateMemory = new Map<string, EnrollRateRecord>();

export function resetStaffDisplayEnrollRateLimitForTests() {
  enrollRateMemory.clear();
}

function enrollRateAllow(key: string, max: number, nowMs: number) {
  const existing = enrollRateMemory.get(key);
  if (!existing || nowMs - existing.windowStartedAt > ENROLL_RATE_WINDOW_MS) {
    if (enrollRateMemory.size >= ENROLL_RATE_MEMORY_MAX && !enrollRateMemory.has(key)) {
      const oldest = enrollRateMemory.keys().next().value;
      if (oldest) enrollRateMemory.delete(oldest);
    }
    enrollRateMemory.set(key, { count: 1, windowStartedAt: nowMs });
    return true;
  }
  if (existing.count >= max) return false;
  existing.count += 1;
  enrollRateMemory.set(key, existing);
  return true;
}

/** Rate-limit unauthenticated enrollment attempts by client IP and proof hash. */
export function allowUnauthenticatedStaffDisplayEnroll(input: {
  clientIp: string;
  secretHash: string;
  nowMs?: number;
}) {
  const nowMs = input.nowMs ?? Date.now();
  const ip = input.clientIp.trim() || "unknown";
  const proof = input.secretHash.trim() || "unknown";
  const ipOk = enrollRateAllow(`ip:${ip}`, ENROLL_RATE_IP_MAX, nowMs);
  const proofOk = enrollRateAllow(`proof:${proof}`, ENROLL_RATE_PROOF_MAX, nowMs);
  return ipOk && proofOk;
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

/**
 * Load → mutate → save with revision check so concurrent writers do not lose
 * enrolled/revoked rows or paired credentials.
 */
export async function mutateStaffDisplayEnrollmentState(
  supabase: SupabaseClient,
  mutator: (state: StaffDisplayEnrollmentState) => StaffDisplayEnrollmentState,
  nowMs = Date.now()
): Promise<StaffDisplayEnrollmentState> {
  for (let attempt = 0; attempt < SAVE_RETRIES; attempt += 1) {
    invalidateTtlCache(`admin-settings:key:${STAFF_DISPLAY_ENROLLMENT_KEY}`);
    const state = pruneExpiredPending(await loadStaffDisplayEnrollmentState(supabase), nowMs);
    const revision = state._revision ?? 0;
    const next = mutator(state);
    next._revision = revision + 1;
    const cas = await saveAdminSettingsJsonKeyIfRevision(supabase, STAFF_DISPLAY_ENROLLMENT_KEY, next, revision);
    if (cas === true) return next;
    if (cas === false) continue;
    // Migration / RPC unavailable — last-resort blind patch after a fresh load check.
    invalidateTtlCache(`admin-settings:key:${STAFF_DISPLAY_ENROLLMENT_KEY}`);
    const fresh = await loadStaffDisplayEnrollmentState(supabase);
    if ((fresh._revision ?? 0) !== revision) continue;
    await saveStaffDisplayEnrollmentState(supabase, next);
    return next;
  }
  throw new Error("Staff display enrollment update conflict.");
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
