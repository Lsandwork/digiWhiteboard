/**
 * Focused checks for the Brecken intelligence workspace view.
 * Fixture data only. Does not call production.
 * Usage: npx tsx scripts/test-brecken-intelligence-ui.ts
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import sharp from "sharp";
import { BRECKEN_FEEDBACK_KINDS } from "../lib/brecken/feedback";
import { MAX_VIDEO_CLIP_SECONDS } from "../lib/brecken/media-policy";
import type { BreckenAssessmentSummary } from "../lib/brecken/types";
import {
  activeConcerns,
  assessmentTimeline,
  outstandingFollowUps,
  proactiveSignalText,
  readRecordedOrchestration,
  recordedRecommendations,
  timelineLabel
} from "../components/brecken/intelligence-view";

const dogId = "3f52769a-5422-45f5-a3ee-927b3e413551";
const emergencyId = "11111111-1111-4111-8111-111111111111";
const earlierId = "22222222-2222-4222-8222-222222222222";

function assessment(patch: Partial<BreckenAssessmentSummary> & Pick<BreckenAssessmentSummary, "id" | "urgency" | "status">): BreckenAssessmentSummary {
  return {
    summary: "",
    observations: [],
    limitations: [],
    actions: [],
    followUp: "",
    concern: "",
    dogExternalId: dogId,
    dogName: "Fixture Dog",
    analysisMode: "text",
    createdAt: "2026-12-03T18:00:00.000Z",
    media: [],
    messages: [],
    ...patch
  };
}

function unitChecks() {
  assert.equal(MAX_VIDEO_CLIP_SECONDS, 15);
  assert.deepEqual([...BRECKEN_FEEDBACK_KINDS], ["helpful", "inaccurate", "missed_emergency", "clinical_concern", "other"]);
  const monitor = assessment({ id: earlierId, urgency: "monitor", status: "reviewed", summary: "Routine fixture.", concern: "Staff saw a calm dog." });
  const emergency = assessment({
    id: emergencyId,
    urgency: "emergency",
    status: "analyzed",
    summary: "Fixture emergency summary.",
    concern: "Fixture dog collapsed in the yard.",
    observations: ["Not moving."],
    limitations: ["No vital signs were measured."],
    actions: ["Contact a veterinarian now."],
    createdAt: "2026-12-03T19:00:00.000Z",
    messages: [{ id: "m1", authorType: "staff", content: "Started just now.", createdAt: "2026-12-03T19:00:01.000Z" }]
  });
  const reviewedUrgent = assessment({ id: "33333333-3333-4333-8333-333333333333", urgency: "urgent", status: "reviewed", actions: ["Already reviewed."] });
  assert.equal(activeConcerns([monitor, emergency, reviewedUrgent]).length, 2);
  assert.deepEqual(outstandingFollowUps([monitor, emergency, reviewedUrgent]).map((item) => item.id), [emergencyId]);
  assert.equal(recordedRecommendations([emergency])[0]?.action, "Contact a veterinarian now.");
  assert.equal(recordedRecommendations([monitor]).length, 0);
  const timeline = assessmentTimeline([emergency], [{
    id: "f1", assessmentId: emergencyId, kind: "missed_emergency", notes: "Fixture correction.", createdAt: "2026-12-03T20:00:00.000Z", verified: false
  }]);
  assert.deepEqual(timeline.map((entry) => entry.source), [
    "staff_observation", "ai_summary", "ai_observation", "limitation", "conversation", "recorded_feedback"
  ]);
  assert.equal(timeline.some((entry) => /%/.test(entry.text)), false);
  const verified = assessmentTimeline([], [{
    id: "f2", assessmentId: emergencyId, kind: "helpful", notes: "", createdAt: "2026-12-03T21:00:00.000Z", verified: true
  }]);
  const unverified = assessmentTimeline([], [{
    id: "f3", assessmentId: emergencyId, kind: "inaccurate", notes: "Correction.", createdAt: "2026-12-03T21:00:00.000Z", verified: false
  }]);
  assert.equal(timelineLabel(verified[0]), "Verified finding");
  assert.equal(timelineLabel(unverified[0]), "Recorded feedback");
  const recorded = readRecordedOrchestration({
    toolsUsed: ["retrieve_canine_memory", "not_a_real_tool", "propose_escalation"],
    memoryAppended: true,
    toolCalls: 3,
    inferenceAttempts: 2,
    knowledgeCount: 4,
    cancelled: false,
    proactive: [{
      kind: "monitor_trend",
      message:
        "Documented staff-verified feedback or staff-attributed notes suggest a similar concern for this Gingr animal.",
      requiresHumanGate: true
    }]
  });
  assert.deepEqual(recorded?.contextUsed, ["Canine memory", "Escalation gate"]);
  assert.equal(recorded?.memoryAppended, true);
  assert.equal(recorded?.cancelled, false);
  assert.equal(recorded?.proactive[0]?.recurringConcern, true);
  assert.equal("toolCalls" in (recorded ?? {}), false);
  assert.match(proactiveSignalText(recorded!.proactive[0]), /^Recorded recurring-concern signal\./);
  assert.match(proactiveSignalText(recorded!.proactive[0]), /Needs a person\. Not done\.$/);
  assert.equal(readRecordedOrchestration({}), null);
  assert.equal(readRecordedOrchestration({ toolsUsed: [] }), null);
  assert.equal(readRecordedOrchestration({ memoryAppended: false })?.memoryAppended, false);
  const updated = assessment({
    id: emergencyId,
    urgency: "monitor",
    status: "analyzed",
    orchestration: { memoryAppended: true }
  });
  const notUpdated = assessment({ id: earlierId, urgency: "monitor", status: "analyzed", orchestration: { memoryAppended: false } });
  const missing = assessment({ id: "33333333-3333-4333-8333-333333333333", urgency: "monitor", status: "analyzed" });
  assert.equal(assessmentTimeline([updated]).some((entry) => entry.source === "documented_outcome" && entry.text === "Canine memory was updated"), true);
  assert.equal(assessmentTimeline([notUpdated, missing]).some((entry) => entry.source === "documented_outcome"), false);
  console.log("Brecken intelligence view checks passed.");
}

const sizes = [[390, 844], [768, 1024], [1280, 900], [1440, 900]] as const;

async function browserChecks() {
  const outputDir = resolve("/opt/cursor/artifacts/brecken-intelligence");
  await mkdir(outputDir, { recursive: true });
  const photo = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#6d20ed" } }).png().toBuffer();
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `import { createRoot } from "react-dom/client";
        import { BreckenWorkspace } from "./components/brecken/BreckenWorkspace";
        createRoot(document.getElementById("fixture")).render(<BreckenWorkspace />);`
    },
    outdir: "/unused",
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    external: ["/assets/*"],
    plugins: [{
      name: "alias",
      setup(build) {
        build.onResolve({ filter: /^@\// }, async (args) => {
          const base = resolve(args.path.slice(2));
          for (const ext of [".ts", ".tsx", ".js", ".mjs", ".css", ""]) {
            try {
              await readFile(base + ext);
              return { path: base + ext };
            } catch { /* try the next extension */ }
          }
          return { errors: [{ text: `Cannot resolve ${args.path}` }] };
        });
      }
    }]
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"));
  const style = bundle.outputFiles.find((file) => file.path.endsWith(".css"));
  assert(script && style, "Workspace bundle did not emit script and css.");
  const emergency = assessment({
    id: emergencyId,
    urgency: "emergency",
    status: "analyzed",
    summary: "Fixture emergency summary.",
    concern: "Fixture dog collapsed in the yard.",
    observations: ["Lying still in the fixture photo."],
    limitations: ["No vital signs were measured."],
    actions: ["Contact a veterinarian now."],
    analysisMode: "image",
    canReview: true,
    createdAt: "2026-12-03T19:00:00.000Z",
    routeTier: "multimodal",
    orchestration: {
      route: { tier: "multimodal", reason: "image_bytes_require_multimodal" },
      toolsUsed: ["retrieve_canine_memory", "retrieve_ruffops_context"],
      memoryAppended: true,
      proactive: [{
        kind: "monitor_trend",
        message:
          "Documented staff-verified feedback or staff-attributed notes suggest a similar concern for this fixture dog.",
        requiresHumanGate: true
      }]
    },
    media: [{ id: "media-1", mimeType: "image/png", originalFilename: "fixture-dog.png", signedUrl: "/fixture-dog.png" }],
    messages: [
      { id: "m-staff", authorType: "staff", content: "Fixture observation for the conversation.", createdAt: "2026-12-03T19:00:01.000Z" },
      { id: "m-brecken", authorType: "brecken", content: "Synthetic follow-up response.", createdAt: "2026-12-03T19:01:00.000Z" }
    ]
  });
  const earlier = assessment({
    id: earlierId,
    urgency: "monitor",
    status: "reviewed",
    summary: "Earlier fixture assessment.",
    concern: "Fixture dog was walking normally.",
    observations: ["Walking in an earlier fixture photo."],
    limitations: ["A photo cannot show how the dog feels."],
    actions: ["Keep the usual routine."],
    analysisMode: "image",
    createdAt: "2026-12-01T16:00:00.000Z",
    media: [{ id: "media-2", mimeType: "image/png", originalFilename: "fixture-earlier.png", signedUrl: "/fixture-dog.png" }]
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (body: unknown, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "private, no-store" }).end(JSON.stringify(body));
    };
    if (url.pathname === "/fixture.js") return response.writeHead(200, { "Content-Type": "text/javascript" }).end(script.contents);
    if (url.pathname === "/fixture.css") return response.writeHead(200, { "Content-Type": "text/css" }).end(style.text);
    if (url.pathname === "/fixture-dog.png") return response.writeHead(200, { "Content-Type": "image/png" }).end(photo);
    if (url.pathname === "/api/brecken/assessments") return json({ assessments: [emergency, earlier], hasMore: false });
    if (url.pathname === `/api/brecken/assessments/${emergencyId}` || url.pathname === `/api/brecken/assessments/${earlierId}`) {
      return json(url.pathname.endsWith(emergencyId) ? emergency : earlier);
    }
    if (url.pathname === `/api/brecken/assessments/${emergencyId}/feedback` && request.method === "POST") {
      return json({ id: "44444444-4444-4444-8444-444444444444", feedback_kind: "helpful", verified: false, created_at: "2026-12-03T21:00:00.000Z" }, 201);
    }
    if (url.pathname === "/api/brecken/feedback/44444444-4444-4444-8444-444444444444/verify" && request.method === "POST") {
      return json({ error: "A second staff member must verify this feedback." }, 403);
    }
    if (url.pathname === "/api/brecken/dogs") {
      return json({ dogs: [{ id: dogId, name: "Fixture Dog", breed: "Fixture breed", gingrAnimalId: "fixture-gingr-1" }] });
    }
    if (url.pathname === `/api/brecken/dogs/${dogId}/photo`) return response.writeHead(200, { "Content-Type": "image/png" }).end(photo);
    if (url.pathname === `/api/brecken/dogs/${dogId}/intelligence`) {
      return json({
        profile: {
          opsDogId: dogId,
          dogName: "Fixture Dog",
          gingrAnimalId: "fixture-gingr-1",
          capabilities: {
            audioAnalysis: false,
            activityFeed: false,
            trainingHistory: false,
            usageCostMetrics: false,
            gingrLinkedIdentity: true,
            trackIncidentsAuthorized: true
          },
          memorySummaries: [{ id: "mem-1", entryKind: "observation_summary", content: "Fixture prior memory.", createdAt: "2026-12-02T12:00:00.000Z", provenanceSource: "brecken_assessment" }],
          priorAssessments: [],
          bodyChecks: [{ id: "b1", inspectedAt: "2026-12-02T17:00:00.000Z", severity: "needs_follow_up", followUpStatus: "required", notes: "Fixture nail note.", findings: ["Long nails"] }],
          incidents: [],
          feedbackHistory: []
        }
      });
    }
    if (url.pathname === "/api/brecken/knowledge" && url.searchParams.get("status") === "proposed") {
      return json({ error: "Your role cannot view knowledge proposals." }, 403);
    }
    if (url.pathname === "/api/brecken/knowledge") {
      return json({ knowledge: [{ id: "k1", slug: "fixture-guidance", version: 1, title: "Fixture approved guidance", body: "Approved fixture text for staff. Not a live policy.", status: "approved", proposed_by: "staff", created_at: "2026-12-01T00:00:00.000Z" }] });
    }
    if (url.pathname === "/api/brecken/models") {
      return json({ models: [{ id: "fixture-model", multimodal: true, video: true, tiers: ["standard", "multimodal"] }] });
    }
    if (url.pathname.startsWith("/assets/")) {
      try {
        const bytes = await readFile(resolve("public", "." + decodeURIComponent(url.pathname)));
        const ext = url.pathname.split(".").at(-1);
        const types: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" };
        return response.writeHead(200, { "Content-Type": types[ext ?? ""] || "application/octet-stream" }).end(bytes);
      } catch {
        return response.writeHead(404).end();
      }
    }
    return response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html>
      <html lang="en" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Brecken fixture</title><link rel="stylesheet" href="/fixture.css">
      <style>*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}:where(button,fieldset,legend){margin:0;border:0;background:transparent;font:inherit}</style>
      <p class="bk-fixture-banner">FIXTURE DATA — not live production. Synthetic dog only.</p>
      <div id="fixture"></div><script type="module" src="/fixture.js"></script></html>`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1, reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("navigation", { name: "Brecken intelligence" }).getByRole("button", { name: "Overview", exact: true }).click();
    await page.getByRole("alert").getByText(/emergency assessment/i).waitFor();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(scrollWidth <= width + 1, `Horizontal overflow at ${width}: ${scrollWidth}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: resolve(outputDir, "overview-1440.png"), animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: resolve(outputDir, "overview-390.png"), animations: "disabled" });
    await page.getByRole("alert").getByRole("button", { name: /fixture dog/i }).click();
    await page.getByRole("alert").getByText("Emergency. Contact a veterinarian now.").waitFor();
    await page.getByText("No confidence percentage is shown").waitFor();
    await page.getByText("Audio files are not accepted.").waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("alert").getByText("Emergency. Contact a veterinarian now.").evaluate((element) => element.scrollIntoView({ block: "start" }));
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    assert(scrollWidth <= 1281, `Result overflow at 1280: ${scrollWidth}`);
    await page.screenshot({ path: resolve(outputDir, "assessment-1280.png"), animations: "disabled" });
    await page.getByText("Route tier:").waitFor();
    await page.getByText("Authorized context this run used: Canine memory, RuffOps context.").waitFor();
    await page.getByText("Canine memory was updated for this assessment.").waitFor();
    await page.locator("#bk-result").getByText(/Recorded recurring-concern signal\./).waitFor();
    await page.locator("#bk-result").getByText("Needs a person. Not done.").waitFor();
    await page.getByRole("button", { name: "Record feedback", exact: true }).click();
    await page.getByRole("button", { name: "Verify feedback", exact: true }).click();
    await page.getByText("You cannot verify your own feedback.").waitFor();
    await page.getByRole("navigation", { name: "Brecken intelligence" }).getByRole("button", { name: "Dog profile", exact: true }).click();
    await page.getByRole("heading", { name: "Fixture Dog", exact: true }).waitFor();
    await page.getByText("Long nails").waitFor();
    await page.getByText("Activity feed is not available.").waitFor();
    await page.getByText("Staff observation").first().waitFor();
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.screenshot({ path: resolve(outputDir, "profile-768.png"), animations: "disabled" });
    await page.getByRole("navigation", { name: "Brecken workspace" }).getByRole("button", { name: "Compare", exact: true }).click();
    await page.getByRole("heading", { name: "Earlier fixture assessment.", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Fixture emergency summary.", exact: true }).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: resolve(outputDir, "compare-1440.png"), animations: "disabled" });
    await page.getByRole("navigation", { name: "Brecken intelligence" }).getByRole("button", { name: "Knowledge", exact: true }).click();
    await page.getByText("Fixture approved guidance").waitFor();
    await page.getByText("This sign-in cannot review knowledge proposals.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve", exact: true }).count(), 0);
    await page.getByText("No authorized API returns usage counts").waitFor();
    await page.screenshot({ path: resolve(outputDir, "knowledge-1440.png"), animations: "disabled" });
    assert.deepEqual(errors, []);
    await writeFile(resolve(outputDir, "checks.json"), JSON.stringify({
      data: "FIXTURE — not production",
      viewports: sizes,
      screenshots: ["overview-1440.png", "overview-390.png", "assessment-1280.png", "profile-768.png", "compare-1440.png", "knowledge-1440.png"]
    }, null, 2));
    console.log(`Fixture screenshots written to ${outputDir}.`);
  } finally {
    await browser.close();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
}

unitChecks();
void browserChecks();
