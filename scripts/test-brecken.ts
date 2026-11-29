import assert from "node:assert/strict";
import { emergencyUrgency, normalizeBreckenResult, safeFallback } from "../lib/brecken/safety";
import { validateBreckenMedia } from "../lib/brecken/storage";

async function main() {
  assert.equal(emergencyUrgency("She collapsed and is having trouble breathing now."), "emergency");
  assert.equal(emergencyUrgency("No collapse today; there was a seizure months ago."), null);
  assert.equal(emergencyUrgency("History of bloat, currently comfortable."), null);
  const normalized = normalizeBreckenResult({ summary: "  Clear summary  ", observations: ["Visible posture change", 4, ""], urgency: "urgent", followUp: "When did this start?" }, safeFallback());
  assert.equal(normalized.summary, "Clear summary");
  assert.deepEqual(normalized.observations, ["Visible posture change", "4"]);
  assert.equal(normalized.urgency, "urgent");
  const jpeg = new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], "dog.jpg", { type: "image/jpeg" });
  assert.equal((await validateBreckenMedia(jpeg)).mimeType, "image/jpeg");
  await assert.rejects(() => validateBreckenMedia(new File(["not-an-image"], "dog.jpg", { type: "image/jpeg" })), /contents do not match/);
  await assert.rejects(() => validateBreckenMedia(new File(["hello"], "dog.gif", { type: "image\/gif" })), /Use a JPG/);
  console.log("Brecken safety and private-media validation passed.");
}
void main();
