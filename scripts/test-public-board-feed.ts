import assert from "node:assert/strict";
import { toDisplayDogId, toPublicBoardDog, toPublicLiveBoardResponse, toPublicRawPayload, toStaffBoardDog } from "../lib/board-public-dog";
import { projectWhiteboardStateResponse } from "../lib/whiteboard/public-state";
import type { CastLiteDog, CastLitePushNotice, CastLiteVideoPush, WhiteboardStateResponse } from "../lib/whiteboard/state";
import { resolveDogPhotoUrl } from "../lib/board-utils";
import { isFastWebhookTransition } from "../lib/board-checkout-merge";
import { getCheckoutFilterReason, getCheckoutPromptKey, getCheckoutPromptTimestamp, isPromptedCheckoutDog } from "../lib/checkout-prompt";
import { extractLobbyBreed, getLobbyPromptedAt } from "../lib/lobby/status-label";
import type { LiveDog } from "../lib/types";

const SECRET_MARKERS = [
  "sig-abc123",
  "owner@example.com",
  "555-0100",
  "123 Main St",
  "Takes medication twice daily",
  "staff-user-42",
  "Jane Owner"
];

function dog(raw_payload: Record<string, unknown> | null): LiveDog {
  return {
    id: "dog-1",
    gingr_reservation_id: "res-1",
    gingr_animal_id: "animal-1",
    animal_name: "Atlas",
    owner_name: "Victoria",
    photo_url: null,
    reservation_type: "Daycare",
    current_status: "checking_out",
    display_status: "checking_out",
    room: "Front Desk",
    notes: null,
    flags: {},
    status_started_at: "2026-07-01T12:00:00.000Z",
    completed_at: null,
    display_until: "2026-07-01T12:04:00.000Z",
    last_seen_from_gingr_at: "2026-07-01T12:00:00.000Z",
    raw_payload,
    hidden: false,
    updated_at: "2026-07-01T12:00:00.000Z"
  };
}

const webhookPayload = {
  source: "gingr_webhook",
  webhook_type: "checkout_basket_added",
  signature: "sig-abc123",
  entity_id: "res-1",
  entity_type: "reservation",
  gingr_event_id: "evt-9",
  event_timestamp: "2026-07-01T11:59:58.000Z",
  basket_added_by: "staff-user-42",
  entity_data: {
    added_to_basket: true,
    checkout_basket_added_at: "2026-07-01T11:59:59.000Z",
    owner_email: "owner@example.com",
    owner_phone: "555-0100",
    owner_address: "123 Main St",
    name: "Jane Owner",
    medical_notes: "Takes medication twice daily",
    animal: {
      name: "Atlas",
      breed: "Labrador",
      image_url: "https://cdn.gingrapp.com/a/atlas.jpg",
      owner: { email: "owner@example.com" }
    },
    reservation: { status_string: "Checking Out", owner_phone: "555-0100" }
  },
  record: { a_breed: "Labrador", profile_photo: { url: "https://cdn.gingrapp.com/a/p.jpg", token: "sig-abc123" } }
};

const original = dog(webhookPayload);
const publicDog = toPublicBoardDog(original);
const serialized = JSON.stringify(publicDog);

for (const marker of SECRET_MARKERS) {
  assert.ok(!serialized.includes(marker), `public board dog must not include ${marker}`);
}
assert.ok(!serialized.includes("Victoria"), "public board dog must not include the owner name");
assert.ok(!serialized.includes("\"signature\""), "signature key removed");
assert.equal("raw_payload" in publicDog, false, "public board dog omits the Gingr payload");
assert.equal("owner_name" in publicDog, false);
assert.equal("notes" in publicDog, false);
assert.equal("flags" in publicDog, false);
assert.equal(publicDog.id, toDisplayDogId(["dog-1", "res-1", "animal-1", "Atlas"]));
assert.notEqual(publicDog.id, "dog-1");
assert.ok(!publicDog.id.includes("res-1") && !publicDog.id.includes("animal-1"), "display id hides internal ids");
assert.equal("gingr_reservation_id" in publicDog, false);
assert.equal("gingr_animal_id" in publicDog, false);
assert.equal("room" in publicDog, false);
assert.equal(publicDog.animal_name, "Atlas");
assert.equal(publicDog.photo_url, null);
assert.equal(publicDog.reservation_type, "Daycare");
assert.equal(publicDog.display_status, "checking_out");
assert.equal(publicDog.current_status, "checking_out");
assert.equal(publicDog.status_started_at, original.status_started_at);
assert.equal(publicDog.display_until, original.display_until);
assert.equal(publicDog.updated_at, original.updated_at);

