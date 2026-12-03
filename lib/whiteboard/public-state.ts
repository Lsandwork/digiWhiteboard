import { toDisplayDogId, toPublicNoticeText } from "@/lib/board-public-dog";
import type { LiveBoardAudience } from "@/lib/board-audience";
import { gateFighterRotationNotice } from "@/lib/staff/fighter-rotation-privacy";
import { attachStaffHandling, type StaffHandlingProfile } from "@/lib/staff/staff-handling-profiles";
import type {
  CastLiteDog,
  CastLiteGroomingPush,
  CastLitePushNotice,
  CastLiteVideoPush,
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

/** Unsigned staff-board paint. Owner, room, notes, internal ids, and handling stay off. */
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

/** Signed-in staff. Owner and room are added here, not by spreading the row. Handling is attached separately when reveal is allowed. */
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

const COMPLAINT_CATEGORIES = new Set(["on_phone", "yard_dirty", "not_engaged", "handling_concern"]);

type NoticeSource = CastLitePushNotice & Record<string, unknown>;
type VideoSource = CastLiteVideoPush & Record<string, unknown>;

function noticeText(value: unknown, audience: LiveBoardAudience) {
  if (audience === "public") return toPublicNoticeText(value);
  return stringOrNull(value);
}

function complaintCategory(value: unknown): CastLitePushNotice["complaint_category"] {
  return typeof value === "string" && COMPLAINT_CATEGORIES.has(value)
    ? (value as CastLitePushNotice["complaint_category"])
    : null;
}

/** Notice ids are display keys. A nested record is not an id. */
function noticeId(value: unknown) {
  return typeof value === "string" ? value : "";
}

function pushPriority(value: unknown): CastLitePushNotice["priority"] {
  return value === "important" || value === "urgent" ? value : "normal";
}

function pushDisplayMode(value: unknown): CastLitePushNotice["display_mode"] {
  return value === "urgent" ? "urgent" : "normal";
}

function pushNoticeType(value: unknown): CastLitePushNotice["notice_type"] {
  if (value === "standard" || value === "owner_complaint_dog_handler" || value === "daily_reminder") return value;
  return undefined;
}

function audienceList(value: unknown, audience: LiveBoardAudience) {
  if (!Array.isArray(value)) return null;
  const names = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  if (audience === "staff") return names;
  return names.filter((item) => toPublicNoticeText(item) === item.trim());
}

/** Push notices and daily reminders. Extra keys such as notes and raw payloads are not copied. */
function projectPushNotice(notice: NoticeSource, audience: LiveBoardAudience): CastLitePushNotice | null {
  // Email/phone scrubbing is not enough for FRNOTICE animal ids and handling comments.
  const gated = gateFighterRotationNotice(notice, audience === "staff");
  if (!gated) return null;
  return {
    id: noticeId(gated.id),
    title: noticeText(gated.title, audience) ?? "",
    message: noticeText(gated.message, audience),
    image_url: stringOrNull(gated.image_url),
    priority: pushPriority(gated.priority),
    display_mode: pushDisplayMode(gated.display_mode),
    notice_type: pushNoticeType(gated.notice_type),
    complaint_category: complaintCategory(gated.complaint_category),
    dog_handler_name: noticeText(gated.dog_handler_name, audience),
    expires_at: stringOrNull(gated.expires_at),
    is_daily_reminder: gated.is_daily_reminder === true,
    daily_reminder_scheduled_time: stringOrNull(gated.daily_reminder_scheduled_time),
    daily_reminder_audience: audienceList(gated.daily_reminder_audience, audience),
    daily_reminder_sent_by_name: noticeText(gated.daily_reminder_sent_by_name, audience),
    daily_reminder_footer: noticeText(gated.daily_reminder_footer, audience)
  };
}

/** Video notices. Description, storage paths, and embedded records stay off. */
function projectVideoNotice(notice: VideoSource, audience: LiveBoardAudience): CastLiteVideoPush {
  return {
    id: noticeId(notice.id),
    title: noticeText(notice.title, audience) ?? "",
    video_url: stringOrNull(notice.video_url) ?? "",
    mime_type: stringOrNull(notice.mime_type),
    thumbnail_url: stringOrNull(notice.thumbnail_url),
    expires_at: stringOrNull(notice.expires_at)
  };
}

function projectStaffPayload(payload: StaffWhiteboardStatePayload, audience: LiveBoardAudience): StaffWhiteboardStatePayload {
  const projectDog = audience === "staff" ? toStaffCastDog : toPublicCastDog;
  const projectGrooming = audience === "staff" ? toStaffGrooming : toPublicGrooming;
  return {
    boardType: "staff",
    checkingInDogs: payload.checkingInDogs.map((dog) => projectDog(dog)),
    checkingOutDogs: payload.checkingOutDogs.map((dog) => projectDog(dog)),
    activePushNotice: payload.activePushNotice ? projectPushNotice(payload.activePushNotice, audience) : null,
    activeGroomingPush: payload.activeGroomingPush ? projectGrooming(payload.activeGroomingPush) : null,
    activeDailyReminder: payload.activeDailyReminder ? projectPushNotice(payload.activeDailyReminder, audience) : null,
    activeVideoPush: payload.activeVideoPush ? projectVideoNotice(payload.activeVideoPush, audience) : null,
    footerMessage: noticeText(payload.footerMessage, audience),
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

/**
 * Public projection strips FRNOTICE and handling. A staff session or staff-display
 * cookie may still reveal both. Fetch metadata and the lobby token do not.
 * `profiles` supplies row badges; omit or pass empty to leave handling off.
 */
export function projectWhiteboardStateResponseForRequest(
  state: WhiteboardStateResponse,
  audience: LiveBoardAudience,
  revealFighterRotation: boolean,
  profiles: Map<string, StaffHandlingProfile> = new Map()
): WhiteboardStateResponse {
  const projected = projectWhiteboardStateResponse(state, audience);
  if (projected.payload.boardType !== "staff" || state.payload.boardType !== "staff") return projected;

  let activePushNotice = projected.payload.activePushNotice;
  let checkingInDogs = projected.payload.checkingInDogs;
  let checkingOutDogs = projected.payload.checkingOutDogs;
  if (revealFighterRotation) {
    // Match profiles by source gingr_animal_id even when the public dog id is scrubbed.
    const sourceIn = state.payload.checkingInDogs;
    const sourceOut = state.payload.checkingOutDogs;
    checkingInDogs = attachStaffHandling(sourceIn, checkingInDogs, profiles, true);
    checkingOutDogs = attachStaffHandling(sourceOut, checkingOutDogs, profiles, true);
    if (audience !== "staff") {
      const staffProjected = projectWhiteboardStateResponse(state, "staff");
      if (staffProjected.payload.boardType === "staff") {
        activePushNotice = staffProjected.payload.activePushNotice;
      }
    }
  } else {
    checkingInDogs = attachStaffHandling(state.payload.checkingInDogs, checkingInDogs, profiles, false);
    checkingOutDogs = attachStaffHandling(state.payload.checkingOutDogs, checkingOutDogs, profiles, false);
  }
  return {
    ...projected,
    payload: {
      ...projected.payload,
      checkingInDogs,
      checkingOutDogs,
      activePushNotice: gateFighterRotationNotice(activePushNotice, revealFighterRotation)
    }
  };
}
