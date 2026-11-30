import { validateCastTvPhoto } from "@/lib/cast-tv/photo-bytes";
import { buildCastTvStoragePath } from "@/lib/cast-tv/media";
import { validateCastTvUpload } from "@/lib/cast-tv/mime";

export type NormalizedCastTvUpload = {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  mediaType: "image" | "video";
  fileSize: number;
  storagePath: string;
  contentHash?: string | null;
  pixelHash?: string | null;
  originalHash?: string | null;
  displayReady: boolean;
};

export async function normalizeCastTvUploadBytes(file: {
  name: string;
  type: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}): Promise<NormalizedCastTvUpload> {
  const { mediaType, mimeType } = validateCastTvUpload(file);
  const input = Buffer.from(await file.arrayBuffer());

  const photo = mediaType === "image" ? validateCastTvPhoto(input, mimeType) : null;
  return {
    buffer: input,
    mimeType: photo?.mimeType ?? mimeType,
    fileName: file.name,
    mediaType,
    fileSize: input.length,
    storagePath: buildCastTvStoragePath(file.name),
    contentHash: photo?.contentHash,
    originalHash: photo?.originalHash,
    displayReady: true
  };
}
