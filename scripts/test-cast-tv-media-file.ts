import assert from "node:assert/strict";
import sharp from "sharp";

async function main() {
  const base = "https://cast-tv-storage-fixture.invalid";
  const storagePath = "cast-tv/sample.jpg";
  const id = "sample";
  const jpeg = await sharp({
    create: { width: 128, height: 96, channels: 3, background: "#a75122" }
  }).jpeg({ quality: 72 }).toBuffer();
  const calls: string[] = [];
  const originalFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = base;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-only";

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      assert.equal(url.origin, base);
      assert.equal(init?.method ?? "GET", "GET");
      calls.push(url.pathname);
      if (url.pathname.endsWith("/library.json")) {
        return Response.json({ media: [{
          id, file_name: "sample.jpg", storage_path: storagePath, bucket: "lobby-slideshow",
          media_type: "image", mime_type: "image/jpeg", is_enabled: true, display_ready: true,
          created_at: "2026-11-30T00:00:00.000Z", updated_at: "2026-11-30T00:00:00.000Z"
        }] });
      }
      assert(url.pathname.endsWith(storagePath));
      return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg" } });
    };

    const { GET } = await import("../app/api/cast-tv/media/file/route");
    const response = await GET(new Request(`http://localhost/api/cast-tv/media/file?id=${id}`));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
    assert.deepEqual(calls, [
      "/storage/v1/object/public/lobby-slideshow/cast-tv/library.json",
      "/storage/v1/object/public/lobby-slideshow/cast-tv/sample.jpg"
    ]);
    console.log("CAST-TV returns the stored JPEG without re-encoding it.");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
