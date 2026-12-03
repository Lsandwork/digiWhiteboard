import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isFighterRotationIcon,
  pickFighterRotationIcon
} from "../lib/gingr-custom-animal-icons";
import {
  buildFighterRotationDogNotice,
  buildFighterRotationNoticeInput,
  shouldEvaluateFighterOnCheckIn,
  commentMentionsDogName,
  evaluateFighterRotationConflicts,
  findDogsMentionedInComment,
  FIGHTER_ROTATION_DURATION_MS,
  FIGHTER_ROTATION_NOTICE_TITLE
} from "../lib/staff/fighter-rotation-alerts";
import {
  classifyHandlingIcon,
  collectHandlingInstructions,
  fighterRotationStillVisible,
  mergeFighterRotationDogs,
  paginateFighterComments,
  parseFighterRotationNotice,
  serializeFighterRotationNotice
} from "../lib/staff/fighter-rotation-notice";

assert.equal(isFighterRotationIcon({ title: "Fighter/Rotations", className: null }), true);
assert.equal(isFighterRotationIcon({ title: "Meds", className: "fa-pills" }), false);
assert.equal(isFighterRotationIcon({ title: "Alert", className: "fa-fighter-jet" }), true);

const picked = pickFighterRotationIcon(
  [
    {
      id: "1",
      animalId: "10",
      title: "Fighter/Rotations",
      comment: "Keep away from Max",
      className: "fa-fighter-jet",
      checkinAlert: true,
      isDeleted: false
    }
  ],
  "10"
);
assert.equal(picked?.comment, "Keep away from Max");

assert.equal(commentMentionsDogName("Keep away from Max during play", "Max"), true);
assert.equal(commentMentionsDogName("Keep away from Maxine", "Max"), false);
assert.equal(commentMentionsDogName("Rotate with <b>Buddy</b>", "Buddy"), true);

const mentioned = findDogsMentionedInComment("No Max or Buddy together", [
  { animalId: "1", dogName: "Max" },
  { animalId: "2", dogName: "Buddy" },
  { animalId: "3", dogName: "Luna" }
]);
assert.deepEqual(
  mentioned.map((dog) => dog.dogName).sort(),
  ["Buddy", "Max"]
);

const namedConflict = evaluateFighterRotationConflicts({
  arrivingAnimalId: "99",
  arrivingDogName: "Rex",
  arrivingIcon: null,
  checkedInDogs: [
    { animalId: "99", dogName: "Rex", ownerName: null, reservationId: null },
    { animalId: "1", dogName: "Max", ownerName: null, reservationId: null }
  ],
  otherIcons: new Map([
    ["1", { animalId: "1", title: "Fighter/Rotations", comment: "Separate from Rex", iconId: "a" }]
  ])
});
assert.ok(namedConflict);
assert.equal(namedConflict?.relatedDogs[0]?.dogName, "Max");
assert.match(namedConflict?.comments[0] ?? "", /Max:/);

const arrivingCommentConflict = evaluateFighterRotationConflicts({
  arrivingAnimalId: "99",
  arrivingDogName: "Rex",
  arrivingIcon: {
    animalId: "99",
    title: "Fighter/Rotations",
    comment: "Small group only — watch energy",
    iconId: "b"
  },
  checkedInDogs: [
    { animalId: "99", dogName: "Rex", ownerName: null, reservationId: null },
    { animalId: "1", dogName: "Max", ownerName: null, reservationId: null }
  ],
  otherIcons: new Map([["1", null]])
});
assert.ok(arrivingCommentConflict, "arriving Fighter/Rotations comment should alert when others are in");
assert.match(arrivingCommentConflict?.comments[0] ?? "", /Rex:/);

const noOthers = evaluateFighterRotationConflicts({
  arrivingAnimalId: "99",
  arrivingDogName: "Rex",
  arrivingIcon: {
    animalId: "99",
    title: "Fighter/Rotations",
    comment: "Small group only",
    iconId: "b"
  },
  checkedInDogs: [{ animalId: "99", dogName: "Rex", ownerName: null, reservationId: null }],
  otherIcons: new Map()
});
assert.equal(noOthers, null);

const fixedNow = Date.parse("2026-12-02T02:02:00.000Z");
const notice = buildFighterRotationNoticeInput(namedConflict!, fixedNow);
assert.equal(notice.title, FIGHTER_ROTATION_NOTICE_TITLE);
assert.equal(notice.priority, "urgent");
assert.equal(notice.display_mode, "urgent");
assert.equal(notice.display_duration_minutes, 2);
assert.equal(shouldEvaluateFighterOnCheckIn("checking_in", false), true);
assert.equal(shouldEvaluateFighterOnCheckIn("checking_in", true), false);
assert.equal(shouldEvaluateFighterOnCheckIn("checking_out", false), false);
const webhookRoute = readFileSync(new URL("../app/api/gingr/webhook/route.ts", import.meta.url), "utf8");
const fighterCall = webhookRoute.indexOf("shouldEvaluateFighterOnCheckIn(boardWebhookType, duplicateEvent)");
const deferredWork = webhookRoute.indexOf("after(async () => {");
const displayWindowGuard = webhookRoute.indexOf('!("display_until" in row)');
assert.ok(fighterCall > 0 && fighterCall < deferredWork, "fighter alert must finish in the request, before after()");
assert.ok(displayWindowGuard > deferredWork, "display_until only gates the deferred Shelly path");
assert.equal(FIGHTER_ROTATION_DURATION_MS, 120_000);
assert.equal(Date.parse(String(notice.expires_at)) - fixedNow, 120_000);
const parsedNotice = parseFighterRotationNotice(String(notice.message));
assert.equal(parsedNotice?.dogs[0]?.dogName, "Rex");
assert.match(parsedNotice?.dogs[0]?.comments[0]?.text ?? "", /Separate from Rex/);
assert.equal(notice.message?.includes("owner"), false);

