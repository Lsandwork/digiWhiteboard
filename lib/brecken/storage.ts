import { randomUUID } from "node:crypto";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { breckenMediaError, breckenMediaMime } from "@/lib/brecken/media-policy";
import { getServiceSupabase } from "@/lib/supabase/server";

export const BRECKEN_BUCKET = "brecken-assessments";

function hasSignature(bytes: Buffer, mime: string) {
  const textAt = (offset: number, value: string) => bytes.toString("latin1", offset, offset + value.length) === value;
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") {
    return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) &&
      bytes.length >= 24 && bytes.readUInt32BE(8) === 13 && textAt(12, "IHDR");
  }
  if (mime === "image/webp") {
    return bytes.length >= 20 && textAt(0, "RIFF") && textAt(8, "WEBP") &&
      ["VP8 ", "VP8L", "VP8X"].some((chunk) => textAt(12, chunk));
  }
  if (mime === "video/webm") {
    const header = bytes.subarray(0, 4096);
    return header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
      header.includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]));
  }
  if (mime === "video/mp4" || mime === "video/quicktime") {
    if (bytes.length < 16 || !textAt(4, "ftyp")) return false;
    const boxSize = bytes.readUInt32BE(0);
    if (boxSize < 16 || boxSize > bytes.length || boxSize % 4 !== 0) return false;
    if (mime === "video/quicktime") return textAt(8, "qt  ");
    const brands = [bytes.toString("latin1", 8, 12)];
    for (let i = 16; i < Math.min(boxSize, 256); i += 4) brands.push(bytes.toString("latin1", i, i + 4));
    return !textAt(8, "qt  ") && brands.some((brand) => /^(isom|iso[2-9]|mp4[12]|avc1|hvc1|M4V |MSNV|dash|cmfc|cmfs)$/.test(brand));
  }
  return false;
}

export async function validateBreckenMedia(file: File) {
  const error = breckenMediaError(file);
  if (error) throw new BreckenRequestError(error);
  const mimeType = breckenMediaMime(file.type)!;
  const buffer = Buffer.from(await file.arrayBuffer());
  if (!hasSignature(buffer, mimeType)) throw new BreckenRequestError("The file contents do not match its declared media type.");
  return { buffer, mimeType };
}

export async function uploadPrivateBreckenMedia(assessmentId: string, file: File, buffer: Buffer, mimeType: string) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 90) || "assessment-media";
  const path = `${assessmentId}/${randomUUID()}-${safeName}`;
  const db = getServiceSupabase();
  const { error } = await db.storage.from(BRECKEN_BUCKET).upload(path, buffer, { contentType: mimeType, upsert: false });
  if (error) throw new Error("Unable to save private assessment media.");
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

export async function signedBreckenMediaUrls(paths: string[]) {
  if (!paths.length) return new Map<string, string>();
  const { data } = await getServiceSupabase().storage.from(BRECKEN_BUCKET).createSignedUrls(paths, 300);
  return new Map((data ?? []).flatMap((item) => item.path && item.signedUrl ? [[item.path, item.signedUrl]] : []));
}
