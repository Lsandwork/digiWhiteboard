import assert from "node:assert/strict";
import { canDirectlyDisplayCastTvImage } from "../lib/cast-tv/display-image";

const base = {
  media_type: "image" as const,
  mime_type: null,
  file_name: "campaign",
  storage_path: "cast-tv/campaign"
};

assert.equal(canDirectlyDisplayCastTvImage({ ...base, mime_type: "image/jpeg" }), true);
assert.equal(canDirectlyDisplayCastTvImage({ ...base, file_name: "campaign.webp" }), true);
assert.equal(canDirectlyDisplayCastTvImage({ ...base, mime_type: "image/heic", file_name: "campaign.heic" }), false);
assert.equal(canDirectlyDisplayCastTvImage({ ...base, media_type: "video", mime_type: "video/mp4" }), false);

console.log("cast-tv direct delivery checks passed");
