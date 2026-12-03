import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allowUnauthenticatedStaffDisplayEnroll,
  confirmStaffDisplayPairing,
  emptyStaffDisplayEnrollmentState,
  hashStaffDisplaySecret,
  isPendingExpired,
  MAX_DEVICES,
  MAX_PENDING,
  presentStaffDisplaySecret,
  pruneExpiredPending,
  publicStaffDisplayEnrollment,
  readStaffDisplayProof,
  remember,
  removeStaffDisplayEnrollment,
  renameStaffDisplayEnrollment,
  resetStaffDisplayEnrollRateLimitForTests,
  revokeStaffDisplayEnrollment,
  STAFF_DISPLAY_PAIRING_TTL_MS,
  STAFF_DISPLAY_PROOF_HEADER,
  type StaffDisplayEnrollment,
  type StaffDisplayEnrollmentState
} from "../lib/staff/staff-display-enrollment";
import { createStaffDisplayCredential, verifyStaffDisplayCredential } from "../lib/staff/staff-display-credential";

const now = Date.parse("2026-12-03T18:00:00.000Z");
const secret = "device-secret-that-is-long-enough-for-proof";
const secretHash = hashStaffDisplaySecret(secret);

function enrolledFixture(id: string, hash = `hash-${id}`): StaffDisplayEnrollment {
  return {
    id,
    secretHash: hash,
    scope: "staff-display",
    status: "enrolled",
    pairingCode: null,
    pairingExpiresAt: null,
    enrolledAt: new Date(now).toISOString(),
    revokedAt: null,
    enrolledBy: "floor@fitdog.test",
    label: `TV ${id}`,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString()
  };
}

function pendingFixture(id: string, hash = `hash-${id}`, expiresAt = now + STAFF_DISPLAY_PAIRING_TTL_MS): StaffDisplayEnrollment {
  return {
    id,
    secretHash: hash,
    scope: "staff-display",
    status: "pending",
    pairingCode: `CODE${id.slice(-4)}`.slice(0, 8),
    pairingExpiresAt: new Date(expiresAt).toISOString(),
    enrolledAt: null,
    revokedAt: null,
    enrolledBy: null,
    label: `TV ${id}`,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString()
  };
}

const pending = presentStaffDisplaySecret(emptyStaffDisplayEnrollmentState(), { secretHash }, now);
assert.equal(pending.outcome, "pending");
assert.equal(pending.pairingCode?.length, 8);
assert.equal(publicStaffDisplayEnrollment(pending.enrollment!).secretHash, undefined);
assert.equal("secretHash" in publicStaffDisplayEnrollment(pending.enrollment!), false);
assert.equal("pairingCode" in publicStaffDisplayEnrollment(pending.enrollment!), false);
assert.equal(publicStaffDisplayEnrollment(pending.enrollment!, now).viewStatus, "pending");
assert.equal(JSON.stringify(publicStaffDisplayEnrollment(pending.enrollment!, now)).includes(pending.pairingCode ?? "missing-code"), false);

const repeated = presentStaffDisplaySecret(pending.state, { secretHash }, now + 1000);
assert.equal(repeated.outcome, "pending");
assert.equal(repeated.pairingCode, pending.pairingCode);
assert.equal(repeated.state, pending.state);

const expired = presentStaffDisplaySecret(pending.state, { secretHash }, now + STAFF_DISPLAY_PAIRING_TTL_MS + 1);
assert.equal(expired.outcome, "pending");
assert.notEqual(expired.pairingCode, pending.pairingCode);

const confirmed = confirmStaffDisplayPairing(expired.state, { code: expired.pairingCode ?? "", actorEmail: "floor@fitdog.test" }, now + 2000);
assert.equal(confirmed.ok, true);
if (!confirmed.ok) throw new Error("pair");
assert.equal(confirmed.enrollment.status, "enrolled");
assert.equal(confirmed.enrollment.pairingCode, null);

const refresh = presentStaffDisplaySecret(confirmed.state, { secretHash }, now + 3000);
assert.equal(refresh.outcome, "enrolled");
assert.equal(refresh.enrollment!.id, confirmed.enrollment.id);
assert.equal(refresh.pairingCode, null);

const wrong = confirmStaffDisplayPairing(pending.state, { code: "NOTACODE", actorEmail: "floor@fitdog.test" }, now);
assert.equal(wrong.ok, false);