const staffDog = toStaffBoardDog(original);
const staffSerialized = JSON.stringify(staffDog);
for (const marker of SECRET_MARKERS) {
  assert.ok(!staffSerialized.includes(marker), `staff board dog must not include ${marker}`);
}
assert.equal((staffDog.raw_payload as Record<string, unknown>).basket_added_by, true, "actor kept as presence only");
assert.equal(((staffDog.raw_payload as Record<string, Record<string, unknown>>).entity_data).name, undefined);
assert.equal(
  ((staffDog.raw_payload as Record<string, Record<string, Record<string, unknown>>>).entity_data.animal).name,
  "Atlas",
  "animal name kept inside animal container"
);
assert.equal(staffDog.owner_name, "Victoria");
assert.equal((staffDog as LiveDog & { checkout_instruction?: string }).checkout_instruction, "Put in checkout box");

// Staff projection keeps the payload keys the board uses to detect a prompted checkout.
assert.equal(isPromptedCheckoutDog(staffDog), isPromptedCheckoutDog(original));
assert.equal(isPromptedCheckoutDog(staffDog), true);
assert.equal(getCheckoutPromptTimestamp(staffDog.raw_payload), getCheckoutPromptTimestamp(original.raw_payload));
assert.equal(getCheckoutPromptKey(staffDog), getCheckoutPromptKey(original));
assert.equal(getCheckoutFilterReason(staffDog.raw_payload), getCheckoutFilterReason(original.raw_payload));
assert.equal(extractLobbyBreed(staffDog), extractLobbyBreed(original));
assert.equal(getLobbyPromptedAt(staffDog), getLobbyPromptedAt(original));
assert.equal(resolveDogPhotoUrl(staffDog), resolveDogPhotoUrl(original));
assert.equal(isFastWebhookTransition(staffDog), isFastWebhookTransition(original));

const backOfHouse = dog({ source: "gingr_back_of_house", record: { status: "Going Home", owner_email: "owner@example.com" } });
assert.equal("raw_payload" in toPublicBoardDog(backOfHouse), false);
assert.equal(toStaffBoardDog(backOfHouse).raw_payload?.source, "gingr_back_of_house");
assert.ok(!JSON.stringify(toPublicBoardDog(backOfHouse)).includes("owner@example.com"));
assert.ok(!JSON.stringify(toStaffBoardDog(backOfHouse)).includes("owner@example.com"));

assert.equal(toPublicRawPayload(null), null);
assert.equal(toPublicRawPayload("not-an-object"), null);
assert.deepEqual(toPublicRawPayload({ entity_data: ["array-not-record"] }), {});

const deep = { payload: { payload: { payload: { payload: { breed: "Deep", email: "owner@example.com" } } } } };
assert.ok(!JSON.stringify(toPublicRawPayload(deep)).includes("owner@example.com"));

const response = toPublicLiveBoardResponse({
  checking_in: [original],
  checking_out: [original],
  counts: { checking_in: 1, checking_out: 1, total: 2 },
  last_updated: "2026-07-01T12:00:00.000Z"
});
const responseJson = JSON.stringify(response);
for (const marker of SECRET_MARKERS) {
  assert.ok(!responseJson.includes(marker), `live-board response must not include ${marker}`);
}
assert.ok(!responseJson.includes("Victoria"), "public live-board response omits the owner name");
assert.ok(!responseJson.includes("raw_payload"), "public live-board response omits the Gingr payload");
assert.equal(response.counts.total, 2);
assert.ok(JSON.stringify(original).includes("sig-abc123"), "input row is not mutated");
assert.equal(response.checking_out[0]?.id.startsWith("d_"), true);

