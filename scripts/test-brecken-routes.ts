import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from "../lib/admin/session";
import { GET as getDogPhoto } from "../app/api/brecken/dogs/[dogId]/photo/route";
import { GET as getDogIntelligence } from "../app/api/brecken/dogs/[dogId]/intelligence/route";
import { GET as getDogs } from "../app/api/brecken/dogs/route";
import { POST as analyze } from "../app/api/brecken/analyze/route";
import { GET as getHistory } from "../app/api/brecken/assessments/route";
import { GET as getAssessment } from "../app/api/brecken/assessments/[id]/route";
import { POST as review } from "../app/api/brecken/assessments/[id]/review/route";
import { POST as followUp } from "../app/api/brecken/assessments/[id]/messages/route";
import { POST as feedback } from "../app/api/brecken/assessments/[id]/feedback/route";
import { POST as verifyFeedback } from "../app/api/brecken/feedback/[id]/verify/route";
import { GET as getKnowledge, POST as proposeKnowledge } from "../app/api/brecken/knowledge/route";
import { POST as reviewKnowledge } from "../app/api/brecken/knowledge/[id]/review/route";
import { GET as getModels } from "../app/api/brecken/models/route";
import { MAX_BRECKEN_REQUEST_BYTES } from "../lib/brecken/media-policy";

const root = "https://ruffops.test";
const dog = { id: randomUUID(), name: "Example Terrier", breed: "Terrier", gingr_animal_id: "11773" };
const actor = randomUUID();
const otherActor = randomUUID();
const privateObjects = new Set<string>();
type Row = Record<string, unknown>;
const adminUsers: Row[] = [
  { id: actor, email: "staff@ruffops.test", status: "active", role: "owner_admin" },
  { id: otherActor, email: "staff@ruffops.test", status: "active", role: "owner_admin" }
];
const tables = new Map<string, Row[]>();
const storageSignDurations: unknown[] = [];
const jpeg = readFileSync("public/assets/brecken/brecken-original.jpg");
const modelCalls: string[] = [];
const providerVideoOperations: string[] = [];
const fixtureVideoId = "files/brecken-test-video";
let onModelCall: () => Promise<string> = async () => JSON.stringify({ summary: "Fixture response", urgency: "monitor" });

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

function fixtureRequest(
  path: string,
  init: RequestInit = {},
  account: string | null = actor,
  role = "owner_admin",
  identity?: { email?: string; adminUserId?: string | null; isDemo?: boolean }
) {
  const headers = new Headers(init.headers);
  if (account) {
    const email = identity?.email ?? "staff@ruffops.test";
    const adminUserId = identity && "adminUserId" in identity ? identity.adminUserId || undefined : account;
    const token = createAdminSessionToken({ email, adminUserId, role, isDemo: identity?.isDemo });
    headers.set("cookie", `${ADMIN_SESSION_COOKIE}=${token}`);
  }
  return new Request(root + path, { ...init, headers });
}

function formRequest(submissionId: string, file?: File, concern = "Synthetic observation for a local test.") {
  const form = new FormData();
  form.set("submissionId", submissionId);
  form.set("concern", concern);
  form.set("dogExternalId", dog.id);
  form.set("dogName", "Tampered client name");
  form.set("assessmentType", "behavior");
  form.set("focusAreas", '["behavior"]');
  if (file) form.set("media", file);
  return fixtureRequest("/api/brecken/analyze", { method: "POST", body: form });
}

function textAssessment(
  account: string,
  identity?: { email?: string; adminUserId?: string | null; isDemo?: boolean },
  role = "owner_admin",
  file?: File
) {
  const form = new FormData();
  form.set("submissionId", randomUUID());
  form.set("concern", "Synthetic observation for a local test.");
  form.set("dogExternalId", dog.id);
  form.set("assessmentType", "observational");
  form.set("focusAreas", "[]");
  if (file) form.set("media", file);
  return fixtureRequest("/api/brecken/analyze", { method: "POST", body: form }, account, role, identity);
}