const stale = confirmStaffDisplayPairing(pending.state, { code: pending.pairingCode ?? "", actorEmail: "floor@fitdog.test" }, now + STAFF_DISPLAY_PAIRING_TTL_MS + 5);
assert.equal(stale.ok, false);
if (stale.ok) throw new Error("expired pair");
assert.equal(stale.error, "expired");

const revoked = revokeStaffDisplayEnrollment(confirmed.state, confirmed.enrollment.id, now + 4000);
assert.equal(revoked.devices[0]?.status, "revoked");
const afterRevoke = presentStaffDisplaySecret(revoked, { secretHash }, now + 5000);
assert.equal(afterRevoke.outcome, "pending");
assert.notEqual(afterRevoke.enrollment!.id, confirmed.enrollment.id);
const reconfirm = confirmStaffDisplayPairing(afterRevoke.state, { code: afterRevoke.pairingCode ?? "", actorEmail: "floor@fitdog.test" }, now + 6000);
assert.equal(reconfirm.ok, true);

const loggedIn = presentStaffDisplaySecret(emptyStaffDisplayEnrollmentState(), { secretHash, actorEmail: "floor@fitdog.test" }, now);
assert.equal(loggedIn.outcome, "enrolled");
assert.equal(loggedIn.pairingCode, null);

const proof = readStaffDisplayProof(new Request("https://staff.ruffops.com/api/staff/display-enroll", {
  headers: { [STAFF_DISPLAY_PROOF_HEADER]: secret }
}));
assert.equal(proof, secret);
assert.equal(
  readStaffDisplayProof(new Request(`https://staff.ruffops.com/api/staff/display-enroll?proof=${secret}`, {
    headers: { [STAFF_DISPLAY_PROOF_HEADER]: secret }
  })),
  null
);
assert.equal(
  readStaffDisplayProof(new Request("https://staff.ruffops.com/api/staff/display-enroll?deviceId=cast-keeper-1")),
  null
);

const previous = process.env.ADMIN_SESSION_SECRET;
process.env.ADMIN_SESSION_SECRET = "test-secret";
const token = createStaffDisplayCredential(confirmed.enrollment.id, now);
assert.ok(token);
assert.equal(verifyStaffDisplayCredential(token, now + 60 * 60 * 1000), true);
assert.equal(verifyStaffDisplayCredential(token, now + 13 * 60 * 60 * 1000), false);
const legacy = Buffer.from(JSON.stringify({ v: 1, scope: "staff-display", exp: now + 86_400_000 })).toString("base64url");
assert.equal(verifyStaffDisplayCredential(`${legacy}.sig`, now), false);
if (previous == null) delete process.env.ADMIN_SESSION_SECRET;
else process.env.ADMIN_SESSION_SECRET = previous;

// Pending must never displace enrolled or revoked records.
const fullProtected: StaffDisplayEnrollmentState = {
  devices: Array.from({ length: MAX_DEVICES }, (_, index) =>
    index % 2 === 0 ? enrolledFixture(`en-${index}`) : { ...enrolledFixture(`rv-${index}`), status: "revoked", revokedAt: new Date(now).toISOString() }
  ),
  audit: [],
  _revision: 0
};
const flooded = presentStaffDisplaySecret(fullProtected, { secretHash: hashStaffDisplaySecret("flood-secret-that-is-long-enough") }, now);
assert.equal(flooded.outcome, "capacity");
assert.equal(flooded.state.devices.length, MAX_DEVICES);
assert.equal(
  flooded.state.devices.every((device) => device.status === "enrolled" || device.status === "revoked"),
  true
);

const withRoom: StaffDisplayEnrollmentState = {
  devices: [
    ...Array.from({ length: MAX_DEVICES - 2 }, (_, index) => enrolledFixture(`keep-${index}`)),
    pendingFixture("old-pending-1", "old-1", now - 1),
    pendingFixture("old-pending-2", "old-2", now + STAFF_DISPLAY_PAIRING_TTL_MS)
  ],
  audit: [],
  _revision: 0
};
const pruned = pruneExpiredPending(withRoom, now);
assert.equal(pruned.devices.some((device) => device.id === "old-pending-1"), false);
assert.equal(isPendingExpired(pendingFixture("x", "x", now - 1), now), true);
const keptEnrolled = remember(withRoom, pendingFixture("new-pending", hashStaffDisplaySecret("another-secret-long-enough")), { nowMs: now });
assert.ok(keptEnrolled);
assert.equal(keptEnrolled.devices.filter((device) => device.status === "enrolled").length, MAX_DEVICES - 2);
assert.equal(keptEnrolled.devices.some((device) => device.id === "new-pending"), true);

