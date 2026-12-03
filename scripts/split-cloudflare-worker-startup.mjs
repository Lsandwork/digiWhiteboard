/**
 * Keep the OpenNext server out of Worker startup.
 *
 * OpenNext already dynamic-imports `.open-next/server-functions/default/handler.mjs`
 * from inside `fetch`. Wrangler then follows that import and emits one script.
 * The production script is about 32 MiB, and Cloudflare parses the whole entry
 * before the handler runs. Startup on that script measures 494–862 ms against
 * a 1 second limit, so preview and version upload intermittently fail with
 * error 10021.
 *
 * This step bundles the small entry (Sentry, the Durable Object, middleware)
 * and leaves the server handler as its own module, loaded on the first request.
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const root = process.cwd();
const outDir = path.join(root, ".open-next", "startup");
const handlerSource = path.join(root, ".open-next", "server-functions", "default", "handler.mjs");
const entryOut = path.join(outDir, "index.js");
const handlerOut = path.join(outDir, "handler.mjs");
const handlerConfig = path.join(outDir, "handler-bundle.jsonc");
const handlerBundleDir = path.join(outDir, "handler-bundle");
// 5 MiB is still several times under the script that sits on the 1s startup line.
const MAX_ENTRY_BYTES = 5 * 1024 * 1024;

await mkdir(outDir, { recursive: true });

// OpenNext's handler calls Node require(). Wrangler rewrites those when it
// bundles the worker. Do that rewrite into a sibling module so the startup
// entry does not parse the server, and the server still runs on Workers.
await writeFile(
  handlerConfig,
  JSON.stringify({
    // Keep the production Worker name. Workers Builds treats a different name
// in this dry-run as a config mismatch and tries to open a rename PR.
name: "digiwhiteboard",
    main: handlerSource,
    compatibility_date: "2026-11-28",
    compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"],
    build: { command: "true" },
    upload_source_maps: false,
    workers_dev: false
  })
);
const bundled = spawnSync(
  path.join(root, "node_modules", ".bin", "wrangler"),
  ["deploy", "--dry-run", "--outdir", handlerBundleDir, "--minify", "--config", handlerConfig],
  { cwd: root, stdio: "inherit" }
);
if (bundled.status !== 0) {
  process.exit(bundled.status ?? 1);
}
const bundledHandler = path.join(handlerBundleDir, "handler.js");
await writeFile(handlerOut, await readFile(bundledHandler));
await rm(handlerBundleDir, { recursive: true, force: true });
await rm(handlerConfig, { force: true });

await esbuild.build({
  absWorkingDir: root,
  entryPoints: ["custom-worker.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2024",
  conditions: ["workerd", "worker", "browser"],
  outfile: entryOut,
  minify: true,
  legalComments: "none",
  sourcemap: false,
  define: {
    "process.env.NODE_ENV": '"production"'
  },
  plugins: [
    {
      name: "external-worker-modules",
      setup(build) {
        build.onResolve({ filter: /server-functions\/default\/handler\.mjs$/ }, () => ({
          path: "./handler.mjs",
          external: true
        }));
        build.onResolve({ filter: /^(?:cloudflare:|node:)/ }, (args) => ({
          path: args.path,
          external: true
        }));
      }
    }
  ]
});

const entry = await readFile(entryOut, "utf8");
const entrySize = (await stat(entryOut)).size;
const handlerSize = (await stat(handlerOut)).size;
const problems = [];
if (!entry.includes('import("./handler.mjs")') && !entry.includes("import('./handler.mjs')")) {
  problems.push("entry does not dynamic-import ./handler.mjs");
}
if (entry.includes("createMainHandler")) {
  problems.push("OpenNext server initializer was inlined into the startup entry");
}
if (!entry.includes("FitdogBrowserBudget")) {
  problems.push("FitdogBrowserBudget is not exported from the startup entry");
}
// Minify renames the imported scrub helpers. The hook names are object keys and stay.
if (!entry.includes("beforeSend") || !entry.includes("beforeBreadcrumb") || !entry.includes("userInfo:!1")) {
  problems.push("Sentry scrub hooks or privacy dataCollection flags are missing from the startup entry");
}
if (entrySize > MAX_ENTRY_BYTES) {
  problems.push(`startup entry is ${entrySize} bytes, over the ${MAX_ENTRY_BYTES} byte guard`);
}
if (handlerSize < 1024 * 1024) {
  problems.push("server handler bundle is unexpectedly small");
}
const handlerText = await readFile(handlerOut, "utf8");
if (handlerText.includes('require("fs")') || handlerText.includes('require("path")')) {
  problems.push("server handler still calls Node require() directly");
}
if (!/as handler[};]/.test(handlerText)) {
  problems.push("bundled server handler does not export handler");
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

console.log(
  `Cloudflare startup split: entry ${(entrySize / 1024).toFixed(1)} KiB, server handler ${(handlerSize / 1024).toFixed(1)} KiB`
);
