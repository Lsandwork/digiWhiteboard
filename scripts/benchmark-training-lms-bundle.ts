/**
 * JS-only esbuild estimate of the Team Engagement workspace entry.
 *
 * CSS imports are removed before bundling. This does not measure stylesheets,
 * and it is not a per-route network transfer size. Next production output can differ.
 *
 * The staff player and the management panel must stay behind dynamic import()
 * so neither module is in the static graph of an ordinary admin load.
 *
 * Run: npx tsx scripts/benchmark-training-lms-bundle.ts
 */
import assert from "node:assert/strict";
import { build, type BuildResult, type Plugin } from "esbuild";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = process.cwd();
const entry = "components/admin/team-engagement/TeamEngagementWorkspace.tsx";
const entryFile = join(root, entry);
const targetMaxInitialRegression = 0.05;

function stripCssImports(source: string): string {
  return source.replace(/^\s*import\s+["'][^"']+\.css["'];?\s*$/gm, "");
}

function loadTypeScript(path: string, mutate?: (source: string) => string) {
  let source = stripCssImports(readFileSync(path, "utf8"));
  if (mutate) source = mutate(source);
  const loader = path.endsWith(".tsx") || path.endsWith(".jsx") ? "tsx" : "ts";
  return { contents: source, loader: loader as "tsx" | "ts" };
}

const stripCssPlugin: Plugin = {
  name: "training-lms-js-only",
  setup(esbuild) {
    esbuild.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: "css-omitted" }));
    esbuild.onLoad({ filter: /.*/, namespace: "css-omitted" }, () => ({
      contents: "globalThis.__trainingLmsCssOmitted = true;",
      loader: "js"
    }));
    esbuild.onLoad({ filter: /\.[cm]?tsx?$/ }, ({ path }) => loadTypeScript(path));
  }
};

const withoutTrainingPlugin: Plugin = {
  name: "training-lms-baseline",
  setup(esbuild) {
    esbuild.onLoad({ filter: /[\\/]pack[\\/]PackExperience\.tsx$/ }, ({ path }) =>
      loadTypeScript(path, (source) => {
        const importText = 'import TrainingTabLazy from "@/components/admin/team-engagement/training/TrainingTabLazy";';
        const renderText = '{section === "training" ? <TrainingTabLazy /> : null}';
        assert.ok(source.includes(importText), "Training tab import was not found for the LMS-free baseline");
        assert.ok(source.includes(renderText), "Training tab render was not found for the LMS-free baseline");
        return source.replace(importText, "").replace(renderText, "null");
      })
    );
    esbuild.onLoad({ filter: /[\\/]TeamEngagementPanel\.tsx$/ }, ({ path }) =>
      loadTypeScript(path, (source) => {
        const dynamicPanel = /const TrainingManagementPanel = dynamic\([\s\S]*?\n\);/;
        assert.match(source, dynamicPanel, "Lazy training management import was not found for the LMS-free baseline");
        return source
          .replace('import dynamic from "next/dynamic";\n', "")
          .replace(dynamicPanel, "const TrainingManagementPanel = () => null;");
      })
    );
  }
};

async function buildWorkspace(plugins: Plugin[]): Promise<BuildResult> {
  return build({
    absWorkingDir: root,
    entryPoints: [entryFile],
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    write: false,
    metafile: true,
    outdir: join(tmpdir(), "training-lms-js-estimate"),
    resolveExtensions: [".tsx", ".ts", ".jsx", ".js"],
    jsx: "automatic",
    minify: true,
    ignoreAnnotations: true,
    external: ["react", "react-dom", "next/*", "next", "server-only"],
    tsconfigRaw: { compilerOptions: { baseUrl: root, paths: { "@/*": ["./*"] } } },
    plugins: [...plugins, stripCssPlugin],
    logOverride: {
      "ignored-bare-import": "error"
    }
  });
}

function outputMap(result: BuildResult) {
  const outputs = result.metafile!.outputs;
  return new Map(Object.keys(outputs).map((name) => [resolve(root, name), { name, output: outputs[name]! }]));
}

