import assert from "node:assert/strict";
import { emergencyUrgency, normalizeBreckenResult, safeFallback } from "../lib/brecken/safety";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, BRECKEN_MEDIA_LIMIT_LABEL, breckenMediaError } from "../lib/brecken/media-policy";
import { decodeAssessmentPreferences, encodeAssessmentPreferences, parseAssessmentPreferences } from "../lib/brecken/assessment-input";
import {
  BRECKEN_ANALYZE_MAX_DURATION_SECONDS,
  BRECKEN_VIDEO_FILE_WAIT_MS,
  BRECKEN_VIDEO_TIMEOUT_MESSAGE
} from "../lib/brecken/runtime-budget";
import { breckenSubmissionFingerprint } from "../lib/brecken/service";
import { validateBreckenMedia } from "../lib/brecken/storage";

const EMERGENCY_CASES = [
  "She collapsed and is having trouble breathing now.",
  "He is not moving and has collapsed",
  "ate no food today and is now unresponsive",
  "never seen this before, he is having a seizure",
  "not eating and is bloated",
  "He can't breathe",
  "He can’t breathe",
  "collapsed in the yard",
  "He is not moving",
  "The dog isn't moving",
  "She was not moving when I found her",
  "he hasn't been moving",
  "he can't move",
  "unable to move",
  "the dog is motionless",
  "he is seizing",
  "he is having seizures",
  "she is convulsing",
  "having convulsions",
  "convulsed in the yard",
  "the dog is bloated",
  "bloating after dinner and still distended",
  "suspected GDV",
  "acute gastric dilatation",
  "gastric dilation-volvulus",
  "stomach torsion",
  "twisted stomach",
  "distended abdomen",
  "swollen tight abdomen",
  "swollen, tight belly",
  "his abdomen is distended",
  "abdomen looks swollen and tight",
  "stomach feels taut",
  "belly is very swollen",
  "he looks distended",
  "he is still distended",
  "heatstroke",
  "he is choking",
  "he choked",
  "severe bleeding from the paw",
  "possibly poisoned",
  "difficulty breathing",
  "No history of seizures, but he is seizing now",
  "He does not have bloat, but he collapsed",
  "He does not have bloat. He is unresponsive.",
  "not a seizure, he is convulsing",
  "history of seizures and he is not moving",
  "last year he had surgery and he is choking now"
];

const NON_EMERGENCY_CASES = [
  "No collapse today; there was a seizure months ago.",
  "History of bloat, currently comfortable.",
  "No history of seizures",
  "He does not have bloat",
  "he does not have bloat",
  "not a seizure",
  "denied collapse last year",
  "had bloat last year",
  "had bloat, last year",
  "previously collapsed",
  "previous seizure",
  "he had a seizure months ago",
  "months ago he had a seizure",
  "last year he collapsed",
  "was not moving last year",
  "not moving his bowels",
  "not moving well",
  "not moving the appointment",
  "we are not moving him",
  "he is not bloated",
  "stomach is not distended",
  "he is not distended",
  "no distended abdomen",
  "does not have a swollen abdomen",
  "no seizure or collapse",
  "He does not have bloat or GDV",
  "without choking",
  "hasn't collapsed",
  "never had a seizure",
  "vomiting repeatedly, lethargic, pale gums",
  "not eating",
  "ate no food today",
  "mild stomach upset",
  "soft stool",
  "he is lethargic",
  "pale gums",
  "choke collar",
  "",
  "   "
];

async function main() {
  for (const concern of EMERGENCY_CASES) assert.equal(emergencyUrgency(concern), "emergency", concern);
  for (const concern of NON_EMERGENCY_CASES) assert.equal(emergencyUrgency(concern), null, concern);
  const emergency = safeFallback("emergency");
  assert.equal(emergency.summary, "The current concern may need immediate veterinary attention.");
  assert.deepEqual(emergency.actions, ["Contact an emergency veterinarian now. Do not delay emergency care to capture more media."]);
  assert.equal(emergency.urgency, "emergency");
  assert.match(emergency.limitations.join(" "), /not a veterinary diagnosis/);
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
  assert.match(BRECKEN_MEDIA_LIMIT_LABEL, /15 seconds/i);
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
