import { createHash } from "node:crypto";
import { CAST_TV_IMAGE_MAX_BYTES, CAST_TV_IMAGE_MIME } from "@/lib/cast-tv/mime";

export function inspectCastTvPhoto(bytes: Buffer) {
  if (bytes.length > CAST_TV_IMAGE_MAX_BYTES) throw new Error("Images must be 20MB or smaller.");

  if (bytes.length >= 45 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) {
    let imageData = false;
    let end = 8;
    let first = true;
    while (end + 12 <= bytes.length) {
      const size = bytes.readUInt32BE(end);
      const kind = bytes.toString("ascii", end + 4, end + 8);
      if (end + size + 12 > bytes.length) return null;
      if (first) {
        if (kind !== "IHDR" || size !== 13 || !bytes.readUInt32BE(end + 8) || !bytes.readUInt32BE(end + 12)) return null;
        first = false;
      }
      if (kind === "IDAT" && size) imageData = true;
      end += size + 12;
      if (kind === "IEND") return imageData && size === 0 && end === bytes.length ? "image/png" : null;
    }
    return null;
  }

  if (bytes.length >= 16 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
    let hasFrame = false;
    let offset = 2;
    while (offset + 4 < bytes.length && bytes[offset++] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (offset + 2 > bytes.length) return null;
      const size = bytes.readUInt16BE(offset);
      if (size < 2 || offset + size > bytes.length - 2) return null;
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        hasFrame = size >= 8 && bytes.readUInt16BE(offset + 3) > 0 && bytes.readUInt16BE(offset + 5) > 0;
      }
      if (marker === 0xda) return hasFrame && offset + size < bytes.length - 2 ? "image/jpeg" : null;
      offset += size;
    }
    return null;
  }

  if (bytes.length >= 24 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length) {
    let offset = 12;
    let frame = false;
    while (offset + 8 <= bytes.length) {
      const kind = bytes.toString("ascii", offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      if (kind === "VP8 " && size > 10 && bytes.toString("hex", offset + 11, offset + 14) === "9d012a") frame = true;
      if (kind === "VP8L" && size > 5 && bytes[offset + 8] === 0x2f) frame = true;
      offset += 8 + size + (size % 2);
    }
    if (frame && offset === bytes.length) return "image/webp";
  }
  return null;
}

export function validateCastTvPhoto(bytes: Buffer, expectedMime: string) {
  if (!CAST_TV_IMAGE_MIME.has(expectedMime)) {
    throw new Error("Export this image as JPG, PNG, or WebP before uploading to CAST-TV.");
  }
  const mimeType = inspectCastTvPhoto(bytes);
  if (mimeType !== expectedMime) {
    throw new Error("This photo is damaged or does not match its file type. Re-export it as JPG, PNG, or WebP and retry.");
  }
  const contentHash = createHash("sha256").update(bytes).digest("hex");
  return { mimeType, contentHash, originalHash: contentHash, displayReady: true };
}