function entryOutput(result: BuildResult) {
  const found = [...outputMap(result).values()].find(({ output }) => output.entryPoint === entry);
  assert.ok(found, "Team Engagement entry output was not emitted");
  return found;
}

function staticClosure(result: BuildResult) {
  const outputs = outputMap(result);
  const visited = new Set<string>();
  const files = new Set<string>();
  function visit(outputPath: string) {
    if (visited.has(outputPath)) return;
    visited.add(outputPath);
    const found = outputs.get(outputPath);
    if (!found) return;
    for (const input of Object.keys(found.output.inputs)) files.add(input);
    for (const dependency of found.output.imports) {
      if (dependency.external || dependency.kind === "dynamic-import") continue;
      visit(resolve(root, dependency.path));
    }
  }
  visit(resolve(root, entryOutput(result).name));
  return { visited, files };
}

function initialJsBytes(result: BuildResult): number {
  const outputs = outputMap(result);
  let total = 0;
  for (const outputPath of staticClosure(result).visited) {
    const found = outputs.get(outputPath);
    if (!found || !found.name.endsWith(".js")) continue;
    total += found.output.bytes;
  }
  return total;
}

function bytesForInput(result: BuildResult, needle: string): number {
  return Object.values(result.metafile!.outputs)
    .filter((output) => Object.keys(output.inputs).some((input) => input.includes(needle)))
    .reduce((sum, output) => sum + output.bytes, 0);
}

function closureContains(result: BuildResult, needle: string): boolean {
  for (const input of staticClosure(result).files) {
    if (input.includes(needle)) return true;
  }
  return false;
}

async function main() {
  const candidate = await buildWorkspace([]);
  const baseline = await buildWorkspace([withoutTrainingPlugin]);
  const candidateInitialBytes = initialJsBytes(candidate);
  const baselineInitialBytes = initialJsBytes(baseline);
  const initialAddedBytes = candidateInitialBytes - baselineInitialBytes;
  const initialRegressionRatio = initialAddedBytes / Math.max(baselineInitialBytes, 1);
  const lazyStaffTrainingJsBytes = bytesForInput(candidate, "StaffTrainingDashboard.tsx");
  const lazyManagementJsBytes = bytesForInput(candidate, "TrainingManagementPanel.tsx");
  const managementInInitialGraph = closureContains(candidate, "TrainingManagementPanel.tsx");
  const staffDashboardInInitialGraph = closureContains(candidate, "StaffTrainingDashboard.tsx");
  const withinTarget =
    initialRegressionRatio <= targetMaxInitialRegression && !managementInInitialGraph && !staffDashboardInInitialGraph;

  console.log(
    JSON.stringify(
      {
        method: "js-only esbuild estimate of the same Team Engagement entry with and without LMS modules",
        estimate: "js-only",
        includesCss: false,
        measuresRouteTransfer: false,
        baselineInitialJsBytes: baselineInitialBytes,
        candidateInitialJsBytes: candidateInitialBytes,
        initialAddedJsBytes: initialAddedBytes,
        initialRegressionPercent: Number((initialRegressionRatio * 100).toFixed(2)),
        lazyStaffTrainingJsBytes,
        lazyManagementJsBytes,
        managementInInitialGraph,
        staffDashboardInInitialGraph,
        targetMaxInitialRegressionPercent: targetMaxInitialRegression * 100,
        withinTarget
      },
      null,
      2
    )
  );

  assert.equal(managementInInitialGraph, false, "Training management JS must stay out of the static initial admin graph");
  assert.equal(staffDashboardInInitialGraph, false, "Staff Training LMS player JS must stay out of the static initial admin graph");
  assert.ok(lazyManagementJsBytes > 0, "The management panel should be emitted as its own JS chunk");
  assert.ok(lazyStaffTrainingJsBytes > 0, "The staff Training LMS player should be emitted as its own JS chunk");
  assert.equal(closureContains(candidate, "training-lms.css"), false, "CSS must not be part of the JS estimate");
  assert.ok(
    initialRegressionRatio <= targetMaxInitialRegression,
    `Training LMS adds ${(initialRegressionRatio * 100).toFixed(2)}% to the measured initial JS`
  );
}

void main();
