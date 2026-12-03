import { toDisplayDogId } from "@/lib/board-public-dog";
import type { LiveBoardAudience } from "@/lib/board-audience";
import type {
  CastLiteDog,
  CastLiteGroomingPush,
  StaffWhiteboardStatePayload,
  WhiteboardStateResponse
} from "@/lib/whiteboard/state";

type DogSource = CastLiteDog & {
  gingr_reservation_id?: string | null;
  notes?: string | null;
  user_notes?: string | null;
  raw_payload?: unknown;
  hidden?: boolean | null;
  last_seen_from_gingr_at?: string | null;
};

type GroomingSource = CastLiteGroomingPush & Record<string, unknown>;

function stringOrNull(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Unsigned staff-board paint. Owner, room, notes, and internal ids stay off. */
export function toPublicCastDog(dog: DogSource): CastLiteDog {
  return {
    id: toDisplayDogId([dog.id, dog.gingr_reservation_id, dog.gingr_animal_id, dog.animal_name]),
    animal_name: dog.animal_name,
    photo_url: stringOrNull(dog.photo_url),
    display_status: dog.display_status,
    status_started_at: stringOrNull(dog.status_started_at),
    display_until: stringOrNull(dog.display_until)
  };
}

/** Signed-in staff. Owner and room are added here, not by spreading the row. */
export function toStaffCastDog(dog: DogSource): CastLiteDog {
  return {
    id: dog.id,
    gingr_animal_id: stringOrNull(dog.gingr_animal_id),
    animal_name: dog.animal_name,
    owner_name: stringOrNull(dog.owner_name),
    photo_url: stringOrNull(dog.photo_url),
    room: stringOrNull(dog.room),
    display_status: dog.display_status,
    status_started_at: stringOrNull(dog.status_started_at),
    display_until: stringOrNull(dog.display_until)
  };
}

function toPublicGrooming(notice: GroomingSource): CastLiteGroomingPush {
  return {
    id: toDisplayDogId([notice.id, notice.dog_id, notice.dog_name]),
    dog_name: notice.dog_name,
    dog_photo_url: stringOrNull(notice.dog_photo_url),
    service: notice.service,
    groomer_name: notice.groomer_name,
    action: notice.action,
    requested_at: notice.requested_at,
    expires_at: notice.expires_at
  };
}

function toStaffGrooming(notice: GroomingSource): CastLiteGroomingPush {
  return {
    id: notice.id,
    dog_id: stringOrNull(notice.dog_id),
    dog_name: notice.dog_name,
    dog_photo_url: stringOrNull(notice.dog_photo_url),
    owner_name: stringOrNull(notice.owner_name),
    owner_initial: stringOrNull(notice.owner_initial),
    service: notice.service,
    groomer_name: notice.groomer_name,
    action: notice.action,
    notes: stringOrNull(notice.notes),
    safety_tags: Array.isArray(notice.safety_tags) ? notice.safety_tags.filter((tag) => typeof tag === "string") : [],
    requested_at: notice.requested_at,
    expires_at: notice.expires_at,
    gingr_display_status: stringOrNull(notice.gingr_display_status),
    user_notes: stringOrNull(notice.user_notes)
  };
}

function projectStaffPayload(payload: StaffWhiteboardStatePayload, audience: LiveBoardAudience): StaffWhiteboardStatePayload {
  const projectDog = audience === "staff" ? toStaffCastDog : toPublicCastDog;
  const projectGrooming = audience === "staff" ? toStaffGrooming : toPublicGrooming;
  return {
    boardType: "staff",
    checkingInDogs: payload.checkingInDogs.map((dog) => projectDog(dog)),
    checkingOutDogs: payload.checkingOutDogs.map((dog) => projectDog(dog)),
    activePushNotice: payload.activePushNotice,
    activeGroomingPush: payload.activeGroomingPush ? projectGrooming(payload.activeGroomingPush) : null,
    activeDailyReminder: payload.activeDailyReminder,
    activeVideoPush: payload.activeVideoPush,
    footerMessage: payload.footerMessage,
    lastUpdated: payload.lastUpdated
  };
}

/** Explicit staff-board response. Lobby payloads are not the staff dog feed. */
export function projectWhiteboardStateResponse(
  state: WhiteboardStateResponse,
  audience: LiveBoardAudience
): WhiteboardStateResponse {
  if (state.payload.boardType !== "staff") {
    return {
      version: state.version,
      updatedAt: state.updatedAt,
      boardType: state.boardType,
      syncRevision: state.syncRevision,
      payload: state.payload
    };
  }
  return {
    version: state.version,
    updatedAt: state.updatedAt,
    boardType: state.boardType,
    syncRevision: state.syncRevision,
    payload: projectStaffPayload(state.payload, audience)
  };
}
