/**
 * Brecken analyze runs inside a single Cloudflare Worker / OpenNext request.
 * Keep Gemini file-wait + inference inside this budget so the route does not
 * outlive `app/api/brecken/analyze` maxDuration (60s) and leave orphan drafts.
 */
export const BRECKEN_ANALYZE_MAX_DURATION_SECONDS = 60;
/** Leave headroom for upload, persistence, and model generation after ACTIVE. */
export const BRECKEN_VIDEO_FILE_WAIT_MS = 40_000;
export const BRECKEN_VIDEO_TIMEOUT_MESSAGE =
  "Video processing took too long for this staff session. Use a shorter clip (about 15 seconds or less) or a clear photo, then retry.";