// Bound pending-entry creation.
const manyPending: StaffDisplayEnrollmentState = {
  devices: Array.from({ length: MAX_PENDING }, (_, index) => pendingFixture(`p-${index}`, `ph-${index}`)),
  audit: [],
  _revision: 0
};
const overPending = presentStaffDisplaySecret(manyPending, { secretHash: hashStaffDisplaySecret("overflow-secret-long-enough-xx") }, now);
assert.equal(overPending.outcome, "pending");
assert.ok(overPending.state.devices.filter((device) => device.status === "pending").length <= MAX_PENDING);
assert.equal(overPending.state.devices.some((device) => device.id === overPending.enrollment!.id), true);

// Rename / remove guards.
const renamed = renameStaffDisplayEnrollment(confirmed.state, { id: confirmed.enrollment.id, label: "Front desk TV" }, now + 7000);
assert.equal(renamed.ok, true);
if (!renamed.ok) throw new Error("rename");
assert.equal(renamed.enrollment.label, "Front desk TV");
const removeEnrolled = removeStaffDisplayEnrollment(confirmed.state, confirmed.enrollment.id);
assert.equal(removeEnrolled.ok, false);
if (removeEnrolled.ok) throw new Error("must revoke first");
assert.equal(removeEnrolled.error, "revoke_first");
const removeRevoked = removeStaffDisplayEnrollment(revoked, confirmed.enrollment.id);
assert.equal(removeRevoked.ok, true);

// Rate-limit unauthenticated enrollment.
resetStaffDisplayEnrollRateLimitForTests();
const rateHash = hashStaffDisplaySecret("rate-limit-secret-that-is-long-enough");
for (let i = 0; i < 12; i += 1) {
  assert.equal(allowUnauthenticatedStaffDisplayEnroll({ clientIp: "203.0.113.9", secretHash: `${rateHash}-${i}`, nowMs: now }), true);
}
assert.equal(allowUnauthenticatedStaffDisplayEnroll({ clientIp: "203.0.113.9", secretHash: `${rateHash}-overflow`, nowMs: now }), false);
assert.equal(allowUnauthenticatedStaffDisplayEnroll({ clientIp: "203.0.113.10", secretHash: rateHash, nowMs: now }), true);

const nav = readFileSync(new URL("../lib/admin/super-admin-nav.ts", import.meta.url), "utf8");
const system = nav.slice(nav.indexOf('id: "system"'), nav.indexOf('id: "comms"'));
assert.match(system, /tabLink\(\s*"remote_cast"/);
assert.match(system, /Staff-TV enrollment for Fighter\/Rotation alerts/);
assert.equal(readFileSync(new URL("../app/api/admin/staff-displays/route.ts", import.meta.url), "utf8").includes("secretHash"), false);
assert.match(readFileSync(new URL("../app/api/admin/staff-displays/route.ts", import.meta.url), "utf8"), /requireRemoteCastAdmin/);
assert.match(readFileSync(new URL("../app/api/admin/staff-displays/route.ts", import.meta.url), "utf8"), /blockRemoteCastDemoWrite/);
assert.match(readFileSync(new URL("../app/api/admin/staff-displays/route.ts", import.meta.url), "utf8"), /mutateStaffDisplayEnrollmentState/);
assert.match(readFileSync(new URL("../app/api/staff/display-enroll/route.ts", import.meta.url), "utf8"), /allowUnauthenticatedStaffDisplayEnroll/);
assert.doesNotMatch(readFileSync(new URL("../app/api/staff/display-enroll/route.ts", import.meta.url), "utf8"), /console\.(log|info|debug|warn|error).*proof/);

const panel = readFileSync(new URL("../components/admin/StaffDisplayEnrollmentPanel.tsx", import.meta.url), "utf8");
assert.match(panel, /Staff-TV Enrollment/);
assert.match(panel, /not the Remote Whiteboard Cast receiver/);
const dashboard = readFileSync(new URL("../components/admin/AdminDashboard.tsx", import.meta.url), "utf8");
assert.match(dashboard, /Remote Whiteboard Cast receiver/);
assert.match(dashboard, /does not enroll a staff TV/);

console.log("staff-display-enrollment: ok");