assert.equal(classifyHandlingIcon({ title: "Fighter", className: "fa-paw" }), "fighter");
assert.equal(classifyHandlingIcon({ title: "Rotation", className: "fa-sync" }), "rotation");
assert.equal(classifyHandlingIcon({ title: "Fighter/Rotations", className: "fa-fighter-jet" }), "both");
assert.equal(classifyHandlingIcon({ title: "Meds", className: "fa-sync" }), null);
assert.equal(classifyHandlingIcon({ title: "Meds", className: "fa-pills" }), null);

const instructions = collectHandlingInstructions(
  [
    {
      animalId: "10",
      title: "Fighter",
      className: "fa-paw",
      comment: "Muzzle for greetings",
      isDeleted: false
    },
    {
      animalId: "10",
      title: "Rotation",
      className: "fa-sync",
      comment: "Rotate yards every 20 minutes",
      isDeleted: false
    },
    {
      animalId: "99",
      title: "Fighter",
      className: "fa-paw",
      comment: "Wrong dog",
      isDeleted: false
    }
  ],
  "10"
);
assert.equal(instructions?.fighter, true);
assert.equal(instructions?.rotation, true);
assert.deepEqual(
  instructions?.comments.map((comment) => comment.text),
  ["Muzzle for greetings", "Rotate yards every 20 minutes"]
);

const iconOnly = collectHandlingInstructions(
  [
    {
      animalId: "10",
      title: "Fighter",
      className: "fa-paw",
      comment: null,
      isDeleted: false
    }
  ],
  "10"
);
assert.ok(iconOnly, "assigned Fighter icon alone must trigger without comments or a second dog");
assert.equal(iconOnly?.fighter, true);
assert.equal(iconOnly?.rotation, false);
assert.equal(iconOnly?.comments.length, 0);

const badgeOnlyNotice = buildFighterRotationDogNotice({
  animalId: "10",
  dogName: "Solo",
  fighter: true,
  rotation: false,
  comments: [],
  nowMs: fixedNow
});
const badgeOnlyParsed = parseFighterRotationNotice(serializeFighterRotationNotice([badgeOnlyNotice]));
assert.equal(badgeOnlyParsed?.dogs[0]?.dogName, "Solo");
assert.equal(badgeOnlyParsed?.dogs[0]?.comments.length, 0);

const first = buildFighterRotationDogNotice({
  animalId: "10",
  dogName: "Shiva",
  fighter: true,
  rotation: true,
  comments: [{ kind: "combined", text: "DEMO – DEMO – TEST – disregard" }],
  nowMs: fixedNow
});
const second = buildFighterRotationDogNotice({
  animalId: "11",
  dogName: "Luna",
  fighter: false,
  rotation: true,
  comments: [{ kind: "rotation", text: "Small group only" }],
  nowMs: fixedNow + 30_000
});
const queued = mergeFighterRotationDogs([first], second, fixedNow + 30_000);
assert.equal(queued.outcome, "queued");
assert.equal(queued.dogs[0]?.expiresAt, first.expiresAt);
assert.equal(queued.dogs[1]?.animalId, "11");
const duplicate = mergeFighterRotationDogs(queued.dogs, { ...second, expiresAt: new Date(fixedNow + 999_999).toISOString() }, fixedNow + 40_000);
assert.equal(duplicate.outcome, "duplicate");
assert.equal(duplicate.dogs[1]?.expiresAt, second.expiresAt);
const recheck = buildFighterRotationDogNotice({
  animalId: "10",
  dogName: "Shiva",
  fighter: true,
  rotation: true,
  comments: [{ kind: "combined", text: "DEMO – DEMO – TEST – disregard" }],
  nowMs: fixedNow + 180_000
});
const renewed = mergeFighterRotationDogs([first], recheck, fixedNow + 180_000);
assert.equal(renewed.outcome, "queued", "an expired dog's later check-in starts a new 120s window");
assert.equal(renewed.dogs.length, 1);
assert.equal(renewed.dogs[0]?.expiresAt, recheck.expiresAt);
assert.notEqual(renewed.dogs[0]?.expiresAt, first.expiresAt);
assert.equal(fighterRotationStillVisible(parseNotice(queued.dogs), fixedNow + 121_000), true);
assert.equal(fighterRotationStillVisible(parseNotice([first]), fixedNow + 120_000), false);

const longText = "Keep the dog in a small group. ".repeat(20).trim();
const pages = paginateFighterComments([{ kind: "fighter", text: longText }]);
assert.ok(pages.length > 1);
assert.equal(pages.map((page) => page.map((line) => line.text).join(" ")).join(" ").replace(/\s+/g, " "), longText);
assert.equal(pages.some((page) => page.some((line) => line.text.includes("…") || line.text.includes("..."))), false);

function parseNotice(dogs: typeof queued.dogs) {
  return `FRNOTICE1\n${JSON.stringify({ v: 1, dogs })}`;
}

console.log("fighter-rotation-alerts: ok");
