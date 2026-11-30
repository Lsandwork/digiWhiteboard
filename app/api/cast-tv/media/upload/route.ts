import { NextResponse } from "next/server";
import { writeAdminAuditLog } from "@/lib/admin/audit";
import { asCastTvFormFile } from "@/lib/cast-tv/form-file";
import { createCastTvMediaRecord, replaceCastTvMediaFile, uploadCastTvObject } from "@/lib/cast-tv/media";
import { CAST_TV_IMAGE_MAX_BYTES, CAST_TV_SERVER_UPLOAD_MAX_BYTES, mediaTypeForMime } from "@/lib/cast-tv/mime";
import { handleCastTvWrite } from "@/lib/cast-tv/route-handler";
import { getCastTvSupabase, CAST_TV_SUPABASE_UPLOAD_TIMEOUT_MS } from "@/lib/cast-tv/supabase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  return handleCastTvWrite(request, async (auth) => {
    if (Number(request.headers.get("content-length")) > CAST_TV_IMAGE_MAX_BYTES + 128 * 1024) {
      return NextResponse.json({ error: "Images must be 20MB or smaller." }, { status: 413 });
    }
    const form = await request.formData();
    const file = asCastTvFormFile(form.get("file"));
    if (!file) {
      return NextResponse.json({ error: "Choose a photo or video to upload." }, { status: 400 });
    }
    const mediaType = mediaTypeForMime(file.type, file.name);
    const maxBytes = mediaType === "image" ? CAST_TV_IMAGE_MAX_BYTES : CAST_TV_SERVER_UPLOAD_MAX_BYTES;
    if (file.size > maxBytes) {
      return NextResponse.json(
        { error: mediaType === "image" ? "Images must be 20MB or smaller." : "This file is too large for direct upload. Use the Marketing Dashboard to upload videos." },
        { status: 413 }
      );
    }

    const displayName = form.get("displayName") ? String(form.get("displayName")).trim() : null;
    const replaceId = form.get("replaceId") ? String(form.get("replaceId")).trim() : "";
    const { normalizeCastTvUploadBytes } = await import("@/lib/cast-tv/normalize-upload");
    const normalized = await normalizeCastTvUploadBytes(file);
    const supabase = getCastTvSupabase(CAST_TV_SUPABASE_UPLOAD_TIMEOUT_MS);

    const publish = form.get("publish") !== "false";
    const bucket = await uploadCastTvObject(supabase, normalized.storagePath, normalized.buffer, normalized.mimeType);

    const hashes = {
      contentHash: normalized.contentHash,
      pixelHash: normalized.pixelHash,
      originalHash: normalized.originalHash,
      displayReady: normalized.displayReady
    };

    const save = () => replaceId
      ? replaceCastTvMediaFile(supabase, replaceId, {
          fileName: normalized.fileName,
          mimeType: normalized.mimeType,
          fileSize: normalized.fileSize,
          storagePath: normalized.storagePath,
          bucket,
          ...hashes
        })
      : createCastTvMediaRecord(supabase, {
          fileName: normalized.fileName,
          mimeType: normalized.mimeType,
          fileSize: normalized.fileSize,
          storagePath: normalized.storagePath,
          displayName,
          bucket,
          isEnabled: publish,
          uploadedBy: auth.session?.adminUserId ?? null,
          uploadedByName: auth.session?.email ?? null,
          ...hashes
        });

    let media;
    try {
      media = await save();
    } catch (error) {
      // A failed response might follow a committed library write. Verify before removing.
      const { readStoredCastTvLibrary } = await import("@/lib/cast-tv/library-store");
      const library = await readStoredCastTvLibrary(supabase).catch(() => null);
      const committed = library?.media.find((item) => item.storage_path === normalized.storagePath && item.bucket === bucket);
      if (!committed) {
        if (library) await supabase.storage.from(bucket).remove([normalized.storagePath]).catch(() => undefined);
        throw error;
      }
      media = committed;
    }

    void writeAdminAuditLog({
      actorAdminId: auth.session?.adminUserId,
      actorEmail: auth.session?.email,
      action: replaceId ? "cast_tv.media.replaced" : "cast_tv.media.uploaded",
      targetType: "cast_tv_media",
      targetId: media.id,
      details: { file_name: media.file_name, media_type: media.media_type }
    });

    return NextResponse.json({ media });
  }, "Unable to save CAST-TV media.");
}
