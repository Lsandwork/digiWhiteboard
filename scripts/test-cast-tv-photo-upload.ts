import assert from "node:assert/strict";
import sharp from "sharp";

async function main() {
  const host = "https://cast-photo-fixture.invalid";
  process.env.NEXT_PUBLIC_SUPABASE_URL = host;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-only";
  process.env.ADMIN_SESSION_SECRET = "cast-photo-upload-test-only";

  const timestamp = "2026-11-30T00:00:00.000Z";
  const original = {
    id: "existing", file_name: "Existing campaign.jpg", storage_path: "cast-tv/existing.jpg",
    bucket: "lobby-slideshow", media_type: "image", mime_type: "image/jpeg",
    display_order: 1, is_enabled: true, display_ready: true, created_at: timestamp, updated_at: timestamp
  };
  let library = { media: [original], settings: { default_image_seconds: 15, updated_at: timestamp } };
  const objects = new Map<string, { data: Buffer; type: string }>();
  let failPhoto = false;
  let failLibrary = false;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin, host);
    const method = init?.method ?? "GET";
    if (!url.pathname.startsWith("/storage/v1/object/")) return Response.json([]);
    const key = decodeURIComponent(url.pathname.replace(/^\/storage\/v1\/object\/(?:public\/)?/, ""));
    if (method === "GET") {
      if (key.endsWith("/library.json")) return Response.json(library);
      const object = objects.get(key);
      return object ? new Response(new Uint8Array(object.data), { headers: { "content-type": object.type } })
        : Response.json({ message: "Object not found" }, { status: 404 });
    }
    if (method === "DELETE") {
      const { prefixes } = JSON.parse(String(init?.body));
      for (const path of prefixes) objects.delete(`${key}/${path}`);
      return Response.json([]);
    }
    assert.equal(method, "POST");
    const headers = new Headers(init?.headers);
    const body = init?.body;
    if (key.endsWith("/library.json")) {
      if (failLibrary) return Response.json({ message: "Fixture write failed" }, { status: 500 });
      library = JSON.parse(Buffer.from(body as Uint8Array).toString("utf8"));
    } else {
      if (failPhoto) return Response.json({ message: "Fixture storage failed" }, { status: 500 });
      const file = body instanceof FormData ? body.get("") : body;
      assert(file instanceof Blob);
      objects.set(key, { data: Buffer.from(await file.arrayBuffer()), type: file.type || headers.get("content-type") || "" });
    }
    return Response.json({ Key: key, Id: key });
  };

  try {
    const { ADMIN_SESSION_COOKIE, createAdminSessionToken } = await import("../lib/admin/session");
    const token = createAdminSessionToken({ email: "upload-fixture@example.invalid", role: "admin" });
    const headers = { cookie: `${ADMIN_SESSION_COOKIE}=${token}` };
    const { POST } = await import("../app/api/cast-tv/media/upload/route");
    const files = await import("../app/api/cast-tv/media/file/route");
    const { PATCH, DELETE } = await import("../app/api/cast-tv/media/[id]/route");
    const playlist = await import("../app/api/cast-tv/media/route");
    const root = "http://localhost";
    const upload = (name: string, type: string, bytes: Uint8Array<ArrayBuffer>, options: { auth?: boolean; publish?: boolean } = {}) => {
      const form = new FormData();
      form.set("file", new File([bytes], name, { type }));
      if (options.publish === false) form.set("publish", "false");
      return POST(new Request(root + "/api/cast-tv/media/upload", {
        method: "POST", body: form, headers: options.auth === false ? {} : headers
      }));
    };

    const images = [
      ["Fixture alpha PNG.png", "png", 640, 480, true],
      ["Fixture · 4K ad.png", "png", 3840, 2160, false],
      ["Fixture portrait.JPG", "jpeg", 1080, 1920, false],
      ["Fixture widescreen.webp", "webp", 1920, 1080, true]
    ] as const;
    let firstId = "";
    for (const [name, format, width, height, alpha] of images) {
      const bytes = Uint8Array.from(await sharp({
        create: { width, height, channels: alpha ? 4 : 3, background: { r: 90, g: 80, b: 70, alpha: 0.25 } }
      }).toFormat(format).toBuffer());
      const mime = `image/${format}`;
      if (!firstId) {
        assert.equal((await upload(name, mime, bytes, { auth: false })).status, 401);
        failPhoto = true;
        assert(!(await upload(name, mime, bytes)).ok);
        assert.equal(objects.size, 0);
        failPhoto = false;
        failLibrary = true;
        assert(!(await upload(name, mime, bytes)).ok);
        assert.equal(objects.size, 0);
        failLibrary = false;
      }
      const response = await upload(name, mime, bytes, { publish: false });
      const { media, error } = await response.json();
      assert.equal(response.status, 200, error);
      assert.equal(media.is_enabled, false);
      const result = await files.GET(new Request(root + `/api/cast-tv/media/file?id=${media.id}&kind=thumb&fallback=1`));
      assert.equal(result.headers.get("content-type"), mime);
      assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
      const info = await sharp(bytes).metadata();
      assert.deepEqual([info.width, info.height, info.hasAlpha], [width, height, alpha]);
      assert.equal(objects.size, images.findIndex(([key]) => key === name) + 1);
      const duplicate = await upload(name, mime, bytes);
      assert(!duplicate.ok);
      assert.match((await duplicate.json()).error, /already on CAST-TV/);
      assert.equal(objects.size, images.findIndex(([key]) => key === name) + 1);
      firstId ||= media.id;
    }
    assert(!(await upload("broken.png", "image/png", Uint8Array.of(1, 2))).ok);
    assert(!(await upload("unsupported.txt", "text/plain", Uint8Array.of(1, 2))).ok);
    assert.equal((await upload("oversize.png", "image/png", new Uint8Array(20 * 1024 * 1024 + 1))).status, 413);
    const getPlaylist = () => playlist.GET(new Request(root + "/api/cast-tv/media?playlist=1")).then((res) => res.json());
    assert.deepEqual((await getPlaylist()).playlist.map((item: { id: string }) => item.id), [original.id]);
    const context = { params: Promise.resolve({ id: firstId }) };
    const published = await PATCH(new Request(root + "/api/cast-tv/media/" + firstId, {
      method: "PATCH", body: JSON.stringify({ is_enabled: true }), headers
    }), context);
    assert.equal(published.status, 200);
    assert.deepEqual((await getPlaylist()).playlist.map((item: { id: string }) => item.id), [original.id, firstId]);
    assert.equal((await DELETE(new Request(root + "/api/cast-tv/media/" + firstId, { method: "DELETE", headers }), context)).status, 200);
    assert.deepEqual((await getPlaylist()).playlist.map((item: { id: string }) => item.id), [original.id]);
    assert.deepEqual(library.media[0], { ...library.media[0], id: original.id, storage_path: original.storage_path, is_enabled: true, display_order: 1 });
    console.log("CAST-TV photo upload integration passed with real PNG, transparent PNG, 4K PNG, JPEG, and WebP bytes.");
  } finally {
    globalThis.fetch = oldFetch;
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
