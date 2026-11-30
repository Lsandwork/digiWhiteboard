import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

const branch = git("branch", "--show-current");
if ((branch && branch !== "main") || git("status", "--porcelain")) {
  throw new Error("Prepare production releases from a clean checkout of main.");
}

const local = git("rev-parse", "HEAD");
const [remote] = git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(/\s+/);
if (local !== remote) {
  throw new Error("Update local main to match origin/main before preparing a production release.");
}

const uploadRepair = "e20c366c74af244aa9a1bec1f6416c2f63524850";
try {
  git("merge-base", "--is-ancestor", uploadRepair, local);
} catch {
  throw new Error("This checkout is missing the CAST-TV production upload repair.");
}