const whiteboard: WhiteboardStateResponse = {
  version: "abc123version",
  updatedAt: "2026-07-01T12:00:00.000Z",
  boardType: "staff",
  syncRevision: 4,
  payload: {
    boardType: "staff",
    checkingInDogs: [
      {
        id: "dog-row-secret",
        gingr_animal_id: "animal-77",
        animal_name: "Atlas",
        owner_name: "Victoria",
        photo_url: "https://cdn.gingrapp.com/a/atlas.jpg",
        room: "Front Desk",
        display_status: "checking_in",
        status_started_at: "2026-07-01T12:00:00.000Z",
        display_until: "2026-07-01T12:10:00.000Z",
        notes: "Takes medication twice daily",
        hidden: true,
        last_seen_from_gingr_at: "2026-07-01T12:00:00.000Z",
        raw_payload: { owner_email: "owner@example.com", stripe_customer_id: "cus_secret_035" },
        gingr_reservation_id: "res-77"
      } as CastLiteDog
    ],
    checkingOutDogs: [],
    activePushNotice: {
      id: "push-secret",
      title: "Yard check",
      message: "Owner owner@example.com called 555-0100 about visa-4242",
      priority: "normal",
      display_mode: "normal",
      expires_at: null,
      is_daily_reminder: false,
      notes: "Takes medication twice daily",
      raw_payload: { stripe_customer_id: "cus_secret_035", owner_phone: "555-0100" },
      owner_email: "owner@example.com",
      allergies: "chicken allergy"
    } as CastLitePushNotice,
    activeGroomingPush: {
      id: "groom-row-secret",
      dog_id: "dog-row-secret",
      dog_name: "Atlas",
      dog_photo_url: "https://cdn.gingrapp.com/a/atlas.jpg",
      owner_name: "Victoria",
      owner_initial: "V",
      service: "Bath",
      groomer_name: "Avery",
      action: "Ready",
      notes: "grooming note about medication",
      user_notes: "Call 555-0100 about the card",
      safety_tags: ["chicken allergy"],
      requested_at: "2026-07-01T12:00:00.000Z",
      expires_at: "2026-07-01T13:00:00.000Z",
      gingr_display_status: "checked_in"
    },
    activeDailyReminder: {
      id: "reminder-secret",
      title: "Close the yard",
      message: "Reminder",
      priority: "normal",
      display_mode: "normal",
      expires_at: null,
      is_daily_reminder: true,
      daily_reminder_scheduled_time: "18:00",
      daily_reminder_audience: ["team_leader", "owner@example.com"],
      daily_reminder_sent_by_name: "Avery",
      daily_reminder_footer: "Footer 555-0100",
      user_notes: "medical flag note",
      raw_payload: { current_balance: "42.00" }
    } as CastLitePushNotice,
    activeVideoPush: {
      id: "video-secret",
      title: "Training clip",
      video_url: "https://cdn.example.com/training.mp4",
      mime_type: "video/mp4",
      thumbnail_url: null,
      expires_at: null,
      description: "Takes medication twice daily",
      pushed_by: "owner@example.com",
      raw_payload: { signature: "sig-abc123" }
    } as CastLiteVideoPush,
    footerMessage: "Welcome",
    lastUpdated: "2026-07-01T12:00:00.000Z"
  }
};

const publicBoard = projectWhiteboardStateResponse(whiteboard, "public");
const publicBoardJson = JSON.stringify(publicBoard);
for (const marker of ["Victoria", "Front Desk", "dog-row-secret", "animal-77", "res-77", "groom-row-secret", "owner@example.com", "cus_secret_035", "Takes medication twice daily", "grooming note", "user_notes", "555-0100", "chicken allergy", "visa-4242", "medical flag note", "sig-abc123", "current_balance", "raw_payload"]) {
  assert.ok(!publicBoardJson.includes(marker), `public whiteboard state must not include ${marker}`);
}
assert.equal(publicBoard.payload.boardType, "staff");
if (publicBoard.payload.boardType === "staff") {
  const painted = publicBoard.payload.checkingInDogs[0];
  assert.equal(painted.animal_name, "Atlas");
  assert.equal(painted.photo_url, "https://cdn.gingrapp.com/a/atlas.jpg");
  assert.equal(painted.display_status, "checking_in");
  assert.equal(painted.status_started_at, "2026-07-01T12:00:00.000Z");
  assert.ok(painted.id.startsWith("d_"));
  assert.equal("owner_name" in painted, false);
  assert.equal("room" in painted, false);
  assert.equal("gingr_animal_id" in painted, false);
  assert.equal("raw_payload" in painted, false);
  assert.equal("notes" in painted, false);
  const grooming = publicBoard.payload.activeGroomingPush;
  assert.ok(grooming);
  assert.equal(grooming.dog_name, "Atlas");
  assert.equal(grooming.service, "Bath");
  assert.equal("notes" in grooming, false);
  assert.equal("user_notes" in grooming, false);
  assert.equal("owner_name" in grooming, false);
  assert.equal("dog_id" in grooming, false);
  assert.equal("safety_tags" in grooming, false);
  assert.equal(publicBoard.payload.activePushNotice?.title, "Yard check");
  assert.equal(publicBoard.payload.activePushNotice?.message, "Owner called about");
  assert.equal(publicBoard.payload.activeDailyReminder?.title, "Close the yard");
  assert.equal(publicBoard.payload.activeDailyReminder?.daily_reminder_scheduled_time, "18:00");
  assert.deepEqual(publicBoard.payload.activeDailyReminder?.daily_reminder_audience, ["team_leader"]);
  assert.equal(publicBoard.payload.activeDailyReminder?.daily_reminder_footer, "Footer");
  assert.equal(publicBoard.payload.activeVideoPush?.title, "Training clip");
  assert.equal(publicBoard.payload.activeVideoPush?.video_url, "https://cdn.example.com/training.mp4");
  assert.equal("description" in (publicBoard.payload.activeVideoPush ?? {}), false);
  assert.equal("raw_payload" in (publicBoard.payload.activePushNotice ?? {}), false);
}

