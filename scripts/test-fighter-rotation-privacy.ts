import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from "../lib/admin/session";
import { canRevealFighterRotationNotice, gateFighterRotationNotice, noticeCarriesFighterRotationPrivatePayload } from "../lib/staff/fighter-rotation-privacy";
import { serializeFighterRotationNotice, type FighterRotationDogNotice } from "../lib/staff/fighter-rotation-notice";
import {
  createStaffDisplayCredential,
  isEstablishedStaffDisplayDevice,
  isStaffTvDocument,
  shouldIssueInstalledStaffDisplayCookie,
  shouldIssueStaffDisplayCookie,
  STAFF_DISPLAY_COOKIE,
  staffDisplayCookieOptions,
  verifyStaffDisplayCredential
} from "../lib/staff/staff-display-credential";
import { projectWhiteboardStateResponse, projectWhiteboardStateResponseForRequest } from "../lib/whiteboard/public-state";
import type { WhiteboardStateResponse } from "../lib/whiteboard/state";

const fixedNow = Date.parse("2026-12-03T04:00:00.000Z");
const root = new URL("..", import.meta.url);

function source(path: string) {
  return readFileSync(new URL(path, root), "utf8");
}

const fixtureDog: FighterRotationDogNotice = {
  animalId: "gingr-animal-99107",
  dogName: "PrivacyFixture",
  photoUrl: "https://fitdog.gingrapp.com/uploads/animals/99107.jpg",
  fighter: true,
  rotation: true,
  comments: [{ kind: "combined", text: "Keep separate from Buddy during yard rotations" }],
  startedAt: new Date(fixedNow).toISOString(),
  expiresAt: new Date(fixedNow + 120_000).toISOString()
};

const frMessage = serializeFighterRotationNotice([fixtureDog]);
const privateMarkers = ["gingr-animal-99107", "Keep separate from Buddy", "FRNOTICE1", "PrivacyFixture"];

assert.equal(
  noticeCarriesFighterRotationPrivatePayload({
    source: "fighter_rotation",
    title: "FIGHTER / ROTATIONS",
    message: frMessage
  }),
  true
);
assert.equal(gateFighterRotationNotice({ source: "fighter_rotation", title: "FIGHTER / ROTATIONS", message: frMessage }, false), null);
assert.equal(
  gateFighterRotationNotice({ source: "fighter_rotation", title: "FIGHTER / ROTATIONS", message: frMessage }, true)?.message,
  frMessage
);

const previousSecret = process.env.ADMIN_SESSION_SECRET;
const previousLobbyToken = process.env.LOBBY_DISPLAY_TOKEN;
delete process.env.ADMIN_SESSION_SECRET;
assert.equal(createStaffDisplayCredential(fixedNow), null);
assert.equal(verifyStaffDisplayCredential("not-a-credential", fixedNow), false);
process.env.ADMIN_SESSION_SECRET = "staff-display-test-secret";
process.env.LOBBY_DISPLAY_TOKEN = "lobby-shared-secret";

const forgedHeaders = [
  { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" },
  { "sec-fetch-site": "same-origin", "sec-fetch-dest": "" },
  { origin: "https://staff.ruffops.com", referer: "https://staff.ruffops.com/" },
  { "x-lobby-display-token": "lobby-shared-secret" }
];

for (const headers of forgedHeaders) {
  for (const path of ["/api/whiteboard/state?board=staff", "/api/staff/board-overlays", "/api/staff/push-notices"]) {
    assert.equal(
      canRevealFighterRotationNotice(new Request(`https://staff.ruffops.com${path}`, { headers })),
      false,
      `${path} must ignore ${Object.keys(headers).join(",")}`
    );
  }
}

assert.equal(
  canRevealFighterRotationNotice(new Request("https://staff.ruffops.com/api/staff/board-overlays?token=lobby-shared-secret")),
  false
);
assert.equal(
  canRevealFighterRotationNotice(new Request("https://lobby.ruffops.com/api/whiteboard/state?board=staff")),
  false
);

const credential = createStaffDisplayCredential(fixedNow);
assert.ok(credential);
assert.equal(
  canRevealFighterRotationNotice(
    new Request(`https://staff.ruffops.com/api/staff/push-notices?token=${encodeURIComponent(credential)}`)
  ),
  false,
  "a query param is not the staff-display credential"
);
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays", {
      headers: { "x-staff-display-token": credential }
    })
  ),
  false,
  "a request header is not the staff-display credential"
);

for (const path of ["/api/whiteboard/state?board=staff", "/api/staff/board-overlays", "/api/staff/push-notices"]) {
  assert.equal(
    canRevealFighterRotationNotice(
      new Request(`https://staff.ruffops.com${path}`, {
        headers: {
          cookie: `${STAFF_DISPLAY_COOKIE}=${credential}`,
          "sec-fetch-site": "cross-site"
        }
      })
    ),
    true,
    `${path} must accept the staff-display cookie`
  );
}

