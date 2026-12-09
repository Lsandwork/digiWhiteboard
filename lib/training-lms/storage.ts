import { createHash, randomUUID } from "node:crypto";
import { PHOTO_UPLOAD_BUCKET } from "@/lib/photo-upload-queue/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { TRAINING_SIGNED_URL_TTL_SECONDS, TRAINING_STORAGE_PREFIX } from "@/lib/training-lms/constants";

function sanitizeFileName(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 120);
}

export function buildTrainingVideoPath(fileName: string) {
  const ext = fileName.split(".").pop()?.toLowerCase() || "mp4";
  const batch = randomUUID();
  return `${TRAINING_STORAGE_PREFIX}/${batch}/video-${Date.now()}-${sanitizeFileName(fileName || `upload.${ext}`)}`;
}

export function buildTrainingPosterPath(fileName: string) {
  const batch = randomUUID();
  return `${TRAINING_STORAGE_PREFIX}/${batch}/poster-${Date.now()}-${sanitizeFileName(fileName || "poster.jpg")}`;
}

export async function createTrainingSignedUpload(options: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  kind: "video" | "poster";
}) {
  if (options.fileSize <= 0) throw new Error("File is empty.");
  if (options.kind === "video" && options.fileSize > 250 * 1024 * 1024) {
    throw new Error("Each training video must be 250MB or smaller.");
  }
  const supabase = getServiceSupabase();
  const storagePath =
    options.kind === "video" ? buildTrainingVideoPath(options.fileName) : buildTrainingPosterPath(options.fileName);
  const { data, error } = await supabase.storage.from(PHOTO_UPLOAD_BUCKET).createSignedUploadUrl(storagePath);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Unable to prepare training upload.");
  }
  return {
    storage_path: storagePath,
    signed_upload_url: data.signedUrl,
    token: data.token,
    bucket: PHOTO_UPLOAD_BUCKET,
    delivery: "supabase_signed_url"
  };
}

/** Playback uses short-lived Supabase Storage signed URLs (`PHOTO_UPLOAD_BUCKET`); bytes do not pass through the Worker. */
export async function createTrainingSignedPlaybackUrl(storagePath: string | null | undefined) {
  if (!storagePath) return null;
  const supabase = getServiceSupabase();
  const { data, error } = await supabase.storage
    .from(PHOTO_UPLOAD_BUCKET)
    .createSignedUrl(storagePath, TRAINING_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export function trainingContentFingerprint(parts: string[]) {
  return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
}

export function moduleContentAnchor(module: {
  video_storage_path: string | null;
  duration_seconds: number;
  min_watch_ratio: number;
  updated_at: string;
}) {
  return trainingContentFingerprint([
    module.video_storage_path ?? "",
    String(module.duration_seconds),
    String(module.min_watch_ratio),
    module.updated_at
  ]);
}