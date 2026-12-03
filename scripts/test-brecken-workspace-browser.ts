/**
 * Local browser acceptance against the real admin shell and workspace.
 * Assessment, dog directory, and account responses are synthetic fixtures.
 * Usage: BRECKEN_KIT=/path/to/brecken-kit node --import tsx scripts/test-brecken-workspace-browser.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { createServer as serveHttp } from "node:http";
import { once } from "node:events";
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import postcss from "postcss";
import tailwind from "tailwindcss";
import { DEFAULT_ADMIN_SETTINGS } from "../lib/admin/settings";
import { defaultLobbySettings } from "../lib/lobby/settings";
import { defaultStaffSettings } from "../lib/staff/settings";
import type { BreckenAssessmentSummary } from "../lib/brecken/types";

const sizes = [[1586, 992], [1440, 900], [1024, 768], [390, 844]];
const regionSelectors: Record<string, string> = {
  "sidebar-reference": ".admin-sidebar",
  "hero-reference": ".bk-hero",
  "upload-art-reference": ".bk-upload-art",
  "workspace-reference": ".bk-workcard",
  "capabilities-reference": ".bk-capabilities",
  "quick-actions-reference": ".bk-quick",
  "recent-reference": ".bk-recent",
  "trends-reference": ".bk-trends",
  "insights-reference": ".bk-insights"
};
const dog = { id: "3f52769a-5422-45f5-a3ee-927b3e413551", name: "Fixture Dog", breed: "Mixed breed" };
const session = {
  authenticated: true,
  username: "workspace-fixture@example.invalid",
  role: "super_admin",
  adminUserId: "00000000-0000-4000-8000-0000000000b1"
};
const fixtureDashboard = {
  board: "staff", username: session.username, fullName: "Fixture Operator",
  session: { email: session.username, role: session.role },
  admin_settings: DEFAULT_ADMIN_SETTINGS, lobby_settings: defaultLobbySettings, staff_settings: defaultStaffSettings,
  promotions: [], active_checkouts: 0, lobby_checkouts_count: 0, sync_status: "ready", last_synced_at: null,
  data_source: "Local fixture", webhook_url: "", events: [], failed_events: [], staff_dogs: []
};
const timestamp = new Date().toISOString();
const fixtureAssessment: BreckenAssessmentSummary = {
  id: "fixture-assessment-001", concern: "Fixture input for browser testing.", dogExternalId: dog.id,
  dogName: dog.name, analysisMode: "text", status: "analyzed", createdAt: timestamp,
  summary: "Synthetic assessment response.", observations: ["Synthetic observation."],
  limitations: ["Fixture data."], actions: ["Continue recording observations."],
  urgency: "monitor", followUp: "What else did you observe?", media: [], messages: []
};

async function unusedPort() {
  const socket = createServer();
  await new Promise<void>((ok, fail) => {
    socket.once("error", fail);
    socket.listen(0, "127.0.0.1", ok);
  });
  const address = socket.address();
  assert(address && typeof address === "object");
  await new Promise<void>((ok, fail) => socket.close((error) => error ? fail(error) : ok()));
  return address.port;
}

async function compareDesktop(outputDir: string, kit: string, geometry: Record<string, number[] | null>, mainOnly = false) {
  let reference = await readFile(join(kit, "references/approved-dashboard.png"));
  let actual = await readFile(join(outputDir, "1586x992.png"));
  const { width: nativeWidth, height } = await sharp(reference).metadata();
  assert(nativeWidth && height, "Approved desktop reference is missing dimensions.");
  const origin = mainOnly ? 228 : 0;
  const width = nativeWidth - origin;
  if (origin) {
    const region = { left: origin, top: 0, width, height };
    [reference, actual] = await Promise.all([
      sharp(reference).extract(region).png().toBuffer(), sharp(actual).extract(region).png().toBuffer()
    ]);
  }
  const sideBySide = await sharp({ create: { width: width * 2, height, channels: 3, background: "white" } })
    .composite([{ input: reference, top: 0, left: 0 }, { input: actual, top: 0, left: width }])
    .png().toFile(join(outputDir, "desktop-reference-left-implementation-right.png"));
  assert.equal(sideBySide.width, width * 2);
  const ref = await sharp(reference).removeAlpha().raw().toBuffer();
  const rendered = await sharp(actual).removeAlpha().raw().toBuffer();
  assert.equal(ref.length, rendered.length);
  const overlay = Buffer.alloc(ref.length);
  const delta = Buffer.alloc(ref.length);
  for (let i = 0; i < ref.length; i++) {
    overlay[i] = Math.round((ref[i] + rendered[i]) / 2);
    delta[i] = Math.min(255, Math.abs(ref[i] - rendered[i]) * 3);
  }
  await Promise.all([
    sharp(overlay, { raw: { width, height, channels: 3 } }).png().toFile(join(outputDir, "desktop-overlay.png")),
    sharp(delta, { raw: { width, height, channels: 3 } }).png().toFile(join(outputDir, "desktop-amplified-difference.png"))
  ]);
  const layout = JSON.parse(await readFile(join(kit, "spec/layout.json"), "utf8")) as {
    reference_size: [number, number]; regions: Record<string, number[]>;
  };
  const [refWidth, refHeight] = layout.reference_size;
  return Object.fromEntries(Object.entries(layout.regions).filter(([label]) => !mainOnly || label !== "sidebar-reference").map(([label, region]) => {
    const target = region.map((axis, i) => i % 2 ? Math.round(axis * height / refHeight) :
      Math.max(origin, Math.round(axis * nativeWidth / refWidth)));

    const actualEdges = geometry[label];
    const [left, top, right, bottom] = target;
    let difference = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const offset = (y * width + x - origin) * 3;
        for (let channel = 0; channel < 3; channel++) difference += Math.abs(ref[offset + channel] - rendered[offset + channel]);
      }
    }
    return [label, { target, actual: actualEdges, edgeDelta: actualEdges?.map((edge, i) => edge - target[i]) ?? null,
      meanAbsolutePixelDifference: Math.round(difference * 10 / (3 * (right - left) * (bottom - top))) / 10 }];
  }));
}

async function startComponentFixture(port: number, withShell: boolean) {
  const layout = await readFile(resolve("app/layout.tsx"), "utf8");
  const shellStyles = [...layout.matchAll(/^import "([^"]+\.css)";/gm)]
    .map((match) => `import ${JSON.stringify(resolve("app", match[1]))};`).join("\n");
  const shell = `import { useState } from "react";
    import { AdminShell } from "./components/admin/AdminShell";
    import { ThemeProvider } from "./components/theme/ThemeProvider";
    import { ToastProvider } from "./components/admin/ui/ToastProvider";
    function Fixture() {
      const [tab, setTab] = useState("brecken");
      const [board, setBoard] = useState("staff");
      function selectTab(value) { setTab(value); }
      return <ThemeProvider><ToastProvider>
        <AdminShell board={board} tab={tab} role="super_admin" username="workspace-fixture@example.invalid"
          displayName="Fixture Operator" displayLabel="Super Admin" savedLabel="All changes saved"
          onBoardChange={setBoard} onTabChange={selectTab} onOpenHelp={() => selectTab("help")}
          onRefresh={() => {}} onPreviewLive={() => {}} onOpenBoard={() => {}} onLogout={() => {}}
          canUseBoardSwitcher canSeeAdminUtilities showPreview={false}>
          {tab === "brecken" ? <BreckenWorkspace /> : <p aria-label="Synthetic navigation state">Opened: {tab}</p>}
        </AdminShell>
      </ToastProvider></ThemeProvider>;
    }`;
  const fixtureModules: Record<string, string> = {
    crypto: 'export const createHash = () => { throw Error("Server crypto called in browser fixture"); }; export const timingSafeEqual = createHash; export default { randomBytes: createHash };',
    "next/image": 'export default function Image({priority, fill, unoptimized, loader, placeholder, blurDataURL, ...props}) { return <img {...props} />; }',
    "next/link": 'export default function Link({href, prefetch, replace, scroll, shallow, ...props}) { return <a href={typeof href === "string" ? href : href.pathname} {...props} />; }',
    "next/navigation": 'export const useRouter = () => ({push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}}); export const usePathname = () => window.location.pathname; export const useSearchParams = () => new URLSearchParams(window.location.search);'
  };
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx",
      contents: `import { createRoot } from "react-dom/client";
        ${withShell ? shellStyles : ""}
        import { BreckenWorkspace } from "./components/brecken/BreckenWorkspace";
        ${withShell ? shell : ""}
        createRoot(document.getElementById("fixture")).render(${withShell ? "<Fixture />" : "<BreckenWorkspace />"});`
    },
    outdir: "/unused", external: ["/assets/*"], bundle: true, write: false, platform: "browser", jsx: "automatic",
    plugins: [{ name: "fixture-next-adapter", setup(bundle) {
      bundle.onResolve({ filter: /^(crypto|next\/(image|link|navigation))$/ }, (args) => ({ path: args.path, namespace: "next-fixture" }));
      bundle.onLoad({ filter: /.*/, namespace: "next-fixture" }, (args) => ({ contents: fixtureModules[args.path], resolveDir: process.cwd(), loader: "jsx" }));
    } }],
    define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' }
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"));
  const style = bundle.outputFiles.find((file) => file.path.endsWith(".css"));
  assert(script && style);
  const css = withShell ? (await postcss([tailwind()]).process(style.text, { from: resolve("app/globals.css") })).css : style.text;
  const publicDir = resolve("public");
  const server = serveHttp(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/fixture.js") return response.writeHead(200, { "Content-Type": "text/javascript" }).end(script.contents);
    if (url.pathname === "/fixture.css") return response.writeHead(200, { "Content-Type": "text/css" }).end(css);
    const asset = resolve(publicDir, "." + decodeURIComponent(url.pathname));
    const types: Record<string, string> = { webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", svg: "image/svg+xml", ico: "image/x-icon" };
    const mime = types[asset.split(".").at(-1) ?? ""];
    if (asset.startsWith(publicDir + "/") && mime) {
      try {
        const bytes = await readFile(asset);
        return response.writeHead(200, { "Content-Type": mime }).end(bytes);
      } catch { return response.writeHead(404).end(); }
    }
    return response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html>
      <html lang="en" data-theme="light" data-platform="ruffops" style="--ruffops-font:Inter,ui-sans-serif,system-ui,sans-serif"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Brecken component fixture — synthetic data</title>
      <link rel="stylesheet" href="/fixture.css">
      ${withShell ? "" : `<style>* {box-sizing:border-box} body {margin:0;font-family:Arial,sans-serif} :where(button,fieldset,legend) {margin:0;border:0;background:transparent} .sr-only {position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)} @media(min-width:1280px){#fixture {margin-left:228px}}</style>`}
      <div id="fixture"></div><script src="/fixture.js"></script></html>`);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return () => new Promise<void>((done) => {
    server.close(() => done());
    server.closeAllConnections();
  });
}

async function main() {
  const kit = process.env.BRECKEN_KIT;
  assert(kit, "Set BRECKEN_KIT to the extracted brecken-kit directory.");
  const outputDir = resolve(process.env.BRECKEN_EVIDENCE_DIR ?? "/tmp/brecken-visual-evidence");
  await mkdir(outputDir, { recursive: true });
  const nextEnvFile = resolve("next-env.d.ts");
  const originalNextEnv = await readFile(nextEnvFile, "utf8");
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const secret = randomBytes(32).toString("hex");
  process.env.ADMIN_SESSION_SECRET = secret;
  const { ADMIN_SESSION_COOKIE, createAdminSessionToken } = await import("../lib/admin/session");
  const value = createAdminSessionToken({
    email: session.username,
    role: session.role,
    adminUserId: session.adminUserId
  });
  const componentOnly = process.env.BRECKEN_COMPONENT_ONLY === "1";
  const withShell = process.env.BRECKEN_SHELL_FIXTURE === "1";
  const standalone = componentOnly || withShell;
  const mode = withShell ? "Synthetic AdminShell fixture with local Next adapters" : componentOnly
    ? "Standalone component fixture; desktop main region at x=228; shell absent" : "Full local admin shell fixture";
  const stop = standalone ? await startComponentFixture(port, withShell) : (() => {
    const server = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ADMIN_SESSION_SECRET: secret, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    server.stdout.pipe(process.stdout);
    server.stderr.pipe(process.stderr);
    return async () => {
      if (server.exitCode === null && server.signalCode === null) {
        server.kill();
        await Promise.race([once(server, "exit"), new Promise((done) => setTimeout(done, 3000))]);
      }
      const generatedNextEnv = await readFile(nextEnvFile, "utf8");
      if (generatedNextEnv === originalNextEnv.replaceAll("./.next/types/", "./.next/dev/types/")) {
        await writeFile(nextEnvFile, originalNextEnv);
      }
    };
  })();
  console.log(`Starting ${mode} at ${base}.`);
  const channel = process.env.BRECKEN_CHROME_CHANNEL;
  const browser = await chromium.launch({
    ...(channel ? { channel } : {}),
    args: ["--disable-gpu", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
  }).catch(async (error) => {
    await stop();
    throw error;
  });
  let assessments: BreckenAssessmentSummary[] = [];
  const validPng = await sharp({ create: { width: 24, height: 24, channels: 4, background: "#9354fa" } }).png().toBuffer();
  let submissions = 0;
  const attemptIds: string[] = [];
  let fixtureError: unknown;
  const checks: string[] = [];
  try {
    const context = await browser.newContext({ deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "reduce" });
    await context.addInitScript((origin) => {
      if (window.location.origin === origin && !localStorage.getItem("fitdog_theme_preference")) {
        localStorage.setItem("fitdog_theme_preference", "light");
      }
    }, base);
    await context.addCookies([{ name: ADMIN_SESSION_COOKIE, value, url: base, httpOnly: true }]);
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      const imageSource = url.searchParams.get("url");
      if (url.pathname === "/_next/image" && imageSource && !imageSource.startsWith("/")) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      try {
        if (url.pathname === "/api/admin/session") return await route.fulfill({ json: session });
        if (url.pathname === "/api/admin/login") {
          const payload = request.postDataJSON();
          assert.equal(payload.unlockOnly, true);
          assert.equal(payload.username, session.username);
          return await route.fulfill({ status: payload.password === "fixture-unlock" ? 200 : 401, json: {} });
        }
        if (url.pathname === "/api/admin/ops-command-center") return await route.fulfill({ json: {
          dogs: url.searchParams.get("q")?.toLowerCase().includes("fixture") ? [dog] : []
        } });
        if (url.pathname === "/api/admin/dashboard") return await route.fulfill({ json: fixtureDashboard });
        if (url.pathname === "/api/admin/notification-bell") return await route.fulfill({ json: {
          recent: [], walkAlerts: [], unreadCount: 0, walkAlertCount: 0, walkDueCount: 0,
          walkOverdueCount: 0, badgeCount: 0, hasUrgent: false
        } });
        if (url.pathname === "/api/brecken/dogs") return await route.fulfill({ json: { dogs: [dog] } });
        if (url.pathname === `/api/brecken/dogs/${dog.id}/photo`) return await route.fulfill({ status: 200, contentType: "image/png", body: validPng });
        if (url.pathname === "/api/brecken/assessments") return await route.fulfill({ json: { assessments, error: null } });
        if (url.pathname === "/api/brecken/analyze") {
          submissions++;
          const body = request.postDataBuffer();
          assert(body);
          const data = await new Request(request.url(), { method: request.method(), headers: request.headers(), body: new Uint8Array(body) }).formData();
          assert.equal(data.get("dogExternalId"), dog.id);
          assert.match(String(data.get("concern")), /Fixture observation/);
          const media = data.get("media");
          assert(media && typeof media !== "string");
          const bytes = Buffer.from(await media.arrayBuffer());
          const isVideo = media.type.startsWith("video/");
          if (isVideo) {
            assert(bytes.length > 100, "Recorded video data is empty.");
            assert(media.type === "video/mp4" ? bytes.subarray(4, 8).toString() === "ftyp" : bytes.readUInt32BE(0) === 0x1a45dfa3);
          } else assert.deepEqual(bytes, validPng);
          attemptIds.push(String(data.get("submissionId")));
          if (submissions === 1) return route.abort("connectionreset");
          const item = { ...fixtureAssessment, analysisMode: "mixed" as const, focusAreas: ["behavior" as const] };
          if (isVideo) return await route.fulfill({ json: { ...item, id: "fixture-video", summary: "Synthetic video assessment response." } });
          assessments = [item, {
            ...fixtureAssessment, id: "fixture-assessment-002", summary: "Earlier synthetic assessment response.",
            createdAt: new Date(Date.now() - 86_400_000).toISOString(), focusAreas: ["mobility"]
          }];
          return await route.fulfill({ json: item });
        }
        if (url.pathname === `/api/brecken/assessments/${fixtureAssessment.id}/messages`) {
          assessments[0].messages = [{ id: "fixture-follow-up", authorType: "brecken", content: "Synthetic follow-up response.", createdAt: timestamp }];
          return await route.fulfill({ json: { reply: "Synthetic follow-up response." } });
        }
        if (url.pathname === `/api/brecken/assessments/${fixtureAssessment.id}`) return await route.fulfill({ json: assessments[0] });
        return await route.fulfill({ json: {} });
      } catch (error) {
        fixtureError = error;
        return route.fulfill({ status: 500, json: { error: "Fixture assertion failed." } });
      }
    });
    const page = await context.newPage();
    console.log("Browser context ready.");
    page.setDefaultTimeout(35_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.message));
    let desktop: Record<string, number[] | null> = {};
    const measurements = [];
    await page.setViewportSize({ width: 1586, height: 992 });
    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        await new Promise<void>((accept, reject) => {
          const probe = createConnection({ host: "127.0.0.1", port }, () => { probe.end(); accept(); });
          probe.once("error", reject);
        });
        break;
      } catch (error) {
        if (attempt === 79) throw error;
      }
      await new Promise((done) => setTimeout(done, 250));
    }
    const dashboardUrl = `${base}/admin?board=staff&tab=brecken`;
    if (!standalone) {
      const unauthenticated = await fetch(dashboardUrl, { redirect: "manual", signal: AbortSignal.timeout(240000) });
      assert.equal(unauthenticated.status, 307);
      assert.equal(new URL(unauthenticated.headers.get("location") ?? "", base).pathname, "/admin/login");
      checks.push("Main application middleware redirected an unauthenticated Brecken visit to sign-in.");
    }
    console.log("Opening the workspace.");
    await page.goto(dashboardUrl, { waitUntil: "domcontentloaded", timeout: 240000 });
    console.log(`Workspace HTML ready at ${new URL(page.url()).pathname}.`);
    await page.locator(".bk-workcard").waitFor({ timeout: 60000 });
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const navIconEvidence = process.env.BRECKEN_NAV_ICON_EVIDENCE;
    if (navIconEvidence === "before" || navIconEvidence === "after") {
      const sidebar = page.locator(".admin-sidebar");
      const row = sidebar.getByRole("button", { name: "Brecken AI", exact: true });
      const icon = row.locator(".admin-nav-item__icon img, svg.admin-nav-item__icon");
      const geometry = [];
      async function capture(label: string) {
        await row.waitFor({ state: "visible" });
        await row.scrollIntoViewIfNeeded();
        if (navIconEvidence === "after") await icon.evaluate((image) => (image as HTMLImageElement).decode());
        const rendered = await icon.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const image = element instanceof HTMLImageElement ? element : null;
          return { width: rect.width, height: rect.height, imageWidth: image?.naturalWidth,
            imageHeight: image?.naturalHeight, path: image?.getAttribute("src"), filter: style.filter };
        });
        if (navIconEvidence === "after") {
          assert.deepEqual(rendered, { width: 24, height: 24, imageWidth: 277, imageHeight: 271,
            path: "/assets/brecken/brecken-nav-icon.png", filter: "none" });
        } else {
          assert.equal(rendered.path, undefined);
        }
        geometry.push({ label, ...rendered });
        await sidebar.screenshot({ path: join(outputDir, `${navIconEvidence}-${label}.png`), animations: "disabled", timeout: 90000 });
      }
      await capture("desktop-light");
      await row.hover();
      await capture("desktop-hover");
      await row.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      assert.equal(await row.evaluate((element) => element.matches(":focus-visible")), true);
      await capture("desktop-focus");
      await sidebar.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
      await sidebar.locator(".admin-nav-item").first().waitFor();
      await capture("desktop-collapsed");
      await sidebar.getByRole("button", { name: "Expand sidebar", exact: true }).click();
      const themeControl = page.getByRole("combobox", { name: "Theme", exact: true }).filter({ visible: true });
      await themeControl.selectOption("dark");
      await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
      await capture("desktop-dark");
      const adminLink = page.getByRole("button", { name: "Super Admin", exact: true });
      await adminLink.click();
      await page.getByLabel("Synthetic navigation state").waitFor();
      await capture("desktop-inactive");
      await row.focus();
      await page.keyboard.press("Enter");
      await page.locator(".bk-workcard").waitFor();
      for (const [width, height, label] of [[1024, 768, "tablet"], [390, 844, "mobile"]] as const) {
        await page.setViewportSize({ width, height });
        await page.getByRole("button", { name: "Open navigation menu", exact: true }).filter({ visible: true }).click();
        await capture(label + "-drawer");
        await row.click();
        await page.locator(".admin-sidebar--open").waitFor({ state: "hidden" });
        await page.locator(".bk-workcard").waitFor();
      }
      await writeFile(join(outputDir, `${navIconEvidence}-geometry.json`), JSON.stringify(geometry, null, 2));
      assert.deepEqual(runtimeErrors, [], "Uncaught browser errors");
      return;
    }

    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      const geometry = await page.evaluate((selectors) => Object.fromEntries(Object.entries(selectors).map(([key, selector]) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return [key, rect ? [rect.left, rect.top, rect.right, rect.bottom].map(Math.round) : null];
      })), regionSelectors);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(scrollWidth <= width, `Horizontal overflow at ${width} × ${height}: ${scrollWidth}`);
      measurements.push({ width, height, scrollWidth, geometry });
      if (width === 1586) desktop = geometry;
      if (process.env.BRECKEN_SKIP_CAPTURES !== "1") {
        await page.screenshot({ path: join(outputDir, `${width}x${height}.png`), animations: "disabled", timeout: 90_000 });
      }
    }
    const visual = process.env.BRECKEN_SKIP_CAPTURES === "1" ? null : await compareDesktop(outputDir, kit, desktop, componentOnly);
    await writeFile(join(outputDir, "visual-measurements.json"), JSON.stringify({ mode, data: "Synthetic only", measurements, visual }, null, 2));
    if (process.env.BRECKEN_SKIP_CAPTURES !== "1") console.log(`Four viewport captures written to ${outputDir}.`);
    checks.push(`${mode} rendered without horizontal overflow at four viewports.`);
    if (process.env.BRECKEN_VISUAL_ONLY === "1") {
      assert.deepEqual(runtimeErrors, [], "Uncaught browser errors");
      return;
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const workspace = page.locator(".brecken-workspace");
    const workcard = workspace.locator(".bk-workcard");
    const tabs = workcard.getByRole("navigation", { name: "Brecken workspace", exact: true });
    const theme = page.getByRole("combobox", { name: "Theme", exact: true }).filter({ visible: true });
    if (await theme.count()) {
      await theme.selectOption("dark");
      await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
      await theme.selectOption("light");
      await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
      checks.push("The existing theme switch updated the workspace between dark and light.");
    }
    const globalSearch = page.getByTitle(/Search RuffOps/).filter({ visible: true });
    if (await globalSearch.count()) {
      await globalSearch.click();
      const query = page.getByPlaceholder("Search dogs, owners, or services...");
      await query.fill("fixture");
      await page.getByRole("heading", { name: "Search RuffOps" }).waitFor();
      await page.getByText("Fixture Dog", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await query.waitFor({ state: "hidden" });
      checks.push("Existing global search opened, presented a synthetic dog result, and closed with Escape.");
    }
    const lock = page.getByRole("button", { name: "Lock", exact: true }).filter({ visible: true });
    if (await lock.count()) {
      await lock.click();
      const locked = page.getByRole("heading", { name: "RuffOps Locked", exact: true });
      await locked.waitFor();
      const password = page.getByPlaceholder("Password", { exact: true });
      const unlock = page.getByRole("button", { name: "Unlock RuffOps", exact: true });
      await password.fill("incorrect-synthetic-password");
      await unlock.click();
      await page.getByText("Unlock failed. Check password.").waitFor();
      await password.fill("fixture-unlock");
      await unlock.click();
      await locked.waitFor({ state: "hidden" });
      checks.push("Existing lock overlay refused an invalid synthetic password and unlocked after fixture acceptance.");
    }
    const desktopBell = page.getByRole("button", { name: "Notifications", exact: true }).filter({ visible: true });
    if (await desktopBell.count()) {
      await desktopBell.click();
      const dialog = page.getByRole("dialog", { name: "Notifications", exact: true });
      await dialog.waitFor();
      const box = await dialog.boundingBox();
      assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1441 && box.y + box.height <= 901);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      checks.push("Existing notification overlay fit the desktop viewport and closed with Escape.");
    }
    const mobileNav = page.getByRole("button", { name: "Open navigation menu", exact: true });
    await page.setViewportSize({ width: 390, height: 844 });
    if (await mobileNav.count()) {
      await mobileNav.click();
      const sidebar = page.locator(".admin-sidebar--open");
      await sidebar.getByRole("button", { name: "Brecken AI", exact: true }).click();
      await sidebar.waitFor({ state: "hidden" });
      await workspace.waitFor();
      checks.push("Mobile admin navigation opened and returned to Brecken.");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const mobileUpload = workspace.getByRole("button", { name: "Upload from Mobile", exact: true });
    await mobileUpload.click();
    const mobileLink = workspace.getByRole("link", { name: "Open Brecken AI", exact: true });
    assert.equal(await mobileLink.getAttribute("href"), "/admin?board=staff&tab=brecken");
    await workspace.getByRole("img", { name: "QR code for the signed-in Brecken AI workspace" }).waitFor();
    await mobileUpload.click();
    await mobileLink.waitFor({ state: "hidden" });
    checks.push("Mobile upload displayed a real QR code and the regular authenticated workspace URL without an embedded credential.");
    const media = workspace.locator('input[type="file"]').first();
    await media.setInputFiles({ name: "unsupported.txt", mimeType: "text/plain", buffer: Buffer.from("unsupported") });
    await workspace.getByRole("alert").waitFor();
    assert.equal(submissions, 0);
    const takePhoto = workspace.getByRole("button", { name: "Take Photo", exact: true });
    const recordVideo = workspace.getByRole("button", { name: "Record Video", exact: true });
    await page.evaluate(`Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: () => Promise.reject(new DOMException("Fixture permission denial", "NotAllowedError")), configurable: true
    }); undefined`);
    await takePhoto.click();
    const camera = page.getByRole("dialog", { name: "Take Photo", exact: true });
    await camera.getByText(/access was denied/i).waitFor();
    await camera.getByRole("button", { name: "Close camera", exact: true }).click();
    await page.evaluate(() => Reflect.deleteProperty(navigator.mediaDevices, "getUserMedia"));
    await takePhoto.click();
    await camera.getByText("Position the dog in the camera frame.").waitFor();
    await page.waitForFunction(() => (document.querySelector("dialog video") as HTMLVideoElement | null)?.videoWidth);
    await camera.getByRole("button", { name: "Capture photo" }).click();
    await camera.waitFor({ state: "hidden" });
    const removeMedia = workspace.getByRole("button", { name: /remove media/i });
    await removeMedia.waitFor();
    await removeMedia.click();
    await removeMedia.waitFor({ state: "hidden" });
    await recordVideo.click();
    const recorder = page.getByRole("dialog", { name: "Record Video", exact: true });
    await recorder.getByRole("button", { name: "Start recording" }).click();
    await recorder.getByText(/Recording ·/i).waitFor();
    await page.waitForFunction(() => (document.querySelector("dialog video") as HTMLVideoElement | null)?.currentTime > 0.4);
    await recorder.getByRole("button", { name: "Stop recording" }).click();
    await recorder.waitFor({ state: "hidden" });
    await removeMedia.waitFor();
    const capturedVideo = await workspace.getByLabel("Selected video preview").evaluate(async (element) => {
      const response = await fetch((element as HTMLVideoElement).src);
      const blob = await response.blob();
      return { type: blob.type, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
    });
    await removeMedia.click();
    checks.push("Simulated permission denial, camera capture, and video recording passed using a local Chromium test device.");
    const transferred = await page.evaluateHandle((bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], "fixture.png", { type: "image/png" }));
      return data;
    }, [...validPng]);
    await workspace.locator(".bk-drop-zone").dispatchEvent("drop", { dataTransfer: transferred });
    await removeMedia.waitFor();
    await transferred.dispose();
    checks.push("Unsupported media rejected, and a dropped PNG was selected and previewed after removing an existing file.");
    await workspace.getByRole("button", { name: /behavior check/i }).click();
    const dogSearch = workspace.getByRole("combobox", { name: /dog name/i }).or(workspace.getByRole("textbox", { name: /dog name/i })).or(workspace.getByRole("searchbox", { name: /dog name/i }));
    await dogSearch.fill("Fixture");
    await workspace.getByRole("option", { name: /fixture dog/i }).or(workspace.getByRole("button", { name: /fixture dog/i })).first().click();
    await workspace.getByRole("button", { name: "From Gingr", exact: true }).click();
    await workspace.getByText("gingr-profile-photo.png", { exact: true }).waitFor();
    await workspace.getByText(/Gingr profile photo attached/i).waitFor();
    checks.push("Scoped Gingr photo import displayed and attached the intercepted profile image for the selected dog.");
    await workspace.getByRole("textbox", { name: /tell brecken/i }).fill("Fixture observation for browser test.");
    const analyze = workspace.getByRole("button", { name: "Analyze with Brecken" });
    await analyze.dblclick();
    await workspace.getByText(/connection interrupted/i).waitFor();
    assert.equal(submissions, 1);
    await analyze.click();
    await workspace.getByText(fixtureAssessment.summary, { exact: true }).first().waitFor();
    if (fixtureError) throw fixtureError;
    assert.equal(submissions, 2);
    assert.match(attemptIds[0], /^[a-f0-9-]{36}$/);
    assert.equal(attemptIds[0], attemptIds[1]);
    checks.push("Quick action, dog selection and observation sent validated PNG bytes once on rapid double click; retry reused the same submission ID.");
    await tabs.getByRole("button", { name: "Assessment History", exact: true }).click();
    await workcard.getByRole("button", { name: /fixture dog.*synthetic assessment response/i }).first().click();
    await workspace.getByText(fixtureAssessment.summary, { exact: true }).first().waitFor();
    checks.push("History reopened a fixture assessment.");
    const followUp = workspace.getByRole("textbox", { name: /follow-up/i }).or(workspace.getByPlaceholder(/ask a follow-up/i));
    await followUp.first().fill("What additional information should I record?");
    await workspace.getByRole("button", { name: /ask brecken/i }).click();
    await workspace.getByText("Synthetic follow-up response.", { exact: true }).first().waitFor();
    checks.push("Follow-up round-tripped through the fixture API.");
    await tabs.getByRole("button", { name: "Compare", exact: true }).click();
    await workspace.getByText("Earlier synthetic assessment response.", { exact: true }).first().waitFor();
    await workspace.getByText(fixtureAssessment.summary, { exact: true }).first().waitFor();
    checks.push("Same-dog comparison displayed the two saved fixture records.");
    await tabs.getByRole("button", { name: "Analytics", exact: true }).click();
    const dateRange = workcard.getByRole("combobox", { name: "Trend date range" });
    await dateRange.selectOption("7");
    const trendSeries = workcard.getByRole("group", { name: "Trend series" });
    const behaviorSeries = trendSeries.getByRole("button", { name: "Behavior", exact: true });
    await behaviorSeries.click();
    assert.equal(await behaviorSeries.getAttribute("aria-pressed"), "false");
    await workcard.getByText("View assessment totals as a table", { exact: true }).click();
    await workcard.getByRole("table").waitFor();
    checks.push("Analytics displayed persisted fixture totals with date filtering, series controls, and an accessible table.");
    await tabs.getByRole("button", { name: "New Assessment", exact: true }).click();
    if (await dogSearch.isVisible()) {
      await dogSearch.fill("Fixture");
      await workspace.getByRole("button", { name: /fixture dog/i }).first().click();
    }
    await media.setInputFiles({
      name: capturedVideo.type === "video/mp4" ? "captured.mp4" : "captured.webm",
      mimeType: capturedVideo.type,
      buffer: Buffer.from(capturedVideo.bytes)
    });
    await workspace.getByRole("textbox", { name: /tell brecken/i }).fill("Fixture observation with recorded video.");
    await analyze.click();
    await workspace.getByText("Synthetic video assessment response.", { exact: true }).first().waitFor();
    if (fixtureError) throw fixtureError;
    assert.equal(submissions, 3);
    checks.push("Browser-recorded video reached the multipart fixture endpoint with the expected container signature.");
    assert.deepEqual(runtimeErrors, [], "Uncaught browser errors");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    try {
      await writeFile(join(outputDir, "browser-checks.json"), JSON.stringify({ mode, data: "Synthetic only", checks, submissions }, null, 2));
      console.log(checks.join("\n"));
    } finally {
      await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 5000))]);
      await stop();
    }
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
