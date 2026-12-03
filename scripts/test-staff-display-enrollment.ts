import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  confirmStaffDisplayPairing,
  emptyStaffDisplayEnrollmentState,
  hashStaffDisplaySecret,
  presentStaffDisplaySecret,
  publicStaffDisplayEnrollment,
  readStaffDisplayProof,
  revokeStaffDisplayEnrollment,
  STAFF_DISPLAY_PAIRING_TTL_MS,
  STAFF_DISPLAY_PROOF_HEADER
} from "../lib/staff/staff-display-enrollment";
import { createStaffDisplayCredential, verifyStaffDisplayCredential } from "../lib/staff/staff-display-credential";

const now = Date.parse("2026-12-03T18:00:00.000Z");
const secret = "device-secret-that-is-long-enough-for-proof";
const secretHash = hashStaffDisplaySecret(secret);

const pending = presentStaffDisplaySecret(emptyStaffDisplayEnrollmentState(), { secretHash }, now);
assert.equal(pending.outcome, "pending");
assert.equal(pending.pairingCode?.length, 8);
assert.equal(publicStaffDisplayEnrollment(pending.enrollment).secretHash, undefined);
assert.equal("secretHash" in publicStaffDisplayEnrollment(pending.enrollment), false);
assert.equal("pairingCode" in publicStaffDisplayEnrollment(pending.enrollment), false);
assert.equal(publicStaffDisplayEnrollment(pending.enrollment, now).viewStatus, "pending");
assert.equal(JSON.stringify(publicStaffDisplayEnrollment(pending.enrollment, now)).includes(pending.pairingCode ?? "missing-code"), false);

const repeated = presentStaffDisplaySecret(pending.state, { secretHash }, now + 1000);
assert.equal(repeated.pairingCode, pending.pairingCode);
assert.equal(repeated.state, pending.state);

const expired = presentStaffDisplaySecret(pending.state, { secretHash }, now + STAFF_DISPLAY_PAIRING_TTL_MS + 1);
assert.notEqual(expired.pairingCode, pending.pairingCode);

const confirmed = confirmStaffDisplayPairing(expired.state, { code: expired.pairingCode ?? "", actorEmail: "floor@fitdog.test" }, now + 2000);
assert.equal(confirmed.ok, true);
if (!confirmed.ok) throw new Error("pair");
assert.equal(confirmed.enrollment.status, "enrolled");
assert.equal(confirmed.enrollment.pairingCode, null);

const refresh = presentStaffDisplaySecret(confirmed.state, { secretHash }, now + 3000);
assert.equal(refresh.outcome, "enrolled");
assert.equal(refresh.enrollment.id, confirmed.enrollment.id);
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
assert.notEqual(afterRevoke.enrollment.id, confirmed.enrollment.id);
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

const nav = readFileSync(new URL("../lib/admin/super-admin-nav.ts", import.meta.url), "utf8");
const system = nav.slice(nav.indexOf('id: "system"'), nav.indexOf('id: "comms"'));
assert.match(system, /tabLink\(\s*"remote_cast"/);
assert.match(system, /Manage, securely pair, monitor, and control digital whiteboard displays\./);
assert.equal(readFileSync(new URL("../app/api/admin/staff-displays/route.ts", import.meta.url), "utf8").includes("secretHash"), false);

console.log("staff-display-enrollment: ok");
