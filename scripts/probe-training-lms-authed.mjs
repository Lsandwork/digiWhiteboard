#!/usr/bin/env node
import { readFile } from "node:fs/promises";

const storage = JSON.parse(
  await readFile(
    process.env.TRAINING_LMS_STORAGE_STATE ??
      "/cursor/stores/bc-cd5d9986-a421-42a0-9a6c-ade0d54a4453/media/team-engagement/prod-storage-state.json",
    "utf8"
  )
);
const cookie = storage.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
const base = process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ?? "https://fitdog.ruffops.com";

async function j(path, init) {
  const r = await fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers ?? {}), cookie } });
  const text = await r.text();
  return { status: r.status, snippet: text.slice(0, 200) };
}

const manage = await j("/api/admin/training-lms?view=manage");
const preview = await j("/api/admin/training-lms", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "management_preview_playback", moduleId: manage.snippet.match(/"id":"([^"]+)"/)?.[1] ?? "" })
});

console.log(JSON.stringify({ manage, preview }, null, 2));