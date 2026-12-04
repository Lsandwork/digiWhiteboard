/**
 * Local authenticated mobile acceptance harness (synthetic AdminShell + Brecken).
 * Emulation only — not a real iPhone/Android device. No production credentials.
 *
 * Usage: npx tsx scripts/audit-mobile-v45-local.ts
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer as serveHttp } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";
import postcss from "postcss";
import tailwind from "tailwindcss";
import { MAX_VIDEO_CLIP_SECONDS } from "../lib/brecken/media-policy";

const VIEWPORTS = [
  { name: "320-portrait", width: 320, height: 568, landscape: false },
  { name: "375-portrait", width: 375, height: 812, landscape: false },
  { name: "390-portrait", width: 390, height: 844, landscape: false },
  { name: "393-portrait", width: 393, height: 852, landscape: false },
  { name: "430-portrait", width: 430, height: 932, landscape: false },
  { name: "768-portrait", width: 768, height: 1024, landscape: false },
  { name: "390-landscape", width: 844, height: 390, landscape: true },
  { name: "430-landscape", width: 932, height: 430, landscape: true },
  { name: "768-landscape", width: 1024, height: 768, landscape: true }
] as const;

async function unusedPort() {
  const { createServer } = await import("node:net");
  const socket = createServer();
  await new Promise<void>((ok, fail) => {
    socket.once("error", fail);
    socket.listen(0, "127.0.0.1", ok);
  });
  const address = socket.address();
  assert(address && typeof address === "object");
  await new Promise<void>((ok, fail) => socket.close((error) => (error ? fail(error) : ok())));
  return address.port;
}

async function startShellFixture(port: number) {
  const layout = await readFile(resolve("app/layout.tsx"), "utf8");
  const shellStyles = [...layout.matchAll(/^import "([^"]+\.css)";/gm)]
    .map((match) => `import ${JSON.stringify(resolve("app", match[1]))};`)
    .join("\n");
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
    "next/image": "export default function Image({priority, fill, unoptimized, loader, placeholder, blurDataURL, ...props}) { return <img {...props} />; }",
    "next/link": 'export default function Link({href, prefetch, replace, scroll, shallow, ...props}) { return <a href={typeof href === "string" ? href : href.pathname} {...props} />; }',
    "next/navigation":
      'export const useRouter = () => ({push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}}); export const usePathname = () => window.location.pathname; export const useSearchParams = () => new URLSearchParams(window.location.search);'
  };
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `import { createRoot } from "react-dom/client";
        ${shellStyles}
        import { BreckenWorkspace } from "./components/brecken/BreckenWorkspace";
        ${shell}
        createRoot(document.getElementById("fixture")).render(<Fixture />);`
    },
    outdir: "/unused",
    external: ["/assets/*"],
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    plugins: [
      {
        name: "fixture-next-adapter",
        setup(api) {
          api.onResolve({ filter: /^(crypto|next\/(image|link|navigation))$/ }, (args) => ({
            path: args.path,
            namespace: "next-fixture"
          }));
          api.onLoad({ filter: /.*/, namespace: "next-fixture" }, (args) => ({
            contents: fixtureModules[args.path],
            resolveDir: process.cwd(),
            loader: "jsx"
          }));
        }
      }
    ],
    define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' }
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"));
  const style = bundle.outputFiles.find((file) => file.path.endsWith(".css"));
  assert(script && style);
  const css = (await postcss([tailwind()]).process(style.text, { from: resolve("app/globals.css") })).css;
  const publicDir = resolve("public");
  const server = serveHttp(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/fixture.js") return response.writeHead(200, { "Content-Type": "text/javascript" }).end(script.contents);
    if (url.pathname === "/fixture.css") return response.writeHead(200, { "Content-Type": "text/css" }).end(css);
    const asset = resolve(publicDir, "." + decodeURIComponent(url.pathname));
    const types: Record<string, string> = {
      webp: "image/webp",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      svg: "image/svg+xml",
      ico: "image/x-icon"
    };
    const mime = types[asset.split(".").at(-1) ?? ""];
    if (asset.startsWith(publicDir + "/") && mime) {
      try {
        const bytes = await readFile(asset);
        return response.writeHead(200, { "Content-Type": mime }).end(bytes);
      } catch {
        return response.writeHead(404).end();
      }
    }
    return response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html>
      <html lang="en" data-theme="light" data-platform="ruffops" style="--ruffops-font:Inter,ui-sans-serif,system-ui,sans-serif"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
      <title>Mobile v45 local fixture</title>
      <link rel="stylesheet" href="/fixture.css">
      <div id="fixture"></div><script src="/fixture.js"></script></html>`);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return () =>
    new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
}

async function main() {
  const outDir = resolve("/opt/cursor/artifacts/mobile-v45-local");
  await mkdir(outDir, { recursive: true });
  const port = await unusedPort();
  const stop = await startShellFixture(port);
  const base = `http://127.0.0.1:${port}/`;
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--disable-gpu", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
  });
  const findings: Array<Record<string, unknown>> = [];
  const defects: string[] = [];
  try {
    const context = await browser.newContext({
      ...devices["iPhone 13"],
      viewport: { width: 390, height: 844 },
      colorScheme: "light",
      reducedMotion: "reduce"
    });
    await context.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/admin/session") {
        return route.fulfill({
          json: {
            authenticated: true,
            username: "workspace-fixture@example.invalid",
            role: "super_admin",
            adminUserId: "00000000-0000-4000-8000-0000000000b1"
          }
        });
      }
      if (url.pathname === "/api/admin/dashboard") {
        return route.fulfill({
          json: {
            board: "staff",
            username: "workspace-fixture@example.invalid",
            fullName: "Fixture Operator",
            session: { email: "workspace-fixture@example.invalid", role: "super_admin" },
            admin_settings: {},
            lobby_settings: {},
            staff_settings: {},
            promotions: [],
            active_checkouts: 0,
            lobby_checkouts_count: 0,
            sync_status: "ready",
            last_synced_at: null,
            data_source: "Local fixture",
            webhook_url: "",
            events: [],
            failed_events: [],
            staff_dogs: []
          }
        });
      }
      if (url.pathname === "/api/admin/notification-bell") {
        return route.fulfill({
          json: {
            recent: [],
            walkAlerts: [],
            unreadCount: 0,
            walkAlertCount: 0,
            walkDueCount: 0,
            walkOverdueCount: 0,
            badgeCount: 0,
            hasUrgent: false
          }
        });
      }
      if (url.pathname === "/api/brecken/dogs") return route.fulfill({ json: { dogs: [] } });
      if (url.pathname === "/api/brecken/assessments") return route.fulfill({ json: { assessments: [], error: null } });
      return route.fulfill({ json: {} });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.locator(".bk-workcard, .brecken-workspace, .admin-layout").first().waitFor({ timeout: 60_000 });

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(120);
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const tabbar = document.querySelector(".admin-mobile-tabbar") as HTMLElement | null;
        const labels = tabbar
          ? [...tabbar.querySelectorAll(".admin-mobile-tabbar__item span")].map((el) => el.textContent?.trim() || "")
          : [];
        const tabbarRect = tabbar?.getBoundingClientRect();
        const main = document.querySelector(".admin-main") as HTMLElement | null;
        const mainStyle = main ? getComputedStyle(main) : null;
        return {
          scrollWidth: doc.scrollWidth,
          clientWidth: doc.clientWidth,
          overflowX: doc.scrollWidth > doc.clientWidth + 1,
          tabbarDisplay: tabbar ? getComputedStyle(tabbar).display : "none",
          labels,
          tabbarBottom: tabbarRect ? Math.round(tabbarRect.bottom) : null,
          viewportHeight: window.innerHeight,
          mainPaddingBottom: mainStyle?.paddingBottom ?? null
        };
      });
      const shot = join(outDir, `${vp.name}.png`);
      await page.screenshot({ path: shot, fullPage: false });
      const phoneChrome = vp.width <= 767;
      if (metrics.overflowX) defects.push(`Horizontal overflow at ${vp.name}`);
      if (phoneChrome) {
        if (metrics.tabbarDisplay === "none") defects.push(`Mobile tabbar hidden at ${vp.name}`);
        if (!metrics.labels.includes("Home") || !metrics.labels.includes("Floor") || !metrics.labels.includes("Brecken AI") || !metrics.labels.includes("Board") || !metrics.labels.includes("More")) {
          defects.push(`Unexpected primary nav labels at ${vp.name}: ${JSON.stringify(metrics.labels)}`);
        }
        if (metrics.labels.includes("Photos")) defects.push(`Photos still in bottom nav at ${vp.name}`);
        if (metrics.tabbarBottom !== null && metrics.tabbarBottom < metrics.viewportHeight - 2) {
          defects.push(`Tabbar not pinned to bottom at ${vp.name} (bottom=${metrics.tabbarBottom}, vh=${metrics.viewportHeight})`);
        }
      } else if (metrics.tabbarDisplay !== "none") {
        findings.push({ note: `Tabbar still displayed at ${vp.name} (expected none at ≥768)`, tabbarDisplay: metrics.tabbarDisplay });
      }
      findings.push({ ...vp, ...metrics, screenshot: shot, method: "Chromium device emulation" });
    }

    // Capture dialog copy + touch targets at 390
    await page.setViewportSize({ width: 390, height: 844 });
    const record = page.getByRole("button", { name: "Record Video", exact: true });
    if (await record.count()) {
      await record.click();
      const dialog = page.getByRole("dialog", { name: "Record Video", exact: true });
      await dialog.waitFor();
      await dialog.getByText(new RegExp(`Record up to ${MAX_VIDEO_CLIP_SECONDS} seconds`, "i")).waitFor({ timeout: 15_000 });
      const status = await dialog.getByRole("status").innerText();
      if (!status.includes(`${MAX_VIDEO_CLIP_SECONDS} seconds`)) {
        defects.push(`Capture status missing ${MAX_VIDEO_CLIP_SECONDS}s guidance: ${status}`);
      }
      if (/30 seconds/.test(status)) defects.push(`Capture still advertises 30 seconds: ${status}`);
      const sizes = await dialog.locator("footer button").evaluateAll((buttons) =>
        buttons.map((button) => {
          const rect = button.getBoundingClientRect();
          return { label: button.textContent?.trim(), height: rect.height, width: rect.width };
        })
      );
      for (const size of sizes) {
        if ((size.height ?? 0) < 44 || (size.width ?? 0) < 44) {
          defects.push(`Capture control below 44px touch target: ${JSON.stringify(size)}`);
        }
      }
      await page.screenshot({ path: join(outDir, "capture-390.png") });
      await dialog.getByRole("button", { name: "Close camera", exact: true }).click();
    } else {
      defects.push("Record Video control not found on Brecken workspace");
    }

    // More drawer should expose non-primary destinations; Photos must not be a bottom tab.
    const more = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "More", exact: true });
    if (await more.count()) {
      await more.click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(outDir, "more-drawer-390.png") });
      const drawerText = await page.locator("body").innerText();
      findings.push({
        moreDrawerOpened: true,
        drawerMentionsPhotos: /photo/i.test(drawerText),
        drawerMentionsSupport: /support|help/i.test(drawerText),
        drawerMentionsAccount: /account|sign out|log out|profile/i.test(drawerText)
      });
    }

    // Desktop preserve check
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(150);
    const desktop = await page.evaluate(() => {
      const tabbar = document.querySelector(".admin-mobile-tabbar");
      const sidebar = document.querySelector(".admin-sidebar");
      return {
        tabbarDisplay: tabbar ? getComputedStyle(tabbar).display : "none",
        sidebarVisible: Boolean(sidebar && getComputedStyle(sidebar).display !== "none")
      };
    });
    findings.push({ name: "desktop-1440", ...desktop, method: "Chromium emulation" });
    await page.screenshot({ path: join(outDir, "desktop-1440.png") });
    if (desktop.tabbarDisplay !== "none") defects.push("Mobile tabbar visible at desktop 1440");

    const report = {
      generatedAt: new Date().toISOString(),
      method: "Local synthetic AdminShell fixture + Chromium device emulation (not a physical device)",
      liveAuth: "blocked",
      maxVideoClipSeconds: MAX_VIDEO_CLIP_SECONDS,
      findings,
      defects
    };
    await writeFile(join(outDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ ok: defects.length === 0, defectCount: defects.length, defects, outDir }, null, 2));
    if (defects.length) process.exitCode = 1;
  } finally {
    await browser.close();
    await stop();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
