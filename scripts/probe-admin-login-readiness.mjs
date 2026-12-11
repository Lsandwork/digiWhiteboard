#!/usr/bin/env node
/**
 * Pre-flight admin auth on production vs Workers preview (no credentials).
 */
const preview =
  process.env.TRAINING_LMS_ACCEPTANCE_BASE_URL ??
  process.env.WORKERS_PREVIEW_URL ??
  "https://c8f26b98-digiwhiteboard.lsand-work.workers.dev";
const prod = process.env.TRAINING_LMS_PROD_BASE_URL ?? "https://fitdog.ruffops.com";

async function probe(label, base) {
  const readiness = await fetch(`${base}/api/admin/login/readiness`, { cache: "no-store" });
  const readinessText = await readiness.text();
  const readinessBody = (() => {
    try {
      return JSON.parse(readinessText);
    } catch {
      return { raw: readinessText };
    }
  })();
  const bogus = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "notauser_probe", password: "wrong_probe_password" })
  });
  const bogusText = await bogus.text();
  const bogusBody = (() => {
    try {
      return JSON.parse(bogusText);
    } catch {
      return { raw: bogusText };
    }
  })();
  return {
    label,
    base,
    readinessStatus: readiness.status,
    readinessBody,
    bogusStatus: bogus.status,
    bogusBody
  };
}

const out = {
  at: new Date().toISOString(),
  preview: await probe("preview", preview),
  production: await probe("production", prod)
};
console.log(JSON.stringify(out, null, 2));

const previewReady = out.preview.readinessBody?.loginReady === true;
const previewBogus401 = out.preview.bogusStatus === 401;
const pass = previewReady && previewBogus401;
if (!pass) {
  console.error(
    "probe-admin-login-readiness: FAIL",
    JSON.stringify({
      previewReady,
      previewBogus401,
      readinessStatus: out.preview.readinessStatus,
      bogusStatus: out.preview.bogusStatus
    })
  );
}
process.exit(pass ? 0 : 2);