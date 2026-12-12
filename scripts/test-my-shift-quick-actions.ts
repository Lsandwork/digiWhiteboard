import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accessFromLegacyRole } from "../lib/admin/permissions";
import { myShiftQuickActionsForUser } from "../lib/ops-command-center/my-shift-quick-actions";

const dash = readFileSync(join(process.cwd(), "components/admin/ops-command-center/MyShiftDashboard.tsx"), "utf8");
assert.doesNotMatch(dash, /openGingr/);
assert.doesNotMatch(dash, /Add Dog|Book Service|Schedule Taxi|Add Class/);

const coordinator = accessFromLegacyRole("fd", "desk@fitdog.test", "front_desk_coordinator");
const actions = myShiftQuickActionsForUser(coordinator, "front_desk_coordinator").map((item) => item.id);
assert.ok(actions.includes("body_checks"));
assert.ok(actions.includes("post_notice"));
assert.ok(!actions.includes("add_dog" as never));

console.log("test-my-shift-quick-actions: ok");