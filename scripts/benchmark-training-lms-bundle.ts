/**
 * Compare lazy Training tab JS bundle against the Pack participation panel (same
 * Team Engagement surface family). Both are esbuild browser bundles with CSS
 * imported as text — apples-to-apples for regression detection.
 *
 * Run: npx tsx scripts/benchmark-training-lms-bundle.ts
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { join } from "node:path";

/** Training lazy chunk should stay a modest fraction of the existing Pack tab JS. */
const TARGET_MAX_RELATIVE_TO_PACK_PARTICIPATION = 0.25;

/** Hard ceiling so a tiny baseline cannot hide runaway growth (KB). */
const TARGET_MAX_TRAINING_BUNDLE_KB = 18;

async function bundleEntry(entry: string) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    loader: { ".css": "text" },
    external: ["react", "react-dom", "next/*"]
  });
  return result.outputFiles.reduce((sum, file) => sum + file.text.length, 0);
}

async function main() {
  const trainingBytes = await bundleEntry(
    join(process.cwd(), "components/admin/team-engagement/training/StaffTrainingDashboard.tsx")
  );
  const packParticipationBytes = await bundleEntry(
    join(process.cwd(), "components/admin/team-engagement/TeamEngagementParticipationPanel.tsx")
  );

  const trainingKb = trainingBytes / 1024;
  const packParticipationKb = packParticipationBytes / 1024;
  const relativeToPackParticipation = trainingKb / Math.max(packParticipationKb, 1);

  const withinRelativeTarget = relativeToPackParticipation <= TARGET_MAX_RELATIVE_TO_PACK_PARTICIPATION;
  const withinAbsoluteCap = trainingKb <= TARGET_MAX_TRAINING_BUNDLE_KB;
  const withinTarget = withinRelativeTarget && withinAbsoluteCap;

  console.log(
    JSON.stringify(
      {
        methodology: "esbuild browser bundle (JS+inlined CSS text) vs Pack participation panel",
        trainingDashboardBundleKb: Number(trainingKb.toFixed(2)),
        packParticipationBaselineKb: Number(packParticipationKb.toFixed(2)),
        relativeToPackParticipation: Number(relativeToPackParticipation.toFixed(4)),
        targetMaxRelativeToPackParticipation: TARGET_MAX_RELATIVE_TO_PACK_PARTICIPATION,
        targetMaxTrainingBundleKb: TARGET_MAX_TRAINING_BUNDLE_KB,
        withinTarget
      },
      null,
      2
    )
  );

  assert.ok(trainingKb > 0, "Training dashboard bundle should produce output");
  assert.ok(
    withinTarget,
    `Training bundle regression: ${trainingKb.toFixed(2)} KB, ratio ${relativeToPackParticipation.toFixed(3)} (max ${TARGET_MAX_RELATIVE_TO_PACK_PARTICIPATION}× Pack participation, max ${TARGET_MAX_TRAINING_BUNDLE_KB} KB)`
  );
}

void main();