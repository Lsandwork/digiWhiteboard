import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium } from "playwright";
import sharp from "sharp";

const { outputFiles } = await build({
  stdin: {
    contents: 'import { uploadCastTvMedia } from "./lib/cast-tv/upload-client"; window.uploadPhoto = uploadCastTvMedia;',
    resolveDir: process.cwd()
  },
  bundle: true, write: false, platform: "browser"
});
const original = await sharp({
  create: { width: 3840, height: 2160, channels: 4, background: { r: 240, g: 20, b: 50, alpha: 0.2 } }
}).png().toBuffer();
let requests = 0;
let fixtureError;
const server = createServer(async (request, response) => {
  if (request.url === "/") {
    response.setHeader("content-type", "text/html");
    return response.end('<!doctype html><title>CAST-TV test fixture</title><script src="/app.js"></script>');
  }
  if (request.url === "/app.js") {
    response.setHeader("content-type", "text/javascript");
    return response.end(outputFiles[0].text);
  }
  if (request.url !== "/api/cast-tv/media/upload") {
    response.writeHead(404);
    return response.end();
  }
  try {
    requests++;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (requests === 1) {
      response.writeHead(200, { "content-length": "32" });
      response.write("partial");
      setTimeout(() => response.destroy(), 50);
      return;
    }
    const multipart = await new Request("http://127.0.0.1/api/cast-tv/media/upload", {
      method: "POST",
      headers: { "content-type": request.headers["content-type"] },
      body: Buffer.concat(chunks)
    }).formData();
    assert.equal(multipart.get("publish"), "false");
    const uploaded = multipart.get("file");
    assert.equal(uploaded.name, "Canva · fixture.png");
    assert.equal(uploaded.type, "image/png");
    assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), original);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ media: { id: "fixture-photo" } }));
  } catch (error) {
    fixtureError = error;
    response.writeHead(500);
    response.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CAST_TV_CHROME_CHANNEL ? { channel: process.env.CAST_TV_CHROME_CHANNEL } : {})
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const submit = (bytes) => page.evaluate(async (data) => {
    const progress = [];
    const file = new File([Uint8Array.from(data)], "Canva · fixture.png", { type: "image/png" });
    try {
      const media = await window.uploadPhoto(file, undefined, (value) => progress.push(value), false);
      return { id: media.id, progress };
    } catch (error) {
      return { error: error.message, progress };
    }
  }, [...bytes]);
  assert.match((await submit(Uint8Array.of(1, 2))).error, /could not be opened/);
  assert.equal(requests, 0);
  const interrupted = await submit(original);
  assert.match(interrupted.error, /connection was interrupted/);
  assert(!interrupted.progress.includes(100));
  const completed = await submit(original);
  if (fixtureError) throw fixtureError;
  assert.equal(completed.id, "fixture-photo");
  assert(completed.progress.includes(85));
  assert.equal(completed.progress.at(-1), 100);
  assert.equal(requests, 2);
  console.log("Chrome accepted a real transparent 4K PNG and retried an interrupted multipart upload without changing its bytes.");
} finally {
  await browser?.close();
  server.close();
}