function rows(table: string) {
  if (!tables.has(table)) tables.set(table, []);
  return tables.get(table)!;
}

function ilikeMatch(value: string, pattern: string) {
  const marked = pattern.replace(/\\([\\%_*])/g, (_, char: string) => (
    char === "%" ? "\u0000" : char === "_" ? "\u0001" : char === "*" ? "\u0002" : "\u0003"
  ));
  const expression = marked
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("%", ".*")
    .replaceAll("_", ".")
    .replaceAll("\u0000", "%")
    .replaceAll("\u0001", "_")
    .replaceAll("\u0002", "\\*")
    .replaceAll("\u0003", "\\\\");
  return new RegExp(`^${expression}$`, "i").test(value);
}

function matches(record: Row, filters: URLSearchParams) {
  for (const [column, filter] of filters) {
    if (column === "select" || column === "order" || column === "limit" || column === "offset") continue;
    if (filter.startsWith("eq.") && String(record[column]) !== filter.slice(3)) return false;
    if (filter.startsWith("ilike.") && !ilikeMatch(String(record[column] ?? ""), filter.slice(6))) return false;
    if (filter.startsWith("in.(") && !filter.slice(4, -1).split(",").includes(String(record[column]))) return false;
  }
  return true;
}

function fallbackFetch(): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === "object" && input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    if (url.hostname === "generativelanguage.googleapis.com") {
      const video = { name: fixtureVideoId, uri: `https://generativelanguage.googleapis.com/v1beta/${fixtureVideoId}`, mimeType: "video/mp4", state: "ACTIVE" };
      if (url.pathname === "/upload/v1beta/files") {
        assert.equal(method, "POST");
        assert.ok(init?.body instanceof Blob);
        const body = Buffer.from(await init.body.arrayBuffer());
        assert.ok(body.includes(Buffer.from("Content-Type: video/mp4")));
        assert.ok(body.includes(Buffer.from("ftyp")));
        providerVideoOperations.push("upload");
        return json({ file: video });
      }
      if (url.pathname === `/v1beta/${fixtureVideoId}`) {
        providerVideoOperations.push(method === "DELETE" ? "delete" : "inspect");
        return json(video);
      }
      assert.match(url.pathname, /:generateContent$/);
      modelCalls.push(String(init?.body));
      const content = await onModelCall();
      return json({ candidates: [{ content: { parts: [{ text: content }], role: "model" } }] });
    }
    if (url.hostname === "fitdog.gingrapp.com") {
      assert.equal(url.pathname, "/api/v1/animals");
      return json({ data: [{ id: dog.gingr_animal_id, photo_url: "https://cdn.gingrapp.com/scoped-fixture.jpg" }] });
    }
    if (url.hostname === "cdn.gingrapp.com") {
      assert.equal(init?.cache, "no-store");
      return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg" } });
    }
    assert.equal(url.hostname, "supabase.ruffops.test", "no external fixture calls");
    if (url.pathname === "/rest/v1/admin_users") {
      const selected = adminUsers.filter((row) => matches(row, url.searchParams));
      const limit = Number(url.searchParams.get("limit") ?? selected.length);
      const page = selected.slice(0, Number.isFinite(limit) ? limit : selected.length);
      const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
      if (single) {
        if (page.length !== 1) {
          return json({ code: "PGRST116", message: "Cannot coerce the result to a single JSON object" }, { status: 406 });
        }
        return json(page[0]);
      }
      return json(page);
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const path = url.pathname.slice("/storage/v1/object/".length);
      if (path.startsWith("sign/")) {
        const request = JSON.parse(String(init?.body));
        storageSignDurations.push(request.expiresIn);
        if (Array.isArray(request.paths)) return json(request.paths.map((item: string) => ({ path: item, signedURL: `/object/sign/${item}?fixture=1` })));
        return json({ signedURL: `/object/${path}?fixture=1` });
      }
      if (method === "DELETE") {
        const { prefixes } = JSON.parse(String(init?.body));
        for (const prefix of prefixes) privateObjects.delete(`brecken-assessments/${prefix}`);
        return json([]);
      }
      assert.equal(method, "POST");
      assert.match(new Headers(init?.headers).get("content-type") ?? "", /^(image\/jpeg|video\/mp4)$/);
      privateObjects.add(path);
      return json({ Id: randomUUID(), Key: path });
    }
    assert.ok(url.pathname.startsWith("/rest/v1/"));
    const table = url.pathname.split("/").at(-1)!;
    if (table === "ops_dogs") return json(matches(dog, url.searchParams) ? [dog] : []);
    const extraTables = new Set(["body_check_reports", "track_incidents", "admin_users"]);
    if (!table.startsWith("brecken_") && !extraTables.has(table)) return json([]);

    const tableRows = rows(table);
    const selected = tableRows.filter((row) => matches(row, url.searchParams));
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    if (method === "POST") {
      const body = JSON.parse(String(init?.body));
      const records: Row[] = [body].flat().map((row) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...row }));
      if (table === "brecken_assessments" && records.some((record) => tableRows.some((prior) => prior.created_by_user_id === record.created_by_user_id && prior.request_fingerprint === record.request_fingerprint))) {
        return json({ code: "23505", message: "duplicate key" }, { status: 409 });
      }
      tableRows.push(...records);
      return json(single ? records[0] : records);
    }
    if (method === "PATCH") {
      selected.forEach((row) => Object.assign(row, JSON.parse(String(init?.body))));
    }
    if (method === "DELETE") {
      for (const row of selected) tableRows.splice(tableRows.indexOf(row), 1);
      for (const details of tables.values()) {
        for (const row of [...details]) if (selected.some((assessment) => row.assessment_id === assessment.id)) details.splice(details.indexOf(row), 1);
      }
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? selected.length);
    return json(single ? selected[0] : selected.slice(offset, offset + limit));
  };
}

