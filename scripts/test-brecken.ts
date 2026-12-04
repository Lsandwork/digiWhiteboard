import assert from "node:assert/strict";
import { emergencyUrgency, normalizeBreckenResult, safeFallback } from "../lib/brecken/safety";
import { readFileSync } from "node:fs";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_VIDEO_CLIP_SECONDS, BRECKEN_MEDIA_LIMIT_LABEL, breckenMediaError } from "../lib/brecken/media-policy";
import { decodeAssessmentPreferences, encodeAssessmentPreferences, parseAssessmentPreferences } from "../lib/brecken/assessment-input";
import {
  BRECKEN_ANALYZE_MAX_DURATION_SECONDS,
  BRECKEN_VIDEO_FILE_WAIT_MS,
  BRECKEN_VIDEO_TIMEOUT_MESSAGE
} from "../lib/brecken/runtime-budget";
import { breckenSubmissionFingerprint } from "../lib/brecken/service";
import { validateBreckenMedia } from "../lib/brecken/storage";

async function main() {
  assert.equal(emergencyUrgency("She collapsed and is having trouble breathing now."), "emergency");
  assert.equal(emergencyUrgency("Dog is having trouble breathing"), "emergency");
  assert.equal(emergencyUrgency("Multiple seizures tonight"), "emergency");
  assert.equal(emergencyUrgency("Collapsing in the yard"), "emergency");
  assert.equal(emergencyUrgency("Not breathing"), "emergency");
  assert.equal(emergencyUrgency("Stopped breathing after the walk"), "emergency");
  assert.equal(emergencyUrgency("Won't wake up"), "emergency");
  assert.equal(emergencyUrgency("Unconscious on the floor"), "emergency");
  assert.equal(emergencyUrgency("Passed out suddenly"), "emergency");
  assert.equal(emergencyUrgency("Gasping for air"), "emergency");
  assert.equal(emergencyUrgency("Bleeding heavily from a cut"), "emergency");
  assert.equal(emergencyUrgency("Choked on a toy and is still struggling"), "emergency");
  assert.equal(emergencyUrgency("He began to choke"), "emergency");
  assert.equal(emergencyUrgency("He is not moving and has collapsed"), "emergency");
  assert.equal(emergencyUrgency("ate no food today and is now unresponsive"), "emergency");
  assert.equal(emergencyUrgency("never seen this before, he is having a seizure"), "emergency");
  assert.equal(emergencyUrgency("not eating and is bloated"), "emergency");
  assert.equal(emergencyUrgency("He is bloated and his abdomen is distended"), "emergency");
  assert.equal(emergencyUrgency("He is not breathing"), "emergency");
  assert.equal(emergencyUrgency("Not breathing and has collapsed"), "emergency");
  assert.equal(emergencyUrgency("The dog has labored breathing"), "emergency");
  assert.equal(emergencyUrgency("He can't breathe"), "emergency");
  assert.equal(emergencyUrgency("collapsed in the yard"), "emergency");
  assert.equal(emergencyUrgency("distended abdomen"), "emergency");
  assert.equal(emergencyUrgency("swollen tight abdomen"), "emergency");
  assert.equal(emergencyUrgency("acute gastric dilatation"), "emergency");
  assert.equal(emergencyUrgency("suspected GDV"), "emergency");
  assert.equal(emergencyUrgency("she is convulsing"), "emergency");
  assert.equal(emergencyUrgency("No collapse today; there was a seizure months ago."), null);
  assert.equal(emergencyUrgency("History of bloat, currently comfortable."), null);
  assert.equal(emergencyUrgency("Not choking — just coughing after drinking."), null);
  assert.equal(emergencyUrgency("Previously had seizures; comfortable now."), null);
  assert.equal(emergencyUrgency("Mild limp after play, eating normally."), null);
  assert.equal(emergencyUrgency("No history of seizures"), null);
  assert.equal(emergencyUrgency("He does not have bloat"), null);
  assert.equal(emergencyUrgency("not a seizure"), null);
  assert.equal(emergencyUrgency("had bloat last year"), null);
  assert.equal(emergencyUrgency("he is not bloated"), null);
  assert.equal(emergencyUrgency("stomach is not distended"), null);
  assert.equal(emergencyUrgency("not moving his bowels"), null);
  assert.equal(emergencyUrgency("not eating"), null);
  assert.equal(emergencyUrgency("vomiting repeatedly, lethargic, pale gums"), null);
  assert.equal(emergencyUrgency("he is lethargic"), null);
  assert.equal(emergencyUrgency("pale gums"), null);
  const normalized = normalizeBreckenResult({ summary: "  Clear summary  ", observations: ["Visible posture change", 4, ""], urgency: "urgent", followUp: "When did this start?" }, safeFallback());
  assert.equal(normalized.summary, "Clear summary");
  assert.deepEqual(normalized.observations, ["Visible posture change", "4"]);
  assert.equal(normalized.urgency, "urgent");
  const jpeg = new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], "dog.jpg", { type: "image/jpeg" });
  assert.equal((await validateBreckenMedia(jpeg)).mimeType, "image/jpeg");
  await assert.rejects(() => validateBreckenMedia(new File(["not-an-image"], "dog.jpg", { type: "image/jpeg" })), /contents do not match/);
  await assert.rejects(() => validateBreckenMedia(new File(["hello"], "dog.gif", { type: "image\/gif" })), /Use a JPG/);
  const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d61766331", "hex");
  const mov = Buffer.from("0000001466747970717420200000000071742020", "hex");
  const webm = Buffer.from("1a45dfa39f4282847765626d", "hex");
  assert.equal((await validateBreckenMedia(new File([mp4], "clip.mp4", { type: "video/mp4" }))).mimeType, "video/mp4");
  assert.equal((await validateBreckenMedia(new File([mov], "clip.mov", { type: "video/quicktime" }))).mimeType, "video/quicktime");
  assert.equal((await validateBreckenMedia(new File([webm], "clip.webm", { type: "video/webm;codecs=vp8" }))).mimeType, "video/webm");
  await assert.rejects(() => validateBreckenMedia(new File([mov], "clip.mp4", { type: "video/mp4" })), /contents do not match/);
  await assert.rejects(() => validateBreckenMedia(new File([webm.subarray(0, 4)], "clip.webm", { type: "video/webm" })), /contents do not match/);
  assert.equal(breckenMediaError({ type: "image/jpeg", size: MAX_IMAGE_BYTES }), null);
  assert.equal(breckenMediaError({ type: "image/jpeg", size: MAX_IMAGE_BYTES + 1 }), "Photos must be 12 MiB or smaller.");
  assert.equal(breckenMediaError({ type: "video/mp4", size: MAX_VIDEO_BYTES }), null);
  assert.equal(breckenMediaError({ type: "video/mp4", size: MAX_VIDEO_BYTES + 1 }), "Videos must be 20 MiB or smaller.");
  assert.equal(BRECKEN_ANALYZE_MAX_DURATION_SECONDS, 60);
  assert.ok(BRECKEN_VIDEO_FILE_WAIT_MS < BRECKEN_ANALYZE_MAX_DURATION_SECONDS * 1000);
  assert.ok(BRECKEN_VIDEO_FILE_WAIT_MS >= 10_000);
  assert.match(BRECKEN_VIDEO_TIMEOUT_MESSAGE, /shorter clip/i);
  assert.equal(MAX_VIDEO_CLIP_SECONDS, 15);
  assert.match(BRECKEN_MEDIA_LIMIT_LABEL, new RegExp(`${MAX_VIDEO_CLIP_SECONDS} seconds`));
  const captureSrc = readFileSync(new URL("../components/brecken/BreckenCapture.tsx", import.meta.url), "utf8");
  assert.match(captureSrc, /MAX_VIDEO_CLIP_SECONDS/);
  assert.doesNotMatch(captureSrc, /30_000|30 seconds/);
  const captureCss = readFileSync(new URL("../components/brecken/brecken.css", import.meta.url), "utf8");
  assert.match(captureCss, /\.bk-capture button[^}]*min-height:\s*44px/);
  const prefs = parseAssessmentPreferences("behavior", ["condition", "behavior", "condition"]);
  assert.deepEqual(decodeAssessmentPreferences(encodeAssessmentPreferences(prefs)), { assessmentType: "behavior", focusAreas: ["behavior", "condition"] });
  assert.equal(decodeAssessmentPreferences("observed context"), null);
  assert.throws(() => parseAssessmentPreferences("unverified", []), /supported assessment type/);
  assert.throws(() => parseAssessmentPreferences("behavior", ["unsupported"]), /supported focus areas/);
  const key = breckenSubmissionFingerprint("actor-1", "submission-id", "same", "dog", prefs, null);
  assert.equal(key, breckenSubmissionFingerprint("actor-1", "submission-id", "same", "dog", prefs, null));
  assert.notEqual(key, breckenSubmissionFingerprint("actor-2", "submission-id", "same", "dog", prefs, null));
  assert.notEqual(
    breckenSubmissionFingerprint("actor-1", null, "same", "dog-1", prefs, null),
    breckenSubmissionFingerprint("actor-1", null, "same", "dog-2", prefs, null)
  );
  console.log("Brecken safety, private-media validation, form metadata, and submission fingerprint checks passed.");
}
void main();