assert.equal(verifyStaffDisplayCredential(`${credential}x`, fixedNow), false);
const [payload] = credential.split(".");
const tampered = Buffer.from(JSON.stringify({ v: 1, scope: "staff-display", exp: fixedNow + 9_999_999_999 })).toString("base64url");
assert.equal(verifyStaffDisplayCredential(`${tampered}.${credential.split(".")[1]}`, fixedNow), false);
assert.equal(verifyStaffDisplayCredential(credential, fixedNow + 181 * 24 * 60 * 60 * 1000), false);
assert.equal(payload.includes("lobby"), false);

const staffSession = createAdminSessionToken({ email: "floor@fitdog.test", role: "owner_admin" });
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/whiteboard/state?board=staff", {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${staffSession}` }
    })
  ),
  true
);

const demoSession = createAdminSessionToken({ email: "demo@fitdog.test", role: "owner_admin", isDemo: true });
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/whiteboard/state?board=staff", {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${demoSession}` }
    })
  ),
  false
);

const passwordChange = createAdminSessionToken({
  email: "floor@fitdog.test",
  role: "owner_admin",
  mustChangePassword: true
});
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/push-notices", {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${passwordChange}` }
    })
  ),
  false
);

assert.equal(shouldIssueStaffDisplayCookie({ paired: true, activeScreen: "staff" }), true);
assert.equal(shouldIssueStaffDisplayCookie({ paired: true, activeScreen: "lobby" }), false);
assert.equal(shouldIssueStaffDisplayCookie({ paired: false, activeScreen: "staff" }), false);

const dayMs = 24 * 60 * 60 * 1000;
const established = { displayType: "staff_whiteboard", createdAt: new Date(fixedNow - dayMs).toISOString() };
assert.equal(isEstablishedStaffDisplayDevice(established, fixedNow), true);
assert.equal(
  isEstablishedStaffDisplayDevice(
    { displayType: "staff_whiteboard", createdAt: new Date(fixedNow - dayMs + 1000).toISOString() },
    fixedNow
  ),
  false
);
assert.equal(
  isEstablishedStaffDisplayDevice(
    { displayType: "lobby_whiteboard", createdAt: new Date(fixedNow - 30 * dayMs).toISOString() },
    fixedNow
  ),
  false
);
assert.equal(isEstablishedStaffDisplayDevice(null, fixedNow), false);
assert.equal(shouldIssueInstalledStaffDisplayCookie({ displayType: "staff_whiteboard", route: "/", installed: established }, fixedNow), true);
assert.equal(
  shouldIssueInstalledStaffDisplayCookie({ displayType: "staff_whiteboard", route: "/lobby/checkouts", installed: established }, fixedNow),
  false
);
assert.equal(
  shouldIssueInstalledStaffDisplayCookie({ displayType: "lobby_whiteboard", route: "/", installed: established }, fixedNow),
  false
);
assert.equal(shouldIssueInstalledStaffDisplayCookie({ displayType: "staff_whiteboard", route: "/", installed: null }, fixedNow), false);
const hostCookie = staffDisplayCookieOptions("staff.ruffops.com");
assert.equal(hostCookie.httpOnly, true);
assert.equal(hostCookie.path, "/");
assert.equal(Object.hasOwn(hostCookie, "domain"), false);
assert.equal(isStaffTvDocument({ display: "tv" }), true);
assert.equal(isStaffTvDocument({}), false);
assert.equal(isStaffTvDocument({}, "Mozilla/5.0 (Linux; Android 14; Google TV Streamer)"), true);
assert.equal(canRevealFighterRotationNotice(new Request("https://staff.ruffops.com/api/staff/board-overlays", {
  headers: { "user-agent": "Google TV Streamer" }
})), false);

const whiteboard: WhiteboardStateResponse = {
  version: "fixture",
  updatedAt: new Date(fixedNow).toISOString(),
  boardType: "staff",
  syncRevision: 1,
  payload: {
    boardType: "staff",
    checkingInDogs: [],
    checkingOutDogs: [],
    activePushNotice: {
      id: "fr-fixture",
      title: "FIGHTER / ROTATIONS",
      message: frMessage,
      image_url: fixtureDog.photoUrl,
      priority: "urgent",
      display_mode: "urgent",
      expires_at: fixtureDog.expiresAt,
      is_daily_reminder: false
    },
    activeGroomingPush: null,
    activeDailyReminder: null,
    activeVideoPush: null,
    footerMessage: null,
    lastUpdated: new Date(fixedNow).toISOString()
  }
};

