import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [action, expectedDeployment, targetVersion, ...extra] = process.argv.slice(2);
const isId = (value) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value ?? "");
if (!["attach", "promote", "rollback"].includes(action) || !isId(expectedDeployment) || !isId(targetVersion) || extra.length) {
  throw new Error("Use cloudflare:traffic:production -- <attach|promote|rollback> <expected-deployment-id> <target-version-id>.");
}

const lock = join(tmpdir(), "ruffops-digiwhiteboard-production-traffic");
try {
  mkdirSync(lock, { mode: 0o700 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  throw new Error(`Another RuffOps production traffic operation owns ${lock}. Check its owner before retrying.`);
}

const wrangler = (...args) => execFileSync(
  "./node_modules/.bin/wrangler", [...args, "--env="], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
);
const status = () => JSON.parse(wrangler("deployments", "status", "--json"));

try {
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, action, startedAt: new Date().toISOString() }));

  let commit;
  if (action !== "rollback") {
    execFileSync(process.execPath, ["scripts/check-cloudflare-production-source.mjs"], { stdio: "inherit" });
    commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const version = JSON.parse(wrangler("versions", "view", targetVersion, "--json"));
    if (version.annotations?.["workers/tag"] !== commit) throw new Error("The target Worker version is not tagged with the verified canonical commit.");
  }

  const before = status();
  if (before.id !== expectedDeployment) throw new Error("The production deployment changed after review. Review its status before starting another operation.");
  const active = before.versions.find((item) => item.percentage === 100)?.version_id;
  if (action === "attach") {
    if (!active || active === targetVersion) throw new Error("Expected a different Worker version serving all normal traffic.");
    process.stdout.write(wrangler("versions", "deploy", `${active}@100%`, `${targetVersion}@0%`, "--yes", "--message", `Validate RuffOps main ${commit} at zero traffic`));
  } else if (action === "promote") {
    if (before.versions.length !== 2 || !before.versions.some((item) => item.version_id === targetVersion && item.percentage === 0)) {
      throw new Error("The target must be the reviewed 0% candidate in the expected production deployment.");
    }
    process.stdout.write(wrangler("versions", "deploy", `${targetVersion}@100%`, "--yes", "--message", `Promote validated RuffOps main ${commit}`));
  } else {
    process.stdout.write(wrangler("rollback", targetVersion, "--yes", "--message", `Restore reviewed RuffOps version from ${expectedDeployment}`));
  }

  const after = status();
  const actual = new Map(after.versions.map((item) => [item.version_id, item.percentage]));
  const traffic = action === "attach" ? 0 : 100;
  const intactActive = action !== "attach" || actual.get(active) === 100;
  if (actual.size !== (action === "attach" ? 2 : 1) || actual.get(targetVersion) !== traffic || !intactActive) {
    throw new Error("The production deployment no longer matches the requested result. Reconcile the deployment history before retrying.");
  }
  console.log(JSON.stringify({ action, commit, previousDeployment: expectedDeployment, deployment: after.id, version: targetVersion, traffic }));
} finally {
  rmSync(lock, { recursive: true, force: true });
}