async function main() {
  const resetFetch = fetch;
  const env = {
    ADMIN_SESSION_SECRET: "local-brecken-fixture-signing-key",
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.ruffops.test",
    SUPABASE_SERVICE_ROLE_KEY: "local-fixture-only",
    GEMINI_API_KEY: "local-fixture-only",
    GINGR_API_KEY: "local-fixture-only",
    GINGR_SUBDOMAIN: "fitdog",
    GINGR_FETCH_ANIMAL_PHOTOS: "true"
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  globalThis.fetch = fallbackFetch();

  try {
    assert.equal((await getDogs(fixtureRequest("/api/brecken/dogs?q=Example", {}, null))).status, 401);
    assert.equal((await getDogs(fixtureRequest("/api/brecken/dogs?q=Example", {}, otherActor, "marketing"))).status, 403);
    const directory = await getDogs(fixtureRequest("/api/brecken/dogs?q=Example"));
    assert.equal(directory.status, 200, await directory.clone().text());
    const directoryBody = await directory.json();
    assert.equal(directoryBody.dogs[0].id, dog.id);
    assert.equal(directoryBody.dogs[0].gingrAnimalId, dog.gingr_animal_id);
    rows("body_check_reports").push({
      id: randomUUID(),
      gingr_animal_id: dog.gingr_animal_id,
      inspected_at: "2026-12-01T12:00:00.000Z",
      severity: "minor",
      follow_up_status: "none",
      notes: "Fixture note",
      ears: [],
      nails: [],
      body_grooming: [],
      body_physical: [{ label: "Clean coat" }]
    });
    rows("brecken_canine_memory").push({
      id: randomUUID(),
      gingr_animal_id: dog.gingr_animal_id,
      org_scope: "ruffops",
      entry_kind: "observation_summary",
      content: "Fixture memory line.",
      provenance: { source: "brecken_assessment" },
      created_at: "2026-12-01T10:00:00.000Z"
    });
    const intelParams = { params: Promise.resolve({ dogId: dog.id }) };
    const intel = await getDogIntelligence(fixtureRequest(`/api/brecken/dogs/${dog.id}/intelligence`), intelParams);
    assert.equal(intel.status, 200, await intel.clone().text());
    const intelBody = await intel.json();
    assert.equal(intelBody.profile.gingrAnimalId, dog.gingr_animal_id);
    assert.equal(intelBody.profile.bodyChecks.length, 1);
    assert.equal(intelBody.profile.memorySummaries.length, 1);
    assert.equal(intelBody.profile.capabilities.audioAnalysis, false);
    const photoParams = { params: Promise.resolve({ dogId: dog.id }) };
    assert.equal((await getDogPhoto(fixtureRequest("/api/brecken/dogs/dog/photo", {}, otherActor, "marketing"), photoParams)).status, 403);
    const imported = await getDogPhoto(fixtureRequest("/api/brecken/dogs/dog/photo"), photoParams);
    assert.equal(imported.status, 200, imported.status !== 200 ? await imported.clone().text() : "");
    assert.equal(imported.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await imported.arrayBuffer()), jpeg);

    const tooLarge = await analyze(fixtureRequest("/api/brecken/analyze", {
      method: "POST", body: new FormData(),
      headers: { "content-type": "multipart/form-data; boundary=test", "content-length": String(MAX_BRECKEN_REQUEST_BYTES + 1) }
    }));
    assert.equal(tooLarge.status, 413);
    const invalid = await analyze(formRequest(randomUUID(), new File(["not an image"], "invalid.jpg", { type: "image/jpeg" })));
    assert.equal(invalid.status, 400);
    assert.equal(rows("brecken_assessments").length, 0);

    let releaseModel!: () => void;
    let modelCalled!: () => void;
    const modelStarted = new Promise<void>((resolve) => { modelCalled = resolve; });
    const modelWait = new Promise<void>((resolve) => { releaseModel = resolve; });
    onModelCall = async () => { modelCalled(); await modelWait; return JSON.stringify({ summary: "Fixture photo result", urgency: "monitor" }); };
    const key = randomUUID();
    const file = new File([jpeg], "fixture.jpg", { type: "image/jpeg" });
    const inProgress = analyze(formRequest(key, file));
    await Promise.race([modelStarted, inProgress.then(async (response) => {
      throw new Error(`First submission failed before inference: ${response.status} ${await response.clone().text()}`);
    })]);
    assert.equal((await analyze(formRequest(key, file))).status, 409);
    releaseModel();
    const creation = await inProgress;
    assert.equal(creation.status, 201, await creation.clone().text());
    const saved = await creation.json();
    assert.equal(saved.dogName, dog.name);
    assert.equal(saved.assessmentType, "behavior");
    assert.deepEqual(saved.focusAreas, ["behavior"]);
    assert.equal(saved.media[0].mimeType, "image/jpeg");
    assert.equal(saved.canReview, true);
    assert.match(saved.media[0].signedUrl, /fixture=1/);
    assert.equal(storageSignDurations[0], 300);
    assert.equal(privateObjects.size, 1);
    const savedRow = rows("brecken_assessments").find((row) => row.id === saved.id);
    assert.equal(savedRow?.route_tier, "multimodal");
    assert.equal(typeof savedRow?.orchestration, "object");
    assert.ok(rows("brecken_canine_memory").some((row) => row.assessment_id === saved.id));
    assert.equal((await analyze(formRequest(key, file))).status, 200);
    assert.equal(modelCalls.length, 1, "same submission did not make another provider request");

    assert.equal((await getModels(fixtureRequest("/api/brecken/models", {}, null))).status, 401);
    assert.equal((await getKnowledge(fixtureRequest("/api/brecken/knowledge", {}, null))).status, 401);
    const models = await getModels(fixtureRequest("/api/brecken/models"));
    assert.equal(models.status, 200, await models.clone().text());
    assert.ok((await models.json()).models.length >= 2);
    assert.equal((await getKnowledge(fixtureRequest("/api/brecken/knowledge"))).status, 200);
    const proposed = await proposeKnowledge(fixtureRequest("/api/brecken/knowledge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: "limp-observe", title: "Limp observation notes", body: "Document gait changes with time of day." })
    }));
    assert.equal(proposed.status, 201, await proposed.clone().text());
    const proposedBody = await proposed.json();
    assert.equal(rows("brecken_knowledge_versions")[0]?.status, "proposed");
    assert.equal((await getKnowledge(fixtureRequest("/api/brecken/knowledge?status=proposed"))).status, 200);
    const knowledgeReview = await reviewKnowledge(fixtureRequest(`/api/brecken/knowledge/${proposedBody.id}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "approved" })
    }), { params: Promise.resolve({ id: proposedBody.id }) });
    assert.equal(knowledgeReview.status, 200, await knowledgeReview.clone().text());
    assert.equal(rows("brecken_knowledge_versions").find((row) => row.id === proposedBody.id)?.status, "approved");
    const feedbackWrite = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "helpful", notes: "Useful for staff follow-up." })
    };
    assert.equal((await feedback(fixtureRequest(`/api/brecken/assessments/${saved.id}/feedback`, feedbackWrite, null), { params: Promise.resolve({ id: saved.id }) })).status, 401);
    assert.equal((await feedback(fixtureRequest(`/api/brecken/assessments/${saved.id}/feedback`, feedbackWrite, otherActor), { params: Promise.resolve({ id: saved.id }) })).status, 404);
    const feedbackOk = await feedback(fixtureRequest(`/api/brecken/assessments/${saved.id}/feedback`, feedbackWrite), { params: Promise.resolve({ id: saved.id }) });
    assert.equal(feedbackOk.status, 201, await feedbackOk.clone().text());
    const feedbackBody = await feedbackOk.json();
    assert.equal(feedbackBody.verified, false);
    assert.equal((await verifyFeedback(fixtureRequest(`/api/brecken/feedback/${feedbackBody.id}/verify`, { method: "POST" }, actor), { params: Promise.resolve({ id: feedbackBody.id }) })).status, 403);
    const verified = await verifyFeedback(fixtureRequest(`/api/brecken/feedback/${feedbackBody.id}/verify`, { method: "POST" }, otherActor), { params: Promise.resolve({ id: feedbackBody.id }) });
    assert.equal(verified.status, 200, await verified.clone().text());
    assert.equal((await verified.json()).verified, true);

    const assessmentParams = { params: Promise.resolve({ id: saved.id }) };
    const path = `/api/brecken/assessments/${saved.id}`;
    assert.equal((await getAssessment(fixtureRequest(path, {}, otherActor), assessmentParams)).status, 404);
    const follow = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "Describe what was reported." }) };
    assert.equal((await followUp(fixtureRequest(path + "/messages", follow, otherActor), assessmentParams)).status, 404);
    assert.equal((await getAssessment(fixtureRequest(path), assessmentParams)).status, 200);
    onModelCall = async () => JSON.stringify({ summary: "Fixture follow-up result", urgency: "monitor" });
    assert.equal((await followUp(fixtureRequest(path + "/messages", follow), assessmentParams)).status, 200);
    const reopened = await (await getAssessment(fixtureRequest(path), assessmentParams)).json();
    assert.equal(reopened.messages.at(-1).content, "Fixture follow-up result");

    const reviewWrite = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes: "Verified context against the synthetic record." }) };
    assert.equal((await review(fixtureRequest(path + "/review", reviewWrite, otherActor), assessmentParams)).status, 404);
    assert.equal((await review(fixtureRequest(path + "/review", reviewWrite, actor, "marketing"), assessmentParams)).status, 403);
    const reviewed = await review(fixtureRequest(path + "/review", reviewWrite), assessmentParams);
    assert.equal(reviewed.status, 200, reviewed.status !== 200 ? await reviewed.clone().text() : "");
    const reviewedRecord = await reviewed.json();
    assert.equal(reviewedRecord.status, "reviewed");
    assert.equal(reviewedRecord.canReview, false);
    assert.equal(reviewedRecord.review.reviewerUserId, actor);
    assert.equal(reviewedRecord.review.notes, "Verified context against the synthetic record.");
    assert.equal((await review(fixtureRequest(path + "/review", reviewWrite), assessmentParams)).status, 409);
    const reopenedReview = await (await getAssessment(fixtureRequest(path), assessmentParams)).json();
    assert.deepEqual(reopenedReview.review, reviewedRecord.review);

    const retryKey = randomUUID();
    onModelCall = async () => "Malformed model payload";
    assert.equal((await analyze(formRequest(retryKey))).status, 503);
    onModelCall = async () => JSON.stringify({ summary: "Fixture retry result", urgency: "monitor" });
    assert.equal((await analyze(formRequest(retryKey))).status, 201);
    const history = await (await getHistory(fixtureRequest("/api/brecken/assessments?offset=0&limit=1"))).json();
    assert.equal(history.hasMore, true);
    assert.equal(history.assessments.length, 1);
    assert.deepEqual(await (await getHistory(fixtureRequest("/api/brecken/assessments", {}, otherActor))).json(), { assessments: [], hasMore: false });

    const callsBeforeEmergency = modelCalls.length;
    const objectsBeforeEmergency = privateObjects.size;
    onModelCall = async () => {
      throw new Error("Gemini should not run for a text-only emergency");
    };
    const savedGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const emergencyKey = randomUUID();
    const emergencyResponse = await analyze(formRequest(emergencyKey, undefined, "He is not moving and has collapsed"));
    assert.equal(emergencyResponse.status, 201, await emergencyResponse.clone().text());
    const emergencyBody = await emergencyResponse.json();
    assert.equal(emergencyBody.urgency, "emergency");
    assert.equal(emergencyBody.analysisMode, "text");
    assert.equal(emergencyBody.summary, "The current concern may need immediate veterinary attention.");
    assert.deepEqual(emergencyBody.actions, ["Contact an emergency veterinarian now. Do not delay emergency care to capture more media."]);
    assert.equal(emergencyBody.media.length, 0);
    assert.equal(modelCalls.length, callsBeforeEmergency, "text emergency must not call Gemini");
    assert.equal(privateObjects.size, objectsBeforeEmergency, "text emergency must not upload media");
    process.env.GEMINI_API_KEY = savedGeminiKey;

    assert.ok(ffmpegPath, "FFmpeg is required to generate a real test clip");
    const clip = execFileSync(ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=purple:s=64x64:r=5",
      "-t", "0.4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"
    ]);
    onModelCall = async () => JSON.stringify({ summary: "Fixture video result", urgency: "monitor" });
    const video = await analyze(formRequest(randomUUID(), new File([clip], "fixture.mp4", { type: "video/mp4" })));
    assert.equal(video.status, 201, video.status !== 201 ? await video.clone().text() : "");
    const videoAssessment = await video.json();
    assert.equal(videoAssessment.analysisMode, "video");
    assert.equal(videoAssessment.media[0].mimeType, "video/mp4");
    assert.match(modelCalls.at(-1) ?? "", /"fileUri":".*brecken-test-video"/);
    assert.deepEqual(providerVideoOperations, ["upload", "inspect", "delete"]);

    const linkedId = randomUUID();
    const linkedEmail = `linked.${linkedId}@ruffops.test`;
    adminUsers.push({ id: linkedId, email: linkedEmail, status: "active", role: "owner_admin" });
    const missingId = { email: linkedEmail, adminUserId: null };
    onModelCall = async () => JSON.stringify({ summary: "Fixture linked staff result", urgency: "monitor" });
    const linkedDogs = await getDogs(fixtureRequest("/api/brecken/dogs?q=Example", {}, linkedId, "owner_admin", missingId));
    assert.equal(linkedDogs.status, 200, await linkedDogs.clone().text());
    const linkedCreate = await analyze(textAssessment(linkedId, missingId));
    assert.equal(linkedCreate.status, 201, await linkedCreate.clone().text());
    const linked = await linkedCreate.json();
    const linkedRow = rows("brecken_assessments").find((row) => row.id === linked.id);
    assert.equal(linkedRow?.created_by_user_id, linkedId);
    assert.equal(rows("brecken_usage_events").find((row) => row.assessment_id === linked.id)?.user_id, linkedId);
    assert.equal(
      rows("brecken_conversation_messages").find((row) => row.assessment_id === linked.id && row.author_type === "staff")?.author_user_id,
      linkedId
    );
    const linkedPath = `/api/brecken/assessments/${linked.id}`;
    const linkedParams = { params: Promise.resolve({ id: linked.id }) };
    const linkedList = await (await getHistory(fixtureRequest("/api/brecken/assessments", {}, linkedId, "owner_admin", missingId))).json();
    assert.equal(linkedList.assessments.some((item: { id: string }) => item.id === linked.id), true);
    const linkedGet = await getAssessment(fixtureRequest(linkedPath, {}, linkedId, "owner_admin", missingId), linkedParams);
    assert.equal(linkedGet.status, 200, await linkedGet.clone().text());
    onModelCall = async () => JSON.stringify({ summary: "Fixture linked photo result", urgency: "monitor" });
    const linkedPhoto = await analyze(textAssessment(linkedId, missingId, "owner_admin", new File([jpeg], "linked.jpg", { type: "image/jpeg" })));
    assert.equal(linkedPhoto.status, 201, await linkedPhoto.clone().text());
    const linkedPhotoBody = await linkedPhoto.json();
    assert.equal(rows("brecken_assessments").find((row) => row.id === linkedPhotoBody.id)?.created_by_user_id, linkedId);
    assert.equal(rows("brecken_assessment_media").some((row) => row.assessment_id === linkedPhotoBody.id), true);
    assert.equal((await getAssessment(fixtureRequest(`/api/brecken/assessments/${linkedPhotoBody.id}`, {}, otherActor), { params: Promise.resolve({ id: linkedPhotoBody.id }) })).status, 404);
    assert.equal((await getAssessment(fixtureRequest(linkedPath, {}, otherActor), linkedParams)).status, 404);
    const otherHistory = await (await getHistory(fixtureRequest("/api/brecken/assessments", {}, otherActor))).json();
    assert.equal(otherHistory.assessments.some((item: { id: string }) => item.id === linked.id || item.id === linkedPhotoBody.id), false);
    const linkedReview = await review(fixtureRequest(linkedPath + "/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes: "Reviewed by the resolved staff account." })
    }, linkedId, "owner_admin", missingId), linkedParams);
    assert.equal(linkedReview.status, 200, await linkedReview.clone().text());
    assert.equal((await linkedReview.json()).review.reviewerUserId, linkedId);

    const inactiveId = randomUUID();
    adminUsers.push({ id: inactiveId, email: `inactive.${inactiveId}@ruffops.test`, status: "disabled", role: "owner_admin" });
    const beforeInactive = rows("brecken_assessments").length;
    assert.equal((await analyze(textAssessment(inactiveId, { email: `inactive.${inactiveId}@ruffops.test`, adminUserId: null }))).status, 403);
    assert.equal((await analyze(textAssessment(inactiveId, { email: `inactive.${inactiveId}@ruffops.test`, adminUserId: inactiveId }))).status, 403);
    assert.equal(rows("brecken_assessments").length, beforeInactive);

    const absent = await getDogs(fixtureRequest("/api/brecken/dogs?q=Example", {}, randomUUID(), "owner_admin", { email: "missing@ruffops.test", adminUserId: null }));
    assert.equal(absent.status, 403);
    assert.match(await absent.text(), /linked staff account/);
    const twinA = randomUUID();
    const twinB = randomUUID();
    adminUsers.push({ id: twinA, email: "twin@ruffops.test", status: "active", role: "owner_admin" });
    adminUsers.push({ id: twinB, email: "Twin@ruffops.test", status: "active", role: "owner_admin" });
    assert.equal((await analyze(textAssessment(twinA, { email: "twin@ruffops.test", adminUserId: null }))).status, 403);
    assert.equal(rows("brecken_assessments").some((row) => row.created_by_user_id === twinA || row.created_by_user_id === twinB), false);

    const realId = randomUUID();
    const ghostId = randomUUID();
    adminUsers.push({ id: realId, email: "real-only@ruffops.test", status: "active", role: "owner_admin" });
    assert.equal((await analyze(textAssessment(ghostId, { email: "real-only@ruffops.test", adminUserId: ghostId }))).status, 403);
    assert.equal(rows("brecken_assessments").some((row) => row.created_by_user_id === realId), false);

    const firstId = randomUUID();
    const secondId = randomUUID();
    adminUsers.push({ id: firstId, email: "first@ruffops.test", status: "active", role: "owner_admin" });
    adminUsers.push({ id: secondId, email: "second@ruffops.test", status: "active", role: "owner_admin" });
    const firstToken = createAdminSessionToken({ email: "first@ruffops.test", role: "owner_admin" });
    const secondToken = createAdminSessionToken({ email: "second@ruffops.test", adminUserId: secondId, role: "owner_admin" });
    const dual = textAssessment(firstId, { email: "first@ruffops.test", adminUserId: null });
    dual.headers.set("cookie", `${ADMIN_SESSION_COOKIE}=${firstToken}; ${ADMIN_SESSION_COOKIE}=${secondToken}`);
    const dualCreate = await analyze(dual);
    assert.equal(dualCreate.status, 201, await dualCreate.clone().text());
    const dualBody = await dualCreate.json();
    assert.equal(rows("brecken_assessments").find((row) => row.id === dualBody.id)?.created_by_user_id, firstId);

    const stranger = createAdminSessionToken({ email: "stranger@ruffops.test", role: "owner_admin" });
    const later = createAdminSessionToken({ email: "second@ruffops.test", adminUserId: secondId, role: "owner_admin" });
    const hidden = textAssessment(secondId);
    hidden.headers.set("cookie", `${ADMIN_SESSION_COOKIE}=${stranger}; ${ADMIN_SESSION_COOKIE}=${later}`);
    const beforeHidden = rows("brecken_assessments").filter((row) => row.created_by_user_id === secondId).length;
    assert.equal((await analyze(hidden)).status, 403);
    assert.equal(rows("brecken_assessments").filter((row) => row.created_by_user_id === secondId).length, beforeHidden);

    const ownedBeforeDemo = rows("brecken_assessments").map((row) => row.id);
    assert.equal((await analyze(textAssessment(actor, { email: "owner@demo.com", adminUserId: actor, isDemo: true }))).status, 401);
    process.env.RUFFOPS_DEMO_MODE = "enabled";
    const demoList = await getHistory(fixtureRequest("/api/brecken/assessments", {}, actor, "owner_admin", { email: "owner@demo.com", adminUserId: actor, isDemo: true }));
    const demoCreate = await analyze(textAssessment(actor, { email: "owner@demo.com", adminUserId: actor, isDemo: true }));
    delete process.env.RUFFOPS_DEMO_MODE;
    assert.ok(demoList.status === 401 || demoList.status === 403, `demo list status ${demoList.status}`);
    assert.notEqual(demoCreate.status, 201);
    assert.equal((await demoList.text()).includes(linked.id), false);
    assert.deepEqual(rows("brecken_assessments").map((row) => row.id), ownedBeforeDemo);

    console.log("Brecken authenticated route fixtures passed: scoped Gingr photo, photo and MP4, size and signature checks, assessment replay and retry, storage signing, history, follow-up, human review, role and cross-account denial, text-only emergency short-circuit, and staff identity mapping.");
  } finally {
    globalThis.fetch = resetFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
void main();
