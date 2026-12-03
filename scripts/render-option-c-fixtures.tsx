import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { DogStatusCard } from "../components/board/DogStatusCard";
import { CastLiteDogCard } from "../components/cast-lite/CastLiteDogCard";
import type { LiveDog } from "../lib/types";
import type { CastLiteDog } from "../lib/whiteboard/state";
import type { StaffDogHandling } from "../lib/staff/staff-handling-profiles";

const root = new URL("..", import.meta.url);
const outDir = new URL("docs/option-c-visual/", root);
const htmlDir = new URL("../tmp-option-c-fixtures/", import.meta.url);
mkdirSync(outDir, { recursive: true });
mkdirSync(htmlDir, { recursive: true });

const NOTE =
  "Keep separate from the other large dog in yard two for the whole visit, and use two handlers at the gate before he meets anyone.";

function handling(partial: Partial<StaffDogHandling>): StaffDogHandling {
  return {
    fighter: false,
    rotation: false,
    instruction: null,
    fighterIconClass: null,
    fighterIconTitle: null,
    rotationIconClass: null,
    rotationIconTitle: null,
    ...partial
  };
}

const rows: Array<{ label: string; handling: StaffDogHandling }> = [
  {
    label: "Fighter",
    handling: handling({
      fighter: true,
      instruction: NOTE,
      fighterIconClass: "fa fa-paw",
      fighterIconTitle: "Fighter"
    })
  },
  {
    label: "Rotation",
    handling: handling({
      rotation: true,
      instruction: NOTE,
      rotationIconClass: "fa fa-sync",
      rotationIconTitle: "Rotation"
    })
  },
  {
    label: "Fighter and Rotation",
    handling: handling({
      fighter: true,
      rotation: true,
      instruction: NOTE,
      fighterIconClass: "fa fa-paw",
      fighterIconTitle: "Fighter",
      rotationIconClass: "fa fa-sync",
      rotationIconTitle: "Rotation"
    })
  },
  {
    label: "Badge only",
    handling: handling({
      fighter: true,
      fighterIconClass: "fa fa-paw",
      fighterIconTitle: "Fighter"
    })
  }
];

function liveDog(name: string, row: StaffDogHandling): LiveDog {
  return {
    id: name,
    gingr_reservation_id: null,
    gingr_animal_id: "10",
    animal_name: name,
    owner_name: "Alex Owner",
    photo_url: "/assets/fitdog/fitdog-logo-circle-badge.svg",
    reservation_type: null,
    current_status: "checking_in",
    display_status: "checking_in",
    room: "Yard 2",
    notes: null,
    flags: {},
    status_started_at: "2026-12-03T18:15:00.000Z",
    completed_at: null,
    display_until: null,
    last_seen_from_gingr_at: null,
    hidden: false,
    updated_at: "2026-12-03T18:15:00.000Z",
    handling: row
  };
}

function castDog(name: string, row: StaffDogHandling): CastLiteDog {
  return {
    id: name,
    gingr_animal_id: "10",
    animal_name: name,
    owner_name: "Alex Owner",
    photo_url: "/assets/fitdog/fitdog-logo-circle-badge.svg",
    room: "Yard 2",
    display_status: "checking_in",
    status_started_at: "2026-12-03T18:15:00.000Z",
    display_until: null,
    handling: row
  };
}

const boardCss = readFileSync("/tmp/option-c-board.css", "utf8");
const alertCss = readFileSync(new URL("components/ops-alert/FighterRotationAlert.module.css", root), "utf8");

function page(title: string, body: string) {
  return `<!doctype html>
<html class="staff-tv-display chromecast-receiver">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    ${boardCss}
    ${alertCss}
    html, body { margin: 0; background: #07152d; color: #fff; }
    .fixture-banner {
      margin: 0;
      padding: 0.55rem 1rem;
      background: #3b0764;
      color: #fff;
      font: 700 0.95rem/1.3 "Avenir Next", "Segoe UI", sans-serif;
    }
    .fixture-grid { display: grid; gap: 0.8rem; padding: 1rem 1.25rem 1.5rem; }
    .fixture-label { margin: 0 0 0.35rem; color: #bfdbfe; font: 800 0.8rem/1 sans-serif; letter-spacing: 0.08em; text-transform: uppercase; }
  </style>
</head>
<body>
  <p class="fixture-banner">Fixture render — not a paired production TV. ${title}</p>
  ${body}
</body>
</html>`;
}

