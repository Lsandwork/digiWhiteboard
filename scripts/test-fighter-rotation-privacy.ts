import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from "../lib/admin/session";
import { canRevealFighterRotationNotice, gateFighterRotationNotice, noticeCarriesFighterRotationPrivatePayload } from "../lib/staff/fighter-rotation-privacy";
import { serializeFighterRotationNotice, type FighterRotationDogNotice } from "../lib/staff/fighter-rotation-notice";
import {
  createStaffDisplayCredential,
  isStaffTvDocument,
  shouldIssueStaffDisplayCookie,
  STAFF_DISPLAY_COOKIE,
  staffDisplayCookieOptions,
  verifyStaffDisplayCredential
} from "../lib/staff/staff-display-credential";
import { setStaffDisplayEnrollmentCheckForTests } from "../lib/staff/staff-display-enrollment";
import { projectWhiteboardStateResponse, projectWhiteboardStateResponseForRequest } from "../lib/whiteboard/public-state";
import type { WhiteboardStateResponse } from "../lib/whiteboard/state";

async function main() {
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
      await canRevealFighterRotationNotice(new Request(`https://staff.ruffops.com${path}`, { headers })),
      false,
      `${path} must ignore ${Object.keys(headers).join(",")}`
    );
  }
}

assert.equal(
  await canRevealFighterRotationNotice(new Request("https://staff.ruffops.com/api/staff/board-overlays?token=lobby-shared-secret")),
  false
);
assert.equal(
  await canRevealFighterRotationNotice(new Request("https://lobby.ruffops.com/api/whiteboard/state?board=staff")),
  false
);

const credential = createStaffDisplayCredential("enr-live", Date.now());
setStaffDisplayEnrollmentCheckForTests((id) => id === "enr-live");
assert.ok(credential);
assert.equal(
  await canRevealFighterRotationNotice(
    new Request(`https://staff.ruffops.com/api/staff/push-notices?token=${encodeURIComponent(credential)}`)
  ),
  false,
  "a query param is not the staff-display credential"
);
assert.equal(
  await canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays", {
      headers: { "x-staff-display-token": credential }
    })
  ),
  false,
  "a request header is not the staff-display credential"
);

for (const path of ["/api/whiteboard/state?board=staff", "/api/staff/board-overlays", "/api/staff/push-notices"]) {
  assert.equal(
    await canRevealFighterRotationNotice(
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
  await canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/whiteboard/state?board=staff", {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${staffSession}` }
    })
  ),
  true
);

const demoSession = createAdminSessionToken({ email: "demo@fitdog.test", role: "owner_admin", isDemo: true });
assert.equal(
  await canRevealFighterRotationNotice(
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
  await canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/push-notices", {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${passwordChange}` }
    })
  ),
  false
);

assert.equal(shouldIssueStaffDisplayCookie({ paired: true, activeScreen: "staff" }), false);
assert.equal(shouldIssueStaffDisplayCookie({ paired: true, activeScreen: "lobby" }), false);
assert.equal(shouldIssueStaffDisplayCookie({ paired: false, activeScreen: "staff" }), false);
setStaffDisplayEnrollmentCheckForTests(() => false);
assert.equal(
  await canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/push-notices", {
      headers: { cookie: `${STAFF_DISPLAY_COOKIE}=${credential}` }
    })
  ),
  false,
  "a revoked enrollment does not keep the cookie"
);
setStaffDisplayEnrollmentCheckForTests((id) => id === "enr-live");
assert.equal(
  await canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/push-notices", {
      headers: { "x-staff-display-proof": "a".repeat(43), "x-device-id": "display-1" }
    })
  ),
  false,
  "the device secret and device id do not reveal handling"
);
const hostCookie = staffDisplayCookieOptions("staff.ruffops.com");
assert.equal(hostCookie.httpOnly, true);
assert.equal(hostCookie.path, "/");
assert.equal(Object.hasOwn(hostCookie, "domain"), false);
assert.equal(isStaffTvDocument({ display: "tv" }), true);
assert.equal(isStaffTvDocument({}), false);
assert.equal(isStaffTvDocument({}, "Mozilla/5.0 (Linux; Android 14; Google TV Streamer)"), true);
assert.equal(await canRevealFighterRotationNotice(new Request("https://staff.ruffops.com/api/staff/board-overlays", {
  headers: { "user-agent": "Google TV Streamer" }
})), false);

const handlingProfiles = new Map([
  [
    "gingr-animal-99107",
    {
      animalId: "gingr-animal-99107",
      fighter: true,
      rotation: true,
      comments: [{ kind: "combined" as const, text: "Keep separate from Buddy during yard rotations" }],
      updatedAt: new Date(fixedNow).toISOString()
    }
  ]
]);

