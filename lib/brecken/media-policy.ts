export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_BRECKEN_REQUEST_BYTES = MAX_VIDEO_BYTES + 64 * 1024;
/** Keep in-app recorded clips within the analyze budget guidance shown in BRECKEN_MEDIA_LIMIT_LABEL. */
export const MAX_VIDEO_CLIP_SECONDS = 15;
export const BRECKEN_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"] as const;
export const BRECKEN_MEDIA_ACCEPT = BRECKEN_MEDIA_TYPES.join(",");
export const BRECKEN_MEDIA_LIMIT_LABEL =
  `JPG, PNG, WebP up to 12 MiB · MP4, MOV, WebM up to 20 MiB (keep video clips short, about ${MAX_VIDEO_CLIP_SECONDS} seconds)`;

export function breckenMediaMime(type: string) {
  const mime = type.toLowerCase().split(";", 1)[0];
  return BRECKEN_MEDIA_TYPES.find((candidate) => candidate === mime) ?? null;
}

export function breckenMediaError(file: Pick<File, "type" | "size">) {
  const mime = breckenMediaMime(file.type);
  if (!mime) return "Use a JPG, PNG, WebP, MP4, MOV, or WebM file.";
  if (!file.size) return "The selected file is empty.";
  if (mime.startsWith("image/") && file.size > MAX_IMAGE_BYTES) return "Photos must be 12 MiB or smaller.";
  if (mime.startsWith("video/") && file.size > MAX_VIDEO_BYTES) return "Videos must be 20 MiB or smaller.";
  return null;
}
