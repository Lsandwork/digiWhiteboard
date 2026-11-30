import { readApiJson } from "@/lib/admin/safe-fetch-json";
import {
  CAST_TV_SERVER_UPLOAD_MAX_BYTES,
  inferCastTvMimeType,
  isHeicCastTvUpload,
  validateCastTvUpload
} from "@/lib/cast-tv/mime";

type UploadTargetResponse = {
  error?: string;
  storage_path?: string;
  bucket?: string;
  signed_upload_url?: string;
  mime_type?: string;
  file_size_bytes?: number;
  media_type?: "image" | "video";
};

type UploadCompleteResponse = {
  error?: string;
  media?: {
    id: string;
    display_name: string | null;
    media_type: "image" | "video";
    public_url: string | null;
  };
};

type ReplaceCompleteResponse = UploadCompleteResponse;

const FETCH_INIT: Pick<RequestInit, "credentials"> = { credentials: "include" };

function fileMime(file: File) {
  return inferCastTvMimeType(file.name, file.type);
}

function isDuplicateUploadError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  return /already on CAST-TV|already exists in the CAST-TV/i.test(message);
}

function canFallbackToCastTvServerUpload(file: File) {
  try {
    if (file.size <= 0 || file.size > CAST_TV_SERVER_UPLOAD_MAX_BYTES) return false;
    validateCastTvUpload(file);
    return true;
  } catch {
    return isHeicCastTvUpload(file.name, file.type) && file.size <= CAST_TV_SERVER_UPLOAD_MAX_BYTES;
  }
}

async function preparePhoto(file: File) {
  const heic = isHeicCastTvUpload(file.name, file.type);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error(heic
        ? "This browser cannot open HEIC photos. Export the photo as JPG or PNG and retry."
        : "This photo could not be opened. Re-export it as JPG, PNG, or WebP and retry.");
    }
    if (!heic) return file;

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Export this HEIC photo as JPG or PNG and retry.");
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Export this HEIC photo as JPG or PNG and retry.");
    const converted = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".png", { type: "image/png" });
    validateCastTvUpload(converted);
    return converted;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function uploadViaServer(
  file: File,
  displayName?: string,
  replaceId?: string,
  onProgress?: (pct: number) => void,
  publish = true
) {
  const form = new FormData();
  form.append("file", file);
  if (displayName) form.append("displayName", displayName);
  if (replaceId) form.append("replaceId", replaceId);
  if (!publish) form.append("publish", "false");
  const response = await new Promise<Response>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/cast-tv/media/upload");
    request.withCredentials = true;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(10 + Math.round(74 * event.loaded / event.total));
    };
    request.upload.onload = () => onProgress?.(85);
    request.onload = () => resolve(new Response(request.status === 204 ? null : request.responseText, {
      status: request.status, headers: { "content-type": request.getResponseHeader("content-type") ?? "" }
    }));
    request.onerror = request.onabort = () => reject(new Error("The upload connection was interrupted. Check the media library, then retry if the photo is missing."));
    request.send(form);
  });
  const body = await readApiJson<UploadCompleteResponse>(response);
  if (!response.ok || !body.media) {
    throw new Error(body.error ?? "Unable to save CAST-TV media.");
  }
  return body.media;
}

async function requestUploadTarget(file: File) {
  const mimeType = fileMime(file);
  const response = await fetch("/api/cast-tv/media/upload-url", {
    ...FETCH_INIT,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      mimeType,
      fileSize: file.size
    })
  });
  const body = await readApiJson<UploadTargetResponse>(response);
  if (!response.ok || !body.signed_upload_url || !body.storage_path) {
    throw new Error(body.error ?? "Unable to prepare CAST-TV upload.");
  }
  return body;
}

async function uploadFileToSignedUrl(file: File, signedUrl: string, mimeType: string) {
  const response = await fetch(signedUrl, {
    method: "PUT",
    headers: {
      "content-type": mimeType || "application/octet-stream"
    },
    body: file
  });

  if (!response.ok) {
    const preview = (await response.text()).slice(0, 180).trim();
    if (/<!doctype|<html|SSL handshake|Error code 52/i.test(preview)) {
      throw new Error("CAST-TV storage is temporarily unavailable. Try again in a moment.");
    }
    throw new Error(preview || `Storage upload failed (${response.status}).`);
  }
}

async function finalizeUpload(input: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  bucket?: string;
  displayName?: string;
}) {
  const response = await fetch("/api/cast-tv/media/upload-complete", {
    ...FETCH_INIT,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSize: input.fileSize,
      storagePath: input.storagePath,
      bucket: input.bucket,
      displayName: input.displayName
    })
  });
  const body = await readApiJson<UploadCompleteResponse>(response);
  if (!response.ok || !body.media) {
    throw new Error(body.error ?? "Unable to save CAST-TV media.");
  }
  return body.media;
}

export async function uploadCastTvMedia(
  file: File, displayName?: string, onProgress?: (pct: number) => void, publish = true
) {
  onProgress?.(5);
  const { mediaType } = validateCastTvUpload(file);
  if (mediaType === "image") {
    const photo = await preparePhoto(file);
    onProgress?.(10);
    const media = await uploadViaServer(photo, displayName, undefined, onProgress, publish);
    onProgress?.(100);
    return media;
  }
  const mimeType = fileMime(file);

  try {
    const target = await requestUploadTarget(file);
    onProgress?.(20);
    await uploadFileToSignedUrl(file, target.signed_upload_url!, target.mime_type ?? mimeType);
    onProgress?.(85);
    const media = await finalizeUpload({
      fileName: file.name,
      mimeType: target.mime_type ?? mimeType,
      fileSize: target.file_size_bytes ?? file.size,
      storagePath: target.storage_path!,
      bucket: target.bucket,
      displayName
    });
    onProgress?.(100);
    return media;
  } catch (error) {
    if (isDuplicateUploadError(error)) throw error;
    if (canFallbackToCastTvServerUpload(file)) {
      onProgress?.(40);
      const media = await uploadViaServer(file, displayName);
      onProgress?.(100);
      return media;
    }
    throw error;
  }
}

export async function replaceCastTvMedia(
  mediaId: string,
  file: File,
  onProgress?: (pct: number) => void
) {
  onProgress?.(5);
  const { mediaType } = validateCastTvUpload(file);
  if (mediaType === "image") {
    const photo = await preparePhoto(file);
    onProgress?.(10);
    const media = await uploadViaServer(photo, undefined, mediaId, onProgress);
    onProgress?.(100);
    return media;
  }
  const mimeType = fileMime(file);

  try {
    const target = await requestUploadTarget(file);
    onProgress?.(20);
    await uploadFileToSignedUrl(file, target.signed_upload_url!, target.mime_type ?? mimeType);
    onProgress?.(85);

    const response = await fetch(`/api/cast-tv/media/${mediaId}`, {
      ...FETCH_INIT,
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "replace",
        fileName: file.name,
        mimeType: target.mime_type ?? mimeType,
        fileSize: target.file_size_bytes ?? file.size,
        storagePath: target.storage_path
      })
    });
    const body = await readApiJson<ReplaceCompleteResponse>(response);
    if (!response.ok || !body.media) {
      throw new Error(body.error ?? "Unable to replace CAST-TV media.");
    }
    onProgress?.(100);
    return body.media;
  } catch (error) {
    if (isDuplicateUploadError(error)) throw error;
    if (canFallbackToCastTvServerUpload(file)) {
      onProgress?.(40);
      const media = await uploadViaServer(file, undefined, mediaId);
      onProgress?.(100);
      return media;
    }
    throw error;
  }
}