const publicProjected = projectWhiteboardStateResponse(whiteboard, "public");
assert.equal(publicProjected.payload.boardType, "staff");
if (publicProjected.payload.boardType === "staff") {
  assert.equal(publicProjected.payload.activePushNotice, null);
}
const publicJson = JSON.stringify(publicProjected);
for (const marker of privateMarkers) {
  assert.equal(publicJson.includes(marker), false, `public projection must not include ${marker}`);
}

const unauthorized = projectWhiteboardStateResponseForRequest(whiteboard, "public", false);
const authorizedDisplay = projectWhiteboardStateResponseForRequest(whiteboard, "public", true);
assert.equal(JSON.stringify(unauthorized).includes("gingr-animal-99107"), false);
assert.equal(authorizedDisplay.payload.boardType, "staff");
if (authorizedDisplay.payload.boardType === "staff") {
  assert.equal(authorizedDisplay.payload.activePushNotice?.message, frMessage);
}

const staffProjected = projectWhiteboardStateResponse(whiteboard, "staff");
assert.equal(staffProjected.payload.boardType, "staff");
if (staffProjected.payload.boardType === "staff") {
  assert.equal(staffProjected.payload.activePushNotice?.message, frMessage);
}

assert.equal(
  gateFighterRotationNotice({ source: "manual", title: "Yard check", message: "Please check the small yard" }, false)?.message,
  "Please check the small yard"
);

const privacy = source("lib/staff/fighter-rotation-privacy.ts");
assert.equal(privacy.includes("sec-fetch-site"), false);
assert.equal(privacy.includes("sec-fetch-dest"), false);
assert.equal(privacy.includes("getLobbyDisplayToken"), false);
assert.equal(privacy.includes("referer"), false);
assert.equal(privacy.includes("origin"), false);

const staffPage = source("app/page.tsx");
assert.equal(staffPage.includes("getLobbyEmbeddedDisplayToken"), false);
assert.equal(staffPage.includes("LOBBY_DISPLAY_TOKEN"), false);
assert.equal(staffPage.includes("STAFF_DISPLAY_COOKIE"), false);
assert.match(source("app/api/staff/display-credential/route.ts"), /STAFF_DISPLAY_COOKIE/);
assert.equal(source("app/api/staff/display-credential/route.ts").includes("token:"), false);

for (const path of [
  "app/api/whiteboard/state/route.ts",
  "app/api/staff/board-overlays/route.ts",
  "app/api/staff/push-notices/route.ts"
]) {
  assert.match(source(path), /canRevealFighterRotationNotice/);
  assert.equal(source(path).includes("sec-fetch-site"), false);
}

assert.equal(source("hooks/useWhiteboardCastState.ts").includes("x-lobby-display-token"), false);
assert.equal(source("hooks/useStaffBoardOverlays.ts").includes("displayToken"), false);
assert.equal(source("components/StaffBoardPageClient.tsx").includes("embeddedDisplayToken"), false);
assert.match(source("app/api/remote-cast/state/route.ts"), /applyStaffDisplayCookie/);
assert.match(source("app/api/remote-cast/heartbeat/route.ts"), /applyStaffDisplayCookie/);
const displayHeartbeat = source("app/api/displays/heartbeat/route.ts");
assert.match(displayHeartbeat, /shouldIssueInstalledStaffDisplayCookie/);
assert.match(displayHeartbeat, /readDisplayDeviceInstall/);
assert.doesNotMatch(displayHeartbeat, /sec-fetch|Sec-Fetch|referer|origin/i);
assert.doesNotMatch(displayHeartbeat, /JSON\.stringify\(\s*token/);

function walk(dir: string, found: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, found);
    else if (entry === "route.ts") found.push(path);
  }
  return found;
}

const noticeRoutes = walk(new URL("app/api", root).pathname).filter((path) => {
  const text = readFileSync(path, "utf8");
  return text.includes("loadActiveStaffPushNotice") || text.includes("loadStaffBoardOverlays");
});
const publicNoticeRoutes = noticeRoutes.filter((path) => !path.includes("/app/api/admin/") && !path.includes("/app/api/cron/"));
assert.deepEqual(
  publicNoticeRoutes.map((path) => path.split("/app/api/")[1]).sort(),
  ["staff/board-overlays/route.ts", "staff/push-notices/route.ts"].sort()
);
for (const path of publicNoticeRoutes) {
  assert.match(readFileSync(path, "utf8"), /gateFighterRotationNotice/);
}

if (previousSecret == null) delete process.env.ADMIN_SESSION_SECRET;
else process.env.ADMIN_SESSION_SECRET = previousSecret;
if (previousLobbyToken == null) delete process.env.LOBBY_DISPLAY_TOKEN;
else process.env.LOBBY_DISPLAY_TOKEN = previousLobbyToken;

console.log("fighter-rotation-privacy: ok");