const staffCards = rows
  .map(
    (row) => `<section>
      <p class="fixture-label">${row.label}</p>
      ${renderToStaticMarkup(createElement(DogStatusCard, { dog: liveDog("Shiva", row.handling), mode: "in" }))}
    </section>`
  )
  .join("");

const castCards = rows
  .map(
    (row) => `<section class="cast-lite-dog-card-wrap">
      <p class="fixture-label">${row.label}</p>
      ${renderToStaticMarkup(createElement(CastLiteDogCard, { dog: castDog("Shiva", row.handling), mode: "in" }))}
    </section>`
  )
  .join("");

const takeover = `
<div class="bleed" style="height:980px">
  <div class="board" data-fighter-rotation-board="full">
    <header class="header">
      <div class="brand">
        <div class="logoWrap"><img class="logo" alt="Fitdog Team" src="/assets/fitdog/fitdog-logo-circle-badge.svg" /></div>
        <div>
          <h1 class="brandTitle">Fitdog Health &amp; Social Club</h1>
          <p class="brandSubtitle">Real-Time Operations Board</p>
        </div>
      </div>
      <div class="status">
        <div class="livePill"><span class="liveDot"></span><span class="liveLabel">LIVE</span></div>
      </div>
    </header>
    <section class="stage">
      <article class="card" data-fighter-rotation-alert="10">
        <h2 class="title">FIGHTER / ROTATIONS</h2>
        <div class="dogPanel">
          <div class="photoFrame"><img class="photo" alt="" src="/assets/fitdog/fitdog-logo-circle-badge.svg" /></div>
          <div class="dogCopy">
            <div class="identity">
              <h3 class="dogName">Shiva</h3>
              <div class="badges">
                <span class="badge badgeFighter"><i class="gingr-animal-icon fa fa-paw" data-gingr-icon="fa fa-paw" aria-hidden="true"></i>FIGHTER</span>
                <span class="badge badgeRotation"><i class="gingr-animal-icon fa fa-sync" data-gingr-icon="fa fa-sync" aria-hidden="true"></i>ROTATION</span>
              </div>
            </div>
            <div class="comments"><div class="commentBody"><p class="commentLine">${NOTE}</p></div></div>
          </div>
        </div>
      </article>
    </section>
  </div>
</div>`;

function visible(html: string) {
  return html.replaceAll("opacity-0", "opacity-100");
}

const files = {
  "staff-floor.html": page("Staff whiteboard floor rows", `<div class="fixture-grid">${visible(staffCards)}</div>`),
  "cast-floor.html": page("Chromecast / CastLite floor rows", `<div class="cast-lite-staff-grid"><div class="fixture-grid">${visible(castCards)}</div></div>`),
  "takeover.html": page("120-second Fighter/Rotation takeover", takeover)
};

for (const [name, html] of Object.entries(files)) {
  writeFileSync(new URL(name, htmlDir), html);
}

const types: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2"
};

async function main() {
const publicRoot = new URL("../public/", import.meta.url);
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const file = url.pathname.startsWith("/fixtures/")
    ? new URL(url.pathname.slice("/fixtures/".length), htmlDir)
    : new URL(url.pathname.replace(/^\//, ""), publicRoot);
  try {
    const body = readFileSync(file);
    response.writeHead(200, { "content-type": types[extname(file.pathname)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("missing");
  }
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;
const browser = await chromium.launch();
const shots: Array<[string, string, { width: number; height: number }]> = [
  ["takeover.html", "takeover-1920x1080.png", { width: 1920, height: 1080 }],
  ["staff-floor.html", "staff-floor-1920x1080.png", { width: 1920, height: 1080 }],
  ["cast-floor.html", "cast-floor-1920x1080.png", { width: 1920, height: 1080 }],
  ["staff-floor.html", "staff-floor-1366x768.png", { width: 1366, height: 768 }],
  ["cast-floor.html", "cast-floor-1366x768.png", { width: 1366, height: 768 }]
];

for (const [htmlName, pngName, viewport] of shots) {
  const pageView = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await pageView.goto(`http://127.0.0.1:${port}/fixtures/${htmlName}`, { waitUntil: "networkidle" });
  await pageView.screenshot({ path: new URL(pngName, outDir).pathname, fullPage: true });
  await pageView.close();
  console.log(pngName);
}
await browser.close();
server.close();
}

void main();