const staffBoard = projectWhiteboardStateResponse(whiteboard, "staff");
if (staffBoard.payload.boardType === "staff") {
  const staffPainted = staffBoard.payload.checkingInDogs[0];
  assert.equal(staffPainted.id, "dog-row-secret");
  assert.equal(staffPainted.owner_name, "Victoria");
  assert.equal(staffPainted.room, "Front Desk");
  assert.equal(staffBoard.payload.activeGroomingPush?.notes, "grooming note about medication");
  assert.equal(
    staffBoard.payload.activePushNotice?.message,
    "Owner owner@example.com called 555-0100 about visa-4242"
  );
  assert.equal("raw_payload" in (staffBoard.payload.activePushNotice ?? {}), false);
  assert.equal(staffBoard.payload.activeVideoPush?.video_url, "https://cdn.example.com/training.mp4");
  assert.equal("description" in (staffBoard.payload.activeVideoPush ?? {}), false);
}
assert.ok(JSON.stringify(whiteboard).includes("Victoria"), "whiteboard input is not mutated");

const nestedRecord = {
  owner_email: "owner@example.com",
  owner_phone: "555-0100",
  owner_name: "Jane Owner",
  room: "Front Desk",
  notes: "Takes medication twice daily",
  allergies: "chicken allergy",
  stripe_customer_id: "cus_secret_035",
  current_balance: "42.00",
  signature: "sig-abc123",
  raw_payload: { entity_data: { medical_notes: "Takes medication twice daily" } }
};
if (whiteboard.payload.boardType !== "staff") {
  throw new Error("whiteboard fixture must be the staff board");
}
const nestedBoard = projectWhiteboardStateResponse(
  {
    ...whiteboard,
    payload: {
      ...whiteboard.payload,
      activePushNotice: {
        ...whiteboard.payload.activePushNotice!,
        priority: nestedRecord as unknown as CastLitePushNotice["priority"]
      },
      activeDailyReminder: {
        ...whiteboard.payload.activeDailyReminder!,
        display_mode: nestedRecord as unknown as CastLitePushNotice["display_mode"],
        notice_type: nestedRecord as unknown as CastLitePushNotice["notice_type"]
      },
      activeVideoPush: {
        ...whiteboard.payload.activeVideoPush!,
        id: nestedRecord as unknown as CastLiteVideoPush["id"]
      }
    }
  },
  "public"
);
const nestedJson = JSON.stringify(nestedBoard);
for (const marker of ["owner@example.com", "555-0100", "Jane Owner", "Front Desk", "Takes medication twice daily", "chicken allergy", "cus_secret_035", "current_balance", "sig-abc123", "raw_payload", "medical_notes", "entity_data"]) {
  assert.ok(!nestedJson.includes(marker), `nested public notice must not include ${marker}`);
}
if (nestedBoard.payload.boardType === "staff") {
  assert.equal(nestedBoard.payload.activePushNotice?.priority, "normal");
  assert.equal(nestedBoard.payload.activePushNotice?.title, "Yard check");
  assert.equal(nestedBoard.payload.activeDailyReminder?.display_mode, "normal");
  assert.equal(nestedBoard.payload.activeDailyReminder?.notice_type, undefined);
  assert.equal(nestedBoard.payload.activeDailyReminder?.title, "Close the yard");
  assert.equal(nestedBoard.payload.activeVideoPush?.id, "");
  assert.equal(nestedBoard.payload.activeVideoPush?.title, "Training clip");
  assert.equal(nestedBoard.payload.activeVideoPush?.video_url, "https://cdn.example.com/training.mp4");
}

console.log("public board feed tests passed");
