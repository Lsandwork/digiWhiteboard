import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";

export const BRECKEN_BUCKET = "brecken-assessments";
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 75 * 1024 * 1024;
const SUPPORTED = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]);

function hasSignature(bytes: Uint8Array, mime: string) {
  const at = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (mime === "image/jpeg") return at(0xff, 0xd8, 0xff);
  if (mime === "image/png") return at(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (mime === "image/webp") return at(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (mime === "video/webm") return at(0x1a, 0x45, 0xdf, 0xa3);
  if (mime === "video/mp4" || mime === "video/quicktime") return String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
  return false;
}

export async function validateBreckenMedia(file: File) {
  const mimeType = file.type.toLowerCase();
  if (!SUPPORTED.has(mimeType)) throw new Error("Use a JPG, PNG, WEBP, MP4, MOV, or WEBM file.");
  if (!file.size) throw new Error("The selected file is empty.");
  if (file.size > (mimeType.startsWith("image/") ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) {
    throw new Error(mimeType.startsWith("image/") ? "Photos must be 15MB or smaller." : "Videos must be 75MB or smaller.");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (!hasSignature(buffer.subarray(0, 16), mimeType)) throw new Error("The file contents do not match its declared media type.");
  return { buffer, mimeType };
}

export async function uploadPrivateBreckenMedia(assessmentId: string, file: File, buffer: Buffer, mimeType: string) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 90) || "assessment-media";
  const path = `${assessmentId}/${randomUUID()}-${safeName}`;
  const db = getServiceSupabase();
  const { error } = await db.storage.from(BRECKEN_BUCKET).upload(path, new Blob([Uint8Array.from(buffer)], { type: mimeType }), {
    contentType: mimeType,
    upsert: false
  });
  if (error) throw new Error(error.message || "Unable to save private assessment media.");
  return path;
}

export async function removePrivateBreckenMedia(path: string) {
  await getServiceSupabase().storage.from(BRECKEN_BUCKET).remove([path]);
}

export async function signedBreckenMediaUrl(path: string) {
  const { data, error } = await getServiceSupabase().storage.from(BRECKEN_BUCKET).createSignedUrl(path, 300);
  if (error) return null;
  return data?.signedUrl ?? null;
}
