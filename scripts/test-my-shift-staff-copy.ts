import assert from "node:assert/strict";
import { myShiftShowsAdminDiagnostics, staffCarePanelMessage } from "../lib/ops-command-center/my-shift-staff-copy";

assert.equal(myShiftShowsAdminDiagnostics("super_admin"), true);
assert.equal(myShiftShowsAdminDiagnostics("front_desk_coordinator"), false);

const apiMsg = "No machine-readable feeding schedule in Partner API probes (get_feeding_report → HTTP 404).";
const staff = staffCarePanelMessage(apiMsg, "front_desk_coordinator");
assert.ok(staff && !/HTTP|get_feeding/i.test(staff));

const medStale = staffCarePanelMessage("Medication list is stale — last Gingr sync was Nov 25 (over 24 hours ago).", "overnight");
assert.match(medStale ?? "", /stale/i);

console.log("test-my-shift-staff-copy: ok");