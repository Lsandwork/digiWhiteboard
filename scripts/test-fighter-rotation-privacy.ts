import assert from "node:assert/strict";
import {
  canRevealFighterRotationNotice,
  gateFighterRotationNotice,
  noticeCarriesFighterRotationPrivatePayload
} from "../lib/staff/fighter-rotation-privacy";
import { serializeFighterRotationNotice, type FighterRotationDogNotice } from "../lib/staff/fighter-rotation-notice";
import {
  projectWhiteboardStateResponse,
  projectWhiteboardStateResponseForRequest
} from "../lib/whiteboard/public-state";
import type { WhiteboardStateResponse } from "../lib/whiteboard/state";

const fixedNow = Date.parse("2026-12-03T04:00:00.000Z");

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

assert.equal(
  noticeCarriesFighterRotationPrivatePayload({
    source: "fighter_rotation",
    title: "FIGHTER / ROTATIONS",
    message: frMessage
  }),
  true
);

assert.equal(
  gateFighterRotationNotice(
    { source: "fighter_rotation", title: "FIGHTER / ROTATIONS", message: frMessage },
    false
  ),
  null
);

assert.equal(
  gateFighterRotationNotice(
    { source: "fighter_rotation", title: "FIGHTER / ROTATIONS", message: frMessage },
    true
  )?.message,
  frMessage
);

assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/whiteboard/state?board=staff")
  ),
  false
);

assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays", {
      headers: {
        "sec-fetch-site": "same-origin",
        "sec-fetch-dest": "empty"
      }
    })
  ),
  true
);

assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays", {
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-dest": "empty" }
    })
  ),
  false
);

const previousToken = process.env.LOBBY_DISPLAY_TOKEN;
process.env.LOBBY_DISPLAY_TOKEN = "tv-display-secret";
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays?token=tv-display-secret")
  ),
  true
);
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays", {
      headers: { "x-lobby-display-token": "tv-display-secret" }
    })
  ),
  true
);
assert.equal(
  canRevealFighterRotationNotice(
    new Request("https://staff.ruffops.com/api/staff/board-overlays?token=wrong")
  ),
  false
);
if (previousToken == null) delete process.env.LOBBY_DISPLAY_TOKEN;
else process.env.LOBBY_DISPLAY_TOKEN = previousToken;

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
for (const marker of [
  "gingr-animal-99107",
  "Keep separate from Buddy",
  "FRNOTICE1",
  "PrivacyFixture"
]) {
  assert.equal(publicJson.includes(marker), false, `public projection must not include ${marker}`);
}

const unauthorized = projectWhiteboardStateResponseForRequest(whiteboard, "public", false);
assert.equal(unauthorized.payload.boardType, "staff");
if (unauthorized.payload.boardType === "staff") {
  assert.equal(unauthorized.payload.activePushNotice, null);
}
assert.equal(JSON.stringify(unauthorized).includes("gingr-animal-99107"), false);
assert.equal(JSON.stringify(unauthorized).includes("Keep separate from Buddy"), false);

const authorizedDisplay = projectWhiteboardStateResponseForRequest(whiteboard, "public", true);
assert.equal(authorizedDisplay.payload.boardType, "staff");
if (authorizedDisplay.payload.boardType === "staff") {
  assert.equal(authorizedDisplay.payload.activePushNotice?.message, frMessage);
  assert.match(authorizedDisplay.payload.activePushNotice?.message ?? "", /gingr-animal-99107/);
  assert.match(authorizedDisplay.payload.activePushNotice?.message ?? "", /Keep separate from Buddy/);
}

const staffProjected = projectWhiteboardStateResponse(whiteboard, "staff");
assert.equal(staffProjected.payload.boardType, "staff");
if (staffProjected.payload.boardType === "staff") {
  assert.equal(staffProjected.payload.activePushNotice?.message, frMessage);
}

const ordinary = gateFighterRotationNotice(
  { source: "manual", title: "Yard check", message: "Please check the small yard" },
  false
);
assert.equal(ordinary?.message, "Please check the small yard");

console.log("fighter-rotation-privacy: ok");
