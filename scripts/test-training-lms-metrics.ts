/**
 * Training LMS management KPI formulas (deterministic unit checks).
 */
import assert from "node:assert/strict";
import { moduleMatchesAssignee } from "../lib/training-lms/permissions";
import type { TrainingModuleRow } from "../lib/training-lms/types";

function slots(modules: TrainingModuleRow[], staff: { legacyRole: string; departments: string[] }[]) {
  let assignmentSlots = 0;
  let published = 0;
  for (const module of modules) {
    if (module.status === "published") {
      published += 1;
      assignmentSlots += staff.filter((s) => moduleMatchesAssignee(module, s)).length;
    }
  }
  return { published, assignmentSlots };
}

const staff = [
  { legacyRole: "daycare", departments: [] },
  { legacyRole: "maintenance", departments: [] },
  { legacyRole: "trainer", departments: [] }
];

const modules: TrainingModuleRow[] = [
  {
    id: "1",
    category_id: null,
    slug: "a",
    title: "A",
    summary: null,
    duration_seconds: 60,
    min_watch_ratio: 0.95,
    video_storage_path: "training-lms/x/v.mp4",
    video_mime_type: "video/mp4",
    poster_storage_path: null,
    status: "published",
    required: true,
    sort_order: 0,
    target_roles: ["maintenance"],
    target_departments: [],
    published_at: null,
    created_at: "",
    updated_at: ""
  },
  {
    id: "2",
    category_id: null,
    slug: "b",
    title: "B",
    summary: null,
    duration_seconds: 0,
    min_watch_ratio: 0.95,
    video_storage_path: null,
    video_mime_type: null,
    poster_storage_path: null,
    status: "draft",
    required: true,
    sort_order: 0,
    target_roles: [],
    target_departments: [],
    published_at: null,
    created_at: "",
    updated_at: ""
  }
];

const { published, assignmentSlots } = slots(modules, staff);
assert.equal(published, 1);
assert.equal(assignmentSlots, 1);
const completions = 1;
const rate = Math.round((completions / assignmentSlots) * 1000) / 10;
assert.equal(rate, 100);

const openSlots = slots(
  [{ ...modules[0], target_roles: [], target_departments: [] }],
  staff
).assignmentSlots;
assert.equal(openSlots, 3);

console.log("test-training-lms-metrics: ok");