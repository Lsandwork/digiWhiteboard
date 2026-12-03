import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  areCheckoutListsEquivalent,
  buildGingrCheckoutKeySet,
  isDogInGingrCheckoutBasket,
  isWebhookCheckoutWithinCacheGrace,
  mergeBoardResponse,
  mergeCheckoutDogs,
  reconcileGingrSourcedCheckouts,
  shouldShowCheckoutAgainstBasket
} from "../lib/board-checkout-merge";
import type { LiveDog } from "../lib/types";

function dog(id: string, source: string): LiveDog {
  return {
    id,
    gingr_reservation_id: id,
    gingr_animal_id: `animal-${id}`,
    animal_name: `Dog ${id}`,
    owner_name: null,
    photo_url: null,
    reservation_type: "Daycare",
    current_status: "checking_out",
    display_status: "checking_out",
    room: null,
    notes: null,
    flags: {},
    status_started_at: "2026-07-01T16:00:00.000Z",
    completed_at: null,
    display_until: null,
    last_seen_from_gingr_at: null,
    raw_payload: { source },
    hidden: false,
    updated_at: "2026-07-01T16:00:00.000Z"
  };
}

const gingrDog = dog("1", "gingr_back_of_house");
const webhookDog = dog("2", "gingr webhook");

assert.equal(mergeCheckoutDogs([gingrDog], [webhookDog]).length, 2);

const reconciled = reconcileGingrSourcedCheckouts(mergeCheckoutDogs([gingrDog], [webhookDog]), [webhookDog]);
assert.equal(reconciled.length, 1);
assert.equal(reconciled[0]?.id, "2");

const restarted = mergeCheckoutDogs(
  [{ ...gingrDog, status_started_at: "2026-07-01T16:04:45.000Z", display_until: "2026-07-01T16:07:45.000Z" }],
  [{ ...gingrDog, id: "stored", status_started_at: "2026-07-01T16:00:00.000Z", display_until: "2026-07-01T16:03:00.000Z" }]
);
assert.equal(restarted.length, 1);
assert.equal(restarted[0]?.status_started_at, "2026-07-01T16:00:00.000Z");
assert.equal(restarted[0]?.display_until, "2026-07-01T16:03:00.000Z");

const keys = buildGingrCheckoutKeySet([gingrDog]);
assert.equal(isDogInGingrCheckoutBasket(gingrDog, keys), true);
assert.equal(isDogInGingrCheckoutBasket(webhookDog, keys), false);

const completedCheckout = {
  ...webhookDog,
  current_status: "checked_out",
  completed_at: "2026-07-01T16:00:05.000Z",
  display_until: "2026-07-01T16:05:00.000Z"
};
const nowMs = new Date("2026-07-01T16:01:00.000Z").getTime();
assert.equal(
  shouldShowCheckoutAgainstBasket(completedCheckout, new Set(), nowMs),
  true,
  "completed checkout stays visible until display_until even when missing from basket"
);

// Gingr marks checkout complete seconds after the prompt — the client bridge must
// still cover that dog while a stale instance catches up.
const justCompletedMs = new Date("2026-07-01T16:00:08.000Z").getTime();
assert.equal(
  isWebhookCheckoutWithinCacheGrace(completedCheckout, justCompletedMs),
  true,
  "completion does not cancel the client cache bridge"
);

// Past the bridge the server is authoritative, so the client must stop re-adding.
assert.equal(
  isWebhookCheckoutWithinCacheGrace(completedCheckout, nowMs),
  false,
  "client bridge is short-lived; the server owns the full display window"
);

const withoutHandling = dog("handling-1", "gingr_webhook");
const withHandling: LiveDog = {
  ...withoutHandling,
  handling: {
    fighter: true,
    rotation: true,
    instruction: "Keep separate from Buddy",
    fighterIconClass: "fa fa-paw",
    fighterIconTitle: "Fighter",
    rotationIconClass: "fa fa-sync",
    rotationIconTitle: "Rotation"
  }
};

assert.equal(
  areCheckoutListsEquivalent([withoutHandling], [withHandling]),
  false,
  "newly attached Fighter/Rotation handling must invalidate equivalence"
);
assert.equal(
  areCheckoutListsEquivalent([withHandling], [withHandling]),
  true,
  "identical handling stays equivalent"
);

const stickyKeepsHandling = mergeCheckoutDogs(
  [{ ...withoutHandling, photo_url: "https://example.com/a.jpg" }],
  [withHandling]
);
assert.equal(stickyKeepsHandling[0]?.handling?.instruction, "Keep separate from Buddy");

const boardAfterReveal = mergeBoardResponse(
  {
    checking_in: [withoutHandling],
    checking_out: [],
    counts: { checking_in: 1, checking_out: 0, total: 1 },
    last_updated: "2026-07-01T16:00:00.000Z"
  },
  {
    checking_in: [withHandling],
    checking_out: [],
    counts: { checking_in: 1, checking_out: 0, total: 1 },
    last_updated: "2026-07-01T16:00:00.000Z"
  }
);
assert.equal(
  boardAfterReveal.checking_in[0]?.handling?.instruction,
  "Keep separate from Buddy",
  "post-enroll handling must replace the pre-cookie paint"
);

const boardClient = readFileSync(new URL("../components/BoardClient.tsx", import.meta.url), "utf8");
assert.match(
  boardClient,
  /staffDisplayEnrollment\.enrolled/,
  "BoardClient must refresh after staff-display enrollment issues the cookie"
);
assert.match(boardClient, /reloadOverlays\(\{ fresh: true \}\)/);

console.log("board checkout merge tests passed");
