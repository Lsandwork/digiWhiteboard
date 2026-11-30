import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import sharp from "sharp";

const baseUrl = process.env.CAST_TV_TEST_URL ?? "http://127.0.0.1:4189";
assert(["127.0.0.1", "localhost"].includes(new URL(baseUrl).hostname));
const screenshots = process.env.CAST_TV_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CAST_TV_CHROME_CHANNEL ? { channel: process.env.CAST_TV_CHROME_CHANNEL } : {})
});

try {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const playlist = ["one", "two", "three"].map((id) => ({
    id, displayName: id, mediaType: "image",
    src: `/api/cast-tv/media/file?id=${id}`,
    imageDisplaySeconds: 5, durationSeconds: null, updatedAt: "2026-11-30T00:00:00.000Z"
  }));
  const photos = await Promise.all(["#983019", "#b1a719", "#153988"].map((background) =>
    sharp({ create: { width: 1920, height: 1080, channels: 3, background } }).jpeg().toBuffer()
  ));
  let recoverSecond = false;
  let releaseThird;
  const thirdReady = new Promise((resolve) => { releaseThird = resolve; });
  const errors = [];
  let documentRequests = 0;
  const requests = new Map();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.isNavigationRequest() && !request.redirectedFrom()) documentRequests++;
  });
  await page.route("**/api/cast-tv/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/media")) return route.fulfill({ json: { playlist } });
    if (url.pathname.endsWith("/settings")) return route.fulfill({ json: { castHardReloadNonce: 42 } });
    if (url.pathname.endsWith("/heartbeat")) return route.fulfill({ status: 204 });
    const id = url.searchParams.get("id");
    requests.set(id, (requests.get(id) ?? 0) + 1);
    if (id === "two" && !recoverSecond) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    if (id === "three") await thirdReady;
    return route.fulfill({
      contentType: "image/jpeg",
      body: photos[playlist.findIndex((item) => item.id === id)]
    });
  });
  let nonceChecks = 0;
  await page.route("**/api/display/hard-refresh", (route) => route.fulfill({
    json: { nonce: nonceChecks++ % 2 === 0 ? 42 : 0 }
  }));

  const active = page.locator(".cast-tv-slide.is-active[aria-hidden=false] img");
  const waitForSlide = (id) => page.waitForFunction(
    (wanted) => [...document.querySelectorAll(".cast-tv-slide.is-active[aria-hidden=false] img")]
      .some((image) => new URL(image.src).searchParams.get("id") === wanted && image.naturalWidth === 1920),
    id,
    { timeout: 16_000 }
  );
  await page.goto(new URL("/cast-tv", baseUrl).href, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  await waitForSlide("one");
  await page.waitForRequest((request) => request.url().includes("id=three"), { timeout: 10_000 });
  assert.equal(await active.count(), 1);
  assert.match(await active.getAttribute("src"), /id=one/);
  assert.equal(requests.get("two"), 1);
  if (screenshots) await page.screenshot({ path: `${screenshots}/held-slide.png`, animations: "disabled" });
  releaseThird();
  await waitForSlide("three");
  recoverSecond = true;
  await waitForSlide("one");
  await waitForSlide("two");
  assert.equal(await active.count(), 1);
  assert.equal(documentRequests, 1);
  assert.equal(await page.evaluate(() => performance.timeOrigin), documentStart);
  assert.deepEqual(errors, []);
  assert.equal(requests.get("two"), 2);
  if (screenshots) await page.screenshot({ path: `${screenshots}/recovered-slide.png`, animations: "disabled" });
  console.log("CAST-TV retains the current photo through HTTP 503 and a slow decode, resumes in order, and retries the recovered photo.");
} finally {
  await browser.close();
}
