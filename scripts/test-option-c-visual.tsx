import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DogStatusCard } from "../components/board/DogStatusCard";
import { GingrHandlingIcon } from "../components/board/GingrHandlingIcon";
import { CastLiteDogCard } from "../components/cast-lite/CastLiteDogCard";
import { collectHandlingInstructions, paginateFighterComments } from "../lib/staff/fighter-rotation-notice";
import { toStaffHandlingCard, type StaffHandlingProfile } from "../lib/staff/staff-handling-profiles";
import type { LiveDog } from "../lib/types";
import { projectWhiteboardStateResponseForRequest, toPublicCastDog } from "../lib/whiteboard/public-state";
import type { CastLiteDog, WhiteboardStateResponse } from "../lib/whiteboard/state";

const root = new URL("..", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

async function main() {

const FULL_NOTE =
  "Keep separate from the other large dog in yard two for the whole visit, and use two handlers at the gate before he meets anyone.";
assert.ok(FULL_NOTE.length > 96);

const profile: StaffHandlingProfile = {
  animalId: "10",
  fighter: true,
  rotation: true,
  comments: [
    { kind: "fighter", text: FULL_NOTE },
    { kind: "rotation", text: "Rotate yards every 20 minutes and stay with him at the gate." }
  ],
  fighterIconClass: "fa-paw",
  fighterIconTitle: "Fighter",
  rotationIconClass: "fa-sync",
  rotationIconTitle: "Rotation",
  updatedAt: "2026-12-03T18:00:00.000Z"
};

const card = toStaffHandlingCard(profile);
assert.equal(card?.fighter, true);
assert.equal(card?.rotation, true);
assert.equal(card?.fighterIconClass, "fa fa-paw");
assert.equal(card?.rotationIconClass, "fa fa-sync");
assert.equal(card?.instruction, `${FULL_NOTE}\n\nRotate yards every 20 minutes and stay with him at the gate.`);
assert.equal((card?.instruction?.match(/Keep separate/g) ?? []).length, 1);
assert.equal("summary" in (card ?? {}), false);
assert.equal("detail" in (card ?? {}), false);

function liveDog(partial: Partial<LiveDog> & Pick<LiveDog, "animal_name">): LiveDog {
  return {
    id: partial.id ?? "dog-1",
    gingr_reservation_id: null,
    gingr_animal_id: partial.gingr_animal_id ?? "10",
    animal_name: partial.animal_name,
    owner_name: partial.owner_name ?? "Alex Owner",
    photo_url: partial.photo_url ?? "/assets/fitdog/paw-accent.svg",
    reservation_type: null,
    current_status: "checking_in",
    display_status: partial.display_status ?? "checking_in",
    room: partial.room ?? "Yard 2",
    notes: null,
    flags: {},
    status_started_at: "2026-12-03T18:00:00.000Z",
    completed_at: null,
    display_until: null,
    last_seen_from_gingr_at: null,
    hidden: false,
    updated_at: "2026-12-03T18:00:00.000Z",
    handling: partial.handling
  };
}

function castDog(partial: Partial<CastLiteDog> & Pick<CastLiteDog, "animal_name">): CastLiteDog {
  return {
    id: partial.id ?? "dog-1",
    gingr_animal_id: partial.gingr_animal_id ?? "10",
    animal_name: partial.animal_name,
    owner_name: partial.owner_name ?? "Alex Owner",
    photo_url: partial.photo_url ?? "/assets/fitdog/paw-accent.svg",
    room: partial.room ?? "Yard 2",
    display_status: partial.display_status ?? "checking_in",
    status_started_at: "2026-12-03T18:00:00.000Z",
    display_until: null,
    handling: partial.handling
  };
}

function handling(partial: Partial<NonNullable<LiveDog["handling"]>>): NonNullable<LiveDog["handling"]> {
  return {
    fighter: partial.fighter ?? false,
    rotation: partial.rotation ?? false,
    instruction: partial.instruction ?? null,
    fighterIconClass: partial.fighterIconClass ?? null,
    fighterIconTitle: partial.fighterIconTitle ?? null,
    rotationIconClass: partial.rotationIconClass ?? null,
    rotationIconTitle: partial.rotationIconTitle ?? null
  };
}

function assertMarks(html: string, options: { fighter: boolean; rotation: boolean; note: string | null }) {
  assert.equal(html.includes("board-handling-badge--fighter"), options.fighter);
  assert.equal(html.includes("board-handling-badge--rotation"), options.rotation);
  assert.equal(html.includes("PawPrint"), false);
  assert.equal(html.includes("RefreshCw"), false);
  assert.equal(html.includes("line-clamp"), false);
  if (options.fighter) assert.match(html, /data-gingr-icon="fa fa-paw"/);
  if (options.rotation) assert.match(html, /data-gingr-icon="fa fa-sync"/);
  if (!options.fighter) assert.equal(html.includes("fa fa-paw"), false);
  if (!options.rotation) assert.equal(html.includes("fa fa-sync"), false);
  if (options.note) {
    assert.equal(html.includes(options.note), true);
    const prefix = options.note.slice(0, 40);
    assert.equal(html.split(prefix).length - 1, 1);
    assert.equal(html.includes("board-handling-instruction"), true);
  } else {
    assert.equal(html.includes("board-handling-instruction"), false);
  }
}

const cases = [
  { name: "fighter", fighter: true, rotation: false, note: FULL_NOTE },
  { name: "rotation", fighter: false, rotation: true, note: FULL_NOTE },
  { name: "both", fighter: true, rotation: true, note: FULL_NOTE },
  { name: "badge-only", fighter: true, rotation: false, note: null }
] as const;

for (const entry of cases) {
  const row = handling({
    fighter: entry.fighter,
    rotation: entry.rotation,
    instruction: entry.note,
    fighterIconClass: entry.fighter ? "fa fa-paw" : null,
    fighterIconTitle: entry.fighter ? "Fighter" : null,
    rotationIconClass: entry.rotation ? "fa fa-sync" : null,
    rotationIconTitle: entry.rotation ? "Rotation" : null
  });
  const statusHtml = renderToStaticMarkup(
    createElement(DogStatusCard, { dog: liveDog({ animal_name: "Shiva", handling: row }), mode: "in" })
  );
  const castHtml = renderToStaticMarkup(
    createElement(CastLiteDogCard, { dog: castDog({ animal_name: "Shiva", handling: row }), mode: "in" })
  );
  assertMarks(statusHtml, entry);
  assertMarks(castHtml, entry);
  assert.match(statusHtml, /src="\/assets\/fitdog\/paw-accent\.svg"/);
  assert.match(castHtml, /src="\/assets\/fitdog\/paw-accent\.svg"/);
}

const alertIcons = renderToStaticMarkup(
  createElement(
    "div",
    null,
    createElement(GingrHandlingIcon, { className: "fa-fighter-jet", title: "Fighter/Rotations" }),
    createElement(GingrHandlingIcon, { className: "fa-sync", title: "Rotation" }),
    createElement(GingrHandlingIcon, { className: "not-an-icon", title: "Nope" })
  )
);
assert.match(alertIcons, /data-gingr-icon="fa fa-fighter-jet"/);
assert.match(alertIcons, /data-gingr-icon="fa fa-sync"/);
assert.equal(alertIcons.includes("not-an-icon"), false);
const alertSource = read("components/ops-alert/FighterRotationAlertBoard.tsx");
assert.match(alertSource, /GingrHandlingIcon className=\{dog\.fighterIconClass\}/);
assert.match(alertSource, /GingrHandlingIcon className=\{dog\.rotationIconClass\}/);
assert.match(alertSource, /\{comment\.text\}/);
assert.equal(alertSource.includes("slice(0,"), false);

const repeated = FULL_NOTE.repeat(4);
const paged = paginateFighterComments([{ kind: "combined", text: repeated }]);
const pagedWords = paged.flatMap((page) => page.flatMap((comment) => comment.text.split(/\s+/).filter(Boolean)));
assert.deepEqual(pagedWords, repeated.split(/\s+/));
assert.ok(paged.length > 1);

function castSource(animalId: string, name: string): CastLiteDog {
  return castDog({ id: animalId, gingr_animal_id: animalId, animal_name: name, handling: undefined });
}

function staffWhiteboard(dogs: CastLiteDog[]): WhiteboardStateResponse {
  return {
    version: "board-v",
    updatedAt: "2026-12-03T18:00:00.000Z",
    boardType: "staff",
    syncRevision: 1,
    payload: {
      boardType: "staff",
      checkingInDogs: dogs,
      checkingOutDogs: [],
      activePushNotice: null,
      activeGroomingPush: null,
      activeDailyReminder: null,
      activeVideoPush: null,
      footerMessage: null,
      lastUpdated: "2026-12-03T18:00:00.000Z"
    }
  };
}

const profiles = new Map([["10", profile]]);
const source = staffWhiteboard([castSource("10", "Shiva")]);
const withheld = projectWhiteboardStateResponseForRequest(source, "staff", false, profiles);
assert.equal(JSON.stringify(withheld).includes(FULL_NOTE), false);
assert.equal(JSON.stringify(withheld).includes("\"handling\""), false);

const revealed = projectWhiteboardStateResponseForRequest(source, "staff", true, profiles);
assert.equal(revealed.payload.boardType, "staff");
if (revealed.payload.boardType === "staff") {
  assert.equal(revealed.payload.checkingInDogs[0]?.handling?.instruction?.includes(FULL_NOTE), true);
  assert.equal(revealed.payload.checkingInDogs[0]?.handling?.fighterIconClass, "fa fa-paw");
  assert.equal(revealed.payload.checkingInDogs[0]?.handling?.rotationIconClass, "fa fa-sync");
}
assert.equal(source.payload.boardType, "staff");
if (source.payload.boardType === "staff") {
  assert.equal(source.payload.checkingInDogs[0]?.handling, undefined);
}
assert.equal(revealed.version, source.version);

const publicBody = projectWhiteboardStateResponseForRequest(source, "public", false, profiles);
assert.equal(JSON.stringify(publicBody).includes(FULL_NOTE), false);
assert.equal(JSON.stringify(publicBody).includes("fa-paw"), false);
const publicDog = toPublicCastDog({
  ...castSource("10", "Shiva"),
  handling: handling({ fighter: true, instruction: FULL_NOTE, fighterIconClass: "fa fa-paw" })
});
assert.equal("handling" in publicDog, false);
assert.equal(JSON.stringify(publicDog).includes(FULL_NOTE), false);

const lobby: WhiteboardStateResponse = {
  version: "lobby-v",
  updatedAt: "2026-12-03T18:00:00.000Z",
  boardType: "lobby",
  syncRevision: 1,
  payload: {
    boardType: "lobby",
    featured: null,
    queue: [],
    activeCount: 0,
    settings: { footer_message: null, lobby_message: null, show_events: false, show_promotions: false },
    lastUpdated: "2026-12-03T18:00:00.000Z"
  }
};
const lobbyBody = projectWhiteboardStateResponseForRequest(lobby, "public", true, profiles);
assert.equal(JSON.stringify(lobbyBody).includes("handling"), false);
assert.equal(JSON.stringify(lobbyBody).includes(FULL_NOTE), false);

const classified = collectHandlingInstructions(
  [
    { animalId: "10", title: "Fighter", className: "fa-paw", comment: FULL_NOTE, isDeleted: false },
    { animalId: "11", title: "Meds", className: "fa-pills", comment: "Give the pill", isDeleted: false }
  ],
  "10"
);
assert.equal(classified?.fighter, true);
assert.equal(classified?.rotation, false);
assert.equal(classified?.fighterIconClass, "fa fa-paw");
assert.equal(classified?.comments[0]?.text, FULL_NOTE);
const rotationClass = collectHandlingInstructions(
  [{ animalId: "12", title: "Rotation", className: "fa-sync", comment: "Rotate yards every 20 minutes.", isDeleted: false }],
  "12"
);
assert.equal(rotationClass?.rotationIconClass, "fa fa-sync");
const combinedClass = collectHandlingInstructions(
  [{ animalId: "13", title: "Fighter/Rotations", className: "fa-fighter-jet", comment: null, isDeleted: false }],
  "13"
);
assert.equal(combinedClass?.fighterIconClass, "fa fa-fighter-jet");
assert.equal(combinedClass?.rotationIconClass, "fa fa-fighter-jet");

const profilesSource = read("lib/staff/staff-handling-profiles.ts");
const reconcileSource = profilesSource.slice(profilesSource.indexOf("export async function reconcilePresentStaffHandlingProfiles"));
assert.equal(reconcileSource.includes("sendFighterRotationEmail"), false);
assert.equal(reconcileSource.includes("upsertFighterRotationNoticeState"), false);
assert.equal(reconcileSource.includes("fighter-rotation-replay"), false);
assert.equal(reconcileSource.includes("skipNotifications"), false);
assert.match(profilesSource, /schedulePresentStaffHandlingReconcile/);

const route = read("app/api/whiteboard/state/route.ts");
assert.match(route, /projectWhiteboardStateResponseForRequest\(state, audience, reveal, profiles\)/);
assert.match(route, /schedulePresentStaffHandlingReconcile\(\)/);
assert.equal(route.includes("attachWhiteboardStaffHandling"), false);
assert.equal(route.includes("reconcileBoardedHandlingProfiles"), false);
assert.match(route, /persistWhiteboardState\(supabase, state\)/);
assert.match(route, /setTtlCache\(lastGoodKey, state, 120_000\)/);
assert.equal(route.includes("sendFighterRotationEmail"), false);
assert.equal(route.includes("fighter-rotation-replay"), false);

for (const path of ["components/board/DogStatusCard.tsx", "components/cast-lite/CastLiteDogCard.tsx"]) {
  const source = read(path);
  assert.equal(source.includes("PawPrint"), false, path);
  assert.equal(source.includes("RefreshCw"), false, path);
  assert.equal(source.includes("line-clamp"), false, path);
}
assert.equal(alertSource.includes("RefreshCw"), false);
assert.equal(alertSource.includes("<PawPrint"), true);

const iconCss = read("app/gingr-animal-icons.css");
assert.match(iconCss, /\.gingr-animal-icon\.fa-fighter-jet:before/);
assert.match(iconCss, /\.gingr-animal-icon\.fa-paw:before/);
assert.match(iconCss, /\.gingr-animal-icon\.fa-refresh:before/);
assert.match(iconCss, /\.gingr-animal-icon\.fa-sync:before/);
const fontStat = statSync(new URL("public/assets/gingr/font-awesome/fontawesome-webfont.woff2", root));
assert.ok(fontStat.size > 10_000);
const fontMagic = readFileSync(new URL("public/assets/gingr/font-awesome/fontawesome-webfont.woff2", root)).subarray(0, 4).toString("ascii");
assert.equal(fontMagic, "wOF2");

const castLite = read("lib/whiteboard/state.ts");
const caster = castLite.slice(castLite.indexOf("function toCastLiteDog"), castLite.indexOf("function toCastLitePushNotice"));
assert.equal(caster.includes("handling"), false);

console.log("option-c-visual: ok");
}

void main();
