/**
 * Training LMS — 22 verification areas (playback, RBAC, migrations, reporting).
 * Run: npx tsx scripts/test-training-lms.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TRAINING_CHECKPOINT_INTERVAL_SECONDS,
  TRAINING_LIST_PAGE_SIZE,
  TRAINING_STORAGE_PREFIX
} from "../lib/training-lms/constants";
import {
  applyCheckpoint,
  assertModuleContentAnchor,
  canCompleteTraining,
  isReplayCheckpoint,
  mergeConcurrentCheckpointWinner,
  rejectEndedOnlyCompletion,
  requiredPlayingCheckpoints,
  TrainingPlaybackError
} from "../lib/training-lms/playback";
import { PHOTO_UPLOAD_BUCKET } from "../lib/photo-upload-queue/types";
import {
  assertTrainingPermission,
  canExportTrainingLms,
  canManageTrainingLms,
  canViewTrainingLms,
  moduleMatchesAssignee
} from "../lib/training-lms/permissions";
import { buildTrainingVideoPath, trainingContentFingerprint } from "../lib/training-lms/storage";
import type { EngagementActor } from "../lib/team-engagement/types";

function actor(partial: Partial<EngagementActor>): EngagementActor {
  return {
    userId: "user-1",
    name: "Test User",
    email: "test@fitdog.com",
    legacyRole: "daycare",
    tier: null,
    permissions: ["engagement.participate"],
    scope: { all: false, departments: ["daycare"] },
    departments: ["daycare"],
    impersonated: false,
    ...partial
  };
}

const migrationSql = readFileSync(join(process.cwd(), "supabase/migrations/125_training_lms.sql"), "utf8");

// 1. Migration defines core tables.
assert.match(migrationSql, /training_lms_categories/);
assert.match(migrationSql, /training_lms_modules/);
assert.match(migrationSql, /training_lms_playback_sessions/);
assert.match(migrationSql, /training_lms_completions/);

// 2. RLS deny-all loop includes training tables.
assert.match(migrationSql, /No public access/);
assert.match(migrationSql, /training_lms_activity_events/);

// 3. Default Fitdog categories seeded without demo modules; legacy staff_training untouched.
assert.match(migrationSql, /onboarding/);
assert.doesNotMatch(migrationSql, /insert into public.training_lms_modules/i);
assert.doesNotMatch(migrationSql, /staff_training_lesson_progress/);
assert.match(migrationSql, /module_content_anchor/);

// 4. Staff view permission uses engagement.participate.
assert.equal(canViewTrainingLms(actor({})), true);
assert.equal(canViewTrainingLms(actor({ permissions: [] })), false);

// 5. Management requires leadership tier + manage_team.
assert.equal(canManageTrainingLms(actor({ tier: "management", permissions: ["engagement.manage_team"] })), true);
assert.equal(canManageTrainingLms(actor({ tier: null, permissions: ["engagement.manage_team"] })), false);

// 6. Export requires analytics + export permissions.
assert.equal(
  canExportTrainingLms(actor({ tier: "admin", permissions: ["engagement.view_analytics", "engagement.export"] })),
  true
);
assert.equal(canExportTrainingLms(actor({ tier: "admin", permissions: ["engagement.view_analytics"] })), false);

// 7. Impersonation blocks management actions.
assert.equal(assertTrainingPermission(actor({ impersonated: true }), "manage").ok, false);

// 8. Checkpoint interval constant ~15s.
assert.equal(TRAINING_CHECKPOINT_INTERVAL_SECONDS, 15);

// 9. Forward seek rejected while playing.
assert.throws(
  () =>
    applyCheckpoint(
      {
        maxVerifiedPositionSeconds: 30,
        lastCheckpointPositionSeconds: 30,
        lastCheckpointAt: new Date(Date.now() - 1000),
        lastCheckpointWasPlaying: true,
        checkpointCount: 2,
        playingCheckpointCount: 2
      },
      { positionSeconds: 120, isPlaying: true },
      new Date(),
      600
    ),
  TrainingPlaybackError
);

// 10. Valid checkpoint advances watermark.
const advanced = applyCheckpoint(
  {
    maxVerifiedPositionSeconds: 10,
    lastCheckpointPositionSeconds: 10,
    lastCheckpointAt: new Date(Date.now() - 20_000),
    lastCheckpointWasPlaying: true,
    checkpointCount: 1,
    playingCheckpointCount: 1
  },
  { positionSeconds: 24, isPlaying: true },
  new Date(),
  600
);
assert.ok(advanced.maxVerifiedPositionSeconds >= 24);

// 11. Paused checkpoint cannot skip ahead.
assert.throws(
  () =>
    applyCheckpoint(
      {
        maxVerifiedPositionSeconds: 20,
        lastCheckpointPositionSeconds: 20,
        lastCheckpointAt: new Date(),
        lastCheckpointWasPlaying: true,
        checkpointCount: 1,
        playingCheckpointCount: 1
      },
      { positionSeconds: 80, isPlaying: false },
      new Date(),
      600
    ),
  (err: unknown) => err instanceof TrainingPlaybackError && err.code === "seek_ahead"
);

// 12. Completion blocked when watch ratio insufficient.
const blocked = canCompleteTraining({
  durationSeconds: 100,
  maxVerifiedPositionSeconds: 40,
  playingCheckpointCount: 5
});
assert.equal(blocked.ok, false);

// 13. Completion allowed when verified checkpoints met.
const allowed = canCompleteTraining({
  durationSeconds: 60,
  maxVerifiedPositionSeconds: 58,
  playingCheckpointCount: requiredPlayingCheckpoints(60)
});
assert.equal(allowed.ok, true);

// 14. Video ended alone cannot complete.
assert.throws(() => rejectEndedOnlyCompletion(), TrainingPlaybackError);

// 15. Assignment filters by role.
assert.equal(
  moduleMatchesAssignee(
    { status: "published", target_roles: ["overnight"], target_departments: [] },
    { legacyRole: "overnight", departments: [] }
  ),
  true
);
assert.equal(
  moduleMatchesAssignee(
    { status: "published", target_roles: ["overnight"], target_departments: [] },
    { legacyRole: "daycare", departments: ["daycare"] }
  ),
  false
);

// 16. Published status required for assignees.
assert.equal(
  moduleMatchesAssignee(
    { status: "draft", target_roles: [], target_departments: [] },
    { legacyRole: "daycare", departments: ["daycare"] }
  ),
  false
);

// 17. Paginated list page size cap.
assert.ok(TRAINING_LIST_PAGE_SIZE <= 50);

// 18. Storage prefix routes uploads away from Worker bytes.
assert.ok(buildTrainingVideoPath("lesson.mp4").startsWith(`${TRAINING_STORAGE_PREFIX}/`));

// 19. CSV fingerprint helper stable length.
assert.equal(trainingContentFingerprint(["a", "b"]).length, 32);

// 20. Playback rate enforcement.
assert.throws(
  () =>
    applyCheckpoint(
      {
        maxVerifiedPositionSeconds: 0,
        lastCheckpointPositionSeconds: 0,
        lastCheckpointAt: null,
        lastCheckpointWasPlaying: false,
        checkpointCount: 0,
        playingCheckpointCount: 0
      },
      { positionSeconds: 5, isPlaying: true, playbackRate: 2 },
      new Date(),
      60
    ),
  (err: unknown) => err instanceof TrainingPlaybackError && err.code === "playback_rate"
);

// 21. Route module exists.
assert.ok(readFileSync(join(process.cwd(), "app/api/admin/training-lms/route.ts"), "utf8").includes("handleTrainingLmsGet"));

// 22. Legacy staff_training tab gate remains unchanged in permissions source.
const permissionsSource = readFileSync(join(process.cwd(), "lib/admin/permissions.ts"), "utf8");
assert.match(permissionsSource, /staff_training/);

// 23. Replay checkpoint does not inflate playing counts.
const replayState = {
  maxVerifiedPositionSeconds: 20,
  lastCheckpointPositionSeconds: 20,
  lastCheckpointAt: new Date(Date.now() - 2000),
  lastCheckpointWasPlaying: true,
  checkpointCount: 2,
  playingCheckpointCount: 2
};
assert.ok(isReplayCheckpoint(replayState, { positionSeconds: 20.5, isPlaying: true }, new Date()));
const replayed = applyCheckpoint(replayState, { positionSeconds: 20.5, isPlaying: true }, new Date(), 120);
assert.equal(replayed.playingCheckpointCount, 2);

// 24. Idle resume cannot jump forward.
assert.throws(
  () =>
    applyCheckpoint(
      {
        maxVerifiedPositionSeconds: 15,
        lastCheckpointPositionSeconds: 15,
        lastCheckpointAt: new Date(Date.now() - 120_000),
        lastCheckpointWasPlaying: true,
        checkpointCount: 2,
        playingCheckpointCount: 2
      },
      { positionSeconds: 60, isPlaying: true },
      new Date(),
      600
    ),
  TrainingPlaybackError
);

// 25. Module content anchor mismatch blocks completion path.
assert.throws(() => assertModuleContentAnchor("abc", "def"), TrainingPlaybackError);

// 26. Concurrent merge keeps higher watermark.
const merged = mergeConcurrentCheckpointWinner(
  { maxVerifiedPositionSeconds: 10, lastCheckpointPositionSeconds: 10, lastCheckpointAt: null, lastCheckpointWasPlaying: true, checkpointCount: 1, playingCheckpointCount: 1 },
  { maxVerifiedPositionSeconds: 18, lastCheckpointPositionSeconds: 18, lastCheckpointAt: new Date(), lastCheckpointWasPlaying: true, checkpointCount: 2, playingCheckpointCount: 2 }
);
assert.equal(merged.maxVerifiedPositionSeconds, 18);

// 27. Video delivery uses private Supabase Storage bucket, not Worker proxy.
assert.equal(PHOTO_UPLOAD_BUCKET, "photo-uploads");
assert.ok(readFileSync(join(process.cwd(), "lib/training-lms/storage.ts"), "utf8").includes("PHOTO_UPLOAD_BUCKET"));

// 28. Player is lazy-loaded only under Team Engagement training section.
const packSource = readFileSync(
  join(process.cwd(), "components/admin/team-engagement/pack/PackExperience.tsx"),
  "utf8"
);
assert.ok(packSource.includes("TrainingTabLazy"));
assert.ok(packSource.includes('section === "training"'));

// 29. Management UI uploads to the private signed URL and persists the path on the module.
const managementUi = readFileSync(
  join(process.cwd(), "components/admin/team-engagement/training/TrainingManagementPanel.tsx"),
  "utf8"
);
assert.match(managementUi, /type="file"/);
assert.match(managementUi, /action: "prepare_upload"/);
assert.match(managementUi, /method: "PUT"/);
assert.match(managementUi, /videoStoragePath: draft\.videoStoragePath/);
assert.match(managementUi, /signed_upload_url/);
assert.match(managementUi, /Upload a training video before publishing this module/);
const trainingService = readFileSync(join(process.cwd(), "lib/training-lms/service.ts"), "utf8");
assert.match(trainingService, /patch\.status === "published" && !patch\.video_storage_path/);
const teamEngagementManagementUi = readFileSync(
  join(process.cwd(), "components/admin/team-engagement/TeamEngagementPanel.tsx"),
  "utf8"
);
assert.match(teamEngagementManagementUi, /dynamic\(/);
assert.match(teamEngagementManagementUi, /import\("@\/components\/admin\/team-engagement\/training\/TrainingManagementPanel"\)/);

console.log("test-training-lms: ok (29 areas)");
