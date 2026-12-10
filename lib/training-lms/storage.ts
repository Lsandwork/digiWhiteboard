import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MEDIA_VIDEO_ALLOWED_MIME } from "@/lib/photo-upload-queue/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  TRAINING_SIGNED_URL_TTL_SECONDS,
  TRAINING_STORAGE_PREFIX,
  TRAINING_VIDEO_BUCKET,
  TRAINING_VIDEO_MAX_BYTES
} from "@/lib/training-lms/constants";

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

function assertTrainingStoragePath(storagePath: string) {
  const normalized = storagePath.trim();
  if (!normalized.startsWith(`${TRAINING_STORAGE_PREFIX}/`)) {
    throw new Error("Training media must use the training-lms/ storage prefix.");
  }
  if (normalized.includes("..") || normalized.includes("\\")) {
    throw new Error("Invalid training storage path.");
  }
}

function assertTrainingMimeType(mimeType: string, kind: "video" | "poster") {
  const mime = mimeType.trim().toLowerCase();
  if (kind === "video") {
    if (!MEDIA_VIDEO_ALLOWED_MIME.has(mime)) {
      throw new Error("Training videos must be MP4, WebM, or MOV.");
    }
    return;
  }
  if (!mime.startsWith("image/")) {
    throw new Error("Training posters must be an image file.");
  }
}

export async function assertTrainingStorageObject(
  supabase: SupabaseClient,
  storagePath: string,
  options?: { maxBytes?: number }
) {
  assertTrainingStoragePath(storagePath);
  const folder = storagePath.includes("/") ? storagePath.slice(0, storagePath.lastIndexOf("/")) : "";
  const fileName = storagePath.includes("/")
    ? storagePath.slice(storagePath.lastIndexOf("/") + 1)
    : storagePath;
  const { data, error } = await supabase.storage
    .from(TRAINING_VIDEO_BUCKET)
    .list(folder || undefined, { search: fileName, limit: 5 });
  if (error) throw new Error(error.message || "Unable to verify training upload in storage.");
  const match = (data ?? []).find((row) => row.name === fileName);
  if (!match) throw new Error("Training upload was not found in private storage.");
  const size = Number((match.metadata as { size?: number } | null | undefined)?.size ?? 0);
  const maxBytes = options?.maxBytes ?? TRAINING_VIDEO_MAX_BYTES;
  if (size > maxBytes) {
    throw new Error(`Training video exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
  }
  return size;
}

export async function createTrainingSignedUpload(options: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  kind: "video" | "poster";
}) {
  if (options.fileSize <= 0) throw new Error("File is empty.");
  const maxBytes = options.kind === "video" ? TRAINING_VIDEO_MAX_BYTES : 8 * 1024 * 1024;
  if (options.fileSize > maxBytes) {
    throw new Error(
      options.kind === "video"
        ? "Each training video must be 250MB or smaller."
        : "Training poster images must be 8MB or smaller."
    );
  }
  assertTrainingMimeType(options.mimeType, options.kind);
  const supabase = getServiceSupabase();
  const storagePath =
    options.kind === "video" ? buildTrainingVideoPath(options.fileName) : buildTrainingPosterPath(options.fileName);
  const { data, error } = await supabase.storage.from(TRAINING_VIDEO_BUCKET).createSignedUploadUrl(storagePath);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Unable to prepare training upload.");
  }
  return {
    storage_path: storagePath,
    signed_upload_url: data.signedUrl,
    token: data.token,
    bucket: TRAINING_VIDEO_BUCKET,
    delivery: "supabase_signed_url"
  };
}

/** Playback uses short-lived Supabase Storage signed URLs; bytes do not pass through the Worker. */
export async function createTrainingSignedPlaybackUrl(storagePath: string | null | undefined) {
  if (!storagePath) return null;
  assertTrainingStoragePath(storagePath);
  const supabase = getServiceSupabase();
  const { data, error } = await supabase.storage
    .from(TRAINING_VIDEO_BUCKET)
    .createSignedUrl(storagePath, TRAINING_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function validateTrainingModuleVideo(
  db: SupabaseClient,
  videoStoragePath: string | null | undefined,
  videoMimeType: string | null | undefined
) {
  if (!videoStoragePath) return;
  assertTrainingStoragePath(videoStoragePath);
  if (videoMimeType) assertTrainingMimeType(videoMimeType, "video");
  await assertTrainingStorageObject(db, videoStoragePath);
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