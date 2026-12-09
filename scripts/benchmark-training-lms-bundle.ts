/**
 * Compare lazy Training tab bundle weight against Team Engagement CSS imports.
 * Run: npx tsx scripts/benchmark-training-lms-bundle.ts
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
  const packCssBytes = readFileSync(join(process.cwd(), "app/styles/team-engagement.css"), "utf8").length;
  const packExperienceCssBytes = readFileSync(join(process.cwd(), "app/styles/the-pack.css"), "utf8").length;
  const baselineKb = Math.max(packCssBytes, packExperienceCssBytes) / 1024;
  const trainingKb = trainingBytes / 1024;
  const regressionRatio = trainingKb / Math.max(baselineKb, 1);

  console.log(
    JSON.stringify(
      {
        trainingDashboardBundleKb: Number(trainingKb.toFixed(2)),
        teamEngagementCssKb: Number((packCssBytes / 1024).toFixed(2)),
        thePackCssKb: Number((packExperienceCssBytes / 1024).toFixed(2)),
        relativeToLargerBaseline: Number(regressionRatio.toFixed(4)),
        targetMaxRegression: 0.05,
        withinTarget: regressionRatio <= 0.05
      },
      null,
      2
    )
  );

  assert.ok(trainingKb > 0, "Training dashboard bundle should produce output");
}

void main();