const whiteboard: WhiteboardStateResponse = {
  version: "fixture",
  updatedAt: new Date(fixedNow).toISOString(),
  boardType: "staff",
  syncRevision: 1,
  payload: {
    boardType: "staff",
    checkingInDogs: [
      {
        id: "dog-1",
        gingr_animal_id: "gingr-animal-99107",
        animal_name: "BoardDog",
        owner_name: "Owner Private",
        photo_url: fixtureDog.photoUrl,
        room: "Yard A",
        display_status: "checking_in",
        status_started_at: new Date(fixedNow).toISOString(),
        display_until: new Date(fixedNow + 180_000).toISOString(),
        handling: {
          fighter: true,
          rotation: true,
          instruction: "Keep separate from Buddy during yard rotations",
          fighterIconClass: null,
          fighterIconTitle: null,
          rotationIconClass: null,
          rotationIconTitle: null
        }
      }
    ],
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
  assert.equal(publicProjected.payload.checkingInDogs[0]?.handling, undefined);
  assert.equal("handling" in (publicProjected.payload.checkingInDogs[0] ?? {}), false);
}
const publicJson = JSON.stringify(publicProjected);
for (const marker of privateMarkers) {
  assert.equal(publicJson.includes(marker), false, `public projection must not include ${marker}`);
}

const unauthorized = projectWhiteboardStateResponseForRequest(whiteboard, "public", false, handlingProfiles);
const authorizedDisplay = projectWhiteboardStateResponseForRequest(whiteboard, "public", true, handlingProfiles);
assert.equal(JSON.stringify(unauthorized).includes("gingr-animal-99107"), false);
assert.equal(JSON.stringify(unauthorized).includes("Keep separate from Buddy"), false);
assert.equal(authorizedDisplay.payload.boardType, "staff");
if (authorizedDisplay.payload.boardType === "staff") {
  assert.equal(authorizedDisplay.payload.activePushNotice?.message, frMessage);
  assert.equal(authorizedDisplay.payload.checkingInDogs[0]?.handling?.fighter, true);
  assert.equal(authorizedDisplay.payload.checkingInDogs[0]?.handling?.rotation, true);
  assert.match(String(authorizedDisplay.payload.checkingInDogs[0]?.handling?.instruction ?? ""), /Keep separate from Buddy/);
}

const staffProjected = projectWhiteboardStateResponse(whiteboard, "staff");
assert.equal(staffProjected.payload.boardType, "staff");
if (staffProjected.payload.boardType === "staff") {
  assert.equal(staffProjected.payload.activePushNotice?.message, frMessage);
  assert.equal(staffProjected.payload.checkingInDogs[0]?.handling, undefined, "handling is edge-attached, not in staff projector");
}
const staffRevealed = projectWhiteboardStateResponseForRequest(whiteboard, "staff", true, handlingProfiles);
assert.equal(staffRevealed.payload.boardType, "staff");
if (staffRevealed.payload.boardType === "staff") {
  assert.equal(staffRevealed.payload.checkingInDogs[0]?.handling?.fighter, true);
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
assert.match(source("app/api/staff/display-credential/route.ts"), /device enrollment/);
assert.equal(source("app/api/staff/display-credential/route.ts").includes("STAFF_DISPLAY_COOKIE"), false);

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
// N2: no credential issuance path outside enrolled display-enroll.
assert.match(source("lib/staff/staff-display-credential.ts"), /shouldIssueStaffDisplayCookie[\s\S]*return false/);
assert.match(source("lib/staff/staff-display-credential.ts"), /applyStaffDisplayCookie[\s\S]*return response/);
assert.equal(source("app/api/staff/display-credential/route.ts").includes("createStaffDisplayCredential"), false);
assert.match(source("app/api/staff/display-enroll/route.ts"), /createStaffDisplayCredential/);
assert.match(source("app/api/whiteboard/state/route.ts"), /loadStaffHandlingProfileMap/);
assert.match(source("app/api/whiteboard/state/route.ts"), /schedulePresentStaffHandlingReconcile/);
const roster = source("lib/staff/staff-handling-profiles.ts");
assert.match(roster, /reconcilePresentStaffHandlingProfiles/);
assert.equal(roster.includes("upsertFighterRotationNoticeState"), false);
assert.equal(roster.includes("sendFighterRotationEmail"), false);
assert.match(source("lib/whiteboard/state.ts"), /handling\?:/);
assert.match(source("lib/staff/fighter-rotation-notice.ts"), /FIGHTER_ROTATION_DURATION_MS\s*=\s*120_000/);
const displayHeartbeat = source("app/api/displays/heartbeat/route.ts");
assert.equal(displayHeartbeat.includes("staff_display"), false);
assert.equal(displayHeartbeat.includes("createStaffDisplayCredential"), false);
assert.doesNotMatch(displayHeartbeat, /sec-fetch|Sec-Fetch|referer|origin/i);
const enrollRoute = source("app/api/staff/display-enroll/route.ts");
assert.match(enrollRoute, /readStaffDisplayProof/);
assert.equal(enrollRoute.includes("deviceId"), false);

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
}

void main();
