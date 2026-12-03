import { isGingrHostedPhotoUrl } from "@/lib/gingr-photo-display";
import { gingrIconFontClass, gingrIconTitle } from "@/lib/staff/gingr-animal-icon";

/** Staff push-notice source. Instructional comments stay on this notice only. */
export const FIGHTER_ROTATION_NOTICE_SOURCE = "fighter_rotation";
export const FIGHTER_ROTATION_NOTICE_TITLE = "FIGHTER / ROTATIONS";
/** Instructional alerts stay up for 120 seconds. The stored expiresAt is authoritative. */
export const FIGHTER_ROTATION_DURATION_MS = 120_000;
export const FIGHTER_ROTATION_DURATION_MINUTES = 2;
export const FIGHTER_ROTATION_NOTICE_MARKER = "FRNOTICE1\n";

const MAX_PHOTO_URL_LENGTH = 1800;
const COMMENT_PAGE_CHARS = 168;

export type FighterRotationCommentKind = "fighter" | "rotation" | "combined";

export type FighterRotationComment = {
  kind: FighterRotationCommentKind;
  text: string;
};

export type FighterRotationDogNotice = {
  animalId: string;
  dogName: string;
  photoUrl: string | null;
  fighter: boolean;
  rotation: boolean;
  /** Font Awesome class from the Gingr custom_animal_icons row, e.g. "fa fa-paw". */
  fighterIconClass?: string | null;
  fighterIconTitle?: string | null;
  rotationIconClass?: string | null;
  rotationIconTitle?: string | null;
  comments: FighterRotationComment[];
  /** Absolute ISO timestamp. Reloads, photo loads, and duplicate events must not move this. */
  expiresAt: string;
  /** Check-in time for this dog. A corrupted expiresAt cannot run past this plus 120 seconds. */
  startedAt?: string;
};

export type HandlingInstructions = {
  fighter: boolean;
  rotation: boolean;
  comments: FighterRotationComment[];
  fighterIconClass: string | null;
  fighterIconTitle: string | null;
  rotationIconClass: string | null;
  rotationIconTitle: string | null;
};

export type HandlingIconKind = "fighter" | "rotation" | "both";

export function classifyHandlingIcon(icon: { title?: string | null; className?: string | null }): HandlingIconKind | null {
  const title = String(icon.title ?? "").toLowerCase();
  const className = String(icon.className ?? "").toLowerCase();
  const titleFighter = title.includes("fighter");
  const titleRotation = title.includes("rotation");
  const classFighter = className.includes("fighter");
  const classRotation = /rotation|fa-sync|fa-refresh|fa-rotate|fa-redo/.test(className);
  const genericTitle = !title.trim() || /^(alert|icon|custom|flag)$/i.test(title.trim());

  const fighter = titleFighter || (classFighter && !titleRotation);
  const rotation = titleRotation || (classRotation && !titleFighter && (genericTitle || titleRotation));

  if (fighter && rotation) return "both";
  if (fighter) return "fighter";
  if (rotation) return "rotation";
  return null;
}

export function cleanIconComment(value: string | null | undefined) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function safeFighterPhotoUrl(value: string | null | undefined) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > MAX_PHOTO_URL_LENGTH) return null;
  if (raw.startsWith("data:") || raw.startsWith("blob:")) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!isGingrHostedPhotoUrl(raw)) return null;
    if (url.searchParams.has("key") || url.searchParams.has("api_key")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

type IconRow = {
  animalId?: string | null;
  title?: string | null;
  className?: string | null;
  comment?: string | null;
  isDeleted?: boolean;
};

export function collectHandlingInstructions(icons: IconRow[], animalId: string): HandlingInstructions | null {
  const id = String(animalId ?? "").trim();
  let fighter = false;
  let rotation = false;
  let fighterIconClass: string | null = null;
  let fighterIconTitle: string | null = null;
  let rotationIconClass: string | null = null;
  let rotationIconTitle: string | null = null;
  const comments: FighterRotationComment[] = [];
  const seen = new Set<string>();

  for (const icon of icons) {
    if (icon.isDeleted) continue;
    if (icon.animalId && id && icon.animalId !== id) continue;
    const kind = classifyHandlingIcon(icon);
    if (!kind) continue;
    const fontClass = gingrIconFontClass(icon.className);
    const title = gingrIconTitle(icon.title);
    if (kind === "fighter" || kind === "both") {
      fighter = true;
      if (!fighterIconClass && fontClass) {
        fighterIconClass = fontClass;
        fighterIconTitle = title;
      }
    }
    if (kind === "rotation" || kind === "both") {
      rotation = true;
      if (!rotationIconClass && fontClass) {
        rotationIconClass = fontClass;
        rotationIconTitle = title;
      }
    }
    const text = cleanIconComment(icon.comment);
    if (!text) continue;
    const commentKind: FighterRotationCommentKind = kind === "both" ? "combined" : kind;
    const key = `${commentKind}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    comments.push({ kind: commentKind, text });
  }

  // Assigned Fighter and/or Rotation icon alone is enough. Comments are optional
  // and must not require a second dog, name match, or conflict scan.
  if (!fighter && !rotation) return null;
  return {
    fighter,
    rotation,
    comments,
    fighterIconClass,
    fighterIconTitle,
    rotationIconClass,
    rotationIconTitle
  };
}

export function serializeFighterRotationNotice(dogs: FighterRotationDogNotice[]) {
  return `${FIGHTER_ROTATION_NOTICE_MARKER}${JSON.stringify({ v: 1, dogs })}`;
}

function isCommentKind(value: unknown): value is FighterRotationCommentKind {
  return value === "fighter" || value === "rotation" || value === "combined";
}

function parseDog(value: unknown): FighterRotationDogNotice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const animalId = String(row.animalId ?? "").trim();
  const dogName = String(row.dogName ?? "").trim();
  const expiresAt = String(row.expiresAt ?? "").trim();
  const startedRaw = String(row.startedAt ?? "").trim();
  const startedMs = Date.parse(startedRaw);
  let expiresMs = Date.parse(expiresAt);
  if (!animalId || !dogName || !expiresAt || !Number.isFinite(expiresMs)) return null;
  if (Number.isFinite(startedMs)) {
    expiresMs = Math.min(expiresMs, startedMs + FIGHTER_ROTATION_DURATION_MS);
  }
  const comments = Array.isArray(row.comments)
    ? row.comments.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const comment = item as Record<string, unknown>;
        const text = cleanIconComment(String(comment.text ?? ""));
        if (!text || !isCommentKind(comment.kind)) return [];
        return [{ kind: comment.kind, text }];
      })
    : [];
  const fighter = Boolean(row.fighter);
  const rotation = Boolean(row.rotation);
  // Badge-only notices are valid when Gingr assigned the icon without a comment.
  if (!comments.length && !fighter && !rotation) return null;
  return {
    animalId,
    dogName,
    photoUrl: safeFighterPhotoUrl(typeof row.photoUrl === "string" ? row.photoUrl : null),
    fighter,
    rotation,
    fighterIconClass: fighter ? gingrIconFontClass(typeof row.fighterIconClass === "string" ? row.fighterIconClass : null) : null,
    fighterIconTitle: fighter ? gingrIconTitle(typeof row.fighterIconTitle === "string" ? row.fighterIconTitle : null) : null,
    rotationIconClass: rotation ? gingrIconFontClass(typeof row.rotationIconClass === "string" ? row.rotationIconClass : null) : null,
    rotationIconTitle: rotation ? gingrIconTitle(typeof row.rotationIconTitle === "string" ? row.rotationIconTitle : null) : null,
    comments,
    expiresAt: new Date(expiresMs).toISOString(),
    startedAt: Number.isFinite(startedMs) ? new Date(startedMs).toISOString() : undefined
  };
}

export function parseFighterRotationNotice(message: string | null | undefined): { dogs: FighterRotationDogNotice[] } | null {
  const raw = String(message ?? "");
  if (!raw.startsWith(FIGHTER_ROTATION_NOTICE_MARKER)) return null;
  try {
    const payload = JSON.parse(raw.slice(FIGHTER_ROTATION_NOTICE_MARKER.length)) as { dogs?: unknown };
    const dogs = Array.isArray(payload.dogs) ? payload.dogs.flatMap((dog) => {
      const parsed = parseDog(dog);
      return parsed ? [parsed] : [];
    }) : [];
    if (!dogs.length) return null;
    return { dogs };
  } catch {
    return null;
  }
}

export function isFighterRotationNotice(input: { source?: string | null; message?: string | null }) {
  if (String(input.source ?? "").trim().toLowerCase() === FIGHTER_ROTATION_NOTICE_SOURCE) return true;
  return Boolean(parseFighterRotationNotice(input.message));
}

export function visibleFighterRotationDogs(message: string | null | undefined, nowMs: number) {
  const parsed = parseFighterRotationNotice(message);
  if (!parsed) return [];
  return parsed.dogs.filter((dog) => {
    const expiresMs = Date.parse(dog.expiresAt);
    return Number.isFinite(expiresMs) && expiresMs > nowMs;
  });
}

export function fighterRotationStillVisible(message: string | null | undefined, nowMs: number) {
  return visibleFighterRotationDogs(message, nowMs).length > 0;
}

export function mergeFighterRotationDogs(
  existing: FighterRotationDogNotice[],
  incoming: FighterRotationDogNotice,
  nowMs: number
) {
  const live = existing.filter((dog) => Date.parse(dog.expiresAt) > nowMs);
  const index = live.findIndex((dog) => dog.animalId === incoming.animalId);
  if (index === -1) {
    return { dogs: [...live, incoming], outcome: "queued" as const };
  }
  const previous = live[index]!;
  const next: FighterRotationDogNotice = {
    ...incoming,
    expiresAt: previous.expiresAt,
    startedAt: previous.startedAt
  };
  const unchanged =
    previous.dogName === next.dogName &&
    previous.photoUrl === next.photoUrl &&
    previous.fighter === next.fighter &&
    previous.rotation === next.rotation &&
    (previous.fighterIconClass ?? null) === (next.fighterIconClass ?? null) &&
    (previous.rotationIconClass ?? null) === (next.rotationIconClass ?? null) &&
    JSON.stringify(previous.comments) === JSON.stringify(next.comments);
  const dogs = live.slice();
  dogs[index] = next;
  return { dogs, outcome: unchanged ? ("duplicate" as const) : ("refreshed" as const) };
}

export function fighterRotationParentExpiresAt(dogs: FighterRotationDogNotice[]) {
  return dogs.reduce((max, dog) => (dog.expiresAt > max ? dog.expiresAt : max), dogs[0]?.expiresAt ?? "");
}

function splitCommentText(text: string, maxChars: number) {
  const clean = text.trim();
  if (clean.length <= maxChars) return [clean];
  const pages: string[] = [];
  let rest = clean;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut < Math.floor(maxChars * 0.55)) {
      const newline = rest.lastIndexOf("\n", maxChars);
      cut = newline > Math.floor(maxChars * 0.4) ? newline : maxChars;
    }
    pages.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pages.push(rest);
  return pages;
}

/** Pages keep the full instruction. Nothing is removed with an ellipsis. */
export function paginateFighterComments(comments: FighterRotationComment[], maxChars = COMMENT_PAGE_CHARS) {
  const pages: FighterRotationComment[][] = [];
  let current: FighterRotationComment[] = [];
  let used = 0;
  const flush = () => {
    if (!current.length) return;
    pages.push(current);
    current = [];
    used = 0;
  };

  for (const comment of comments) {
    for (const part of splitCommentText(comment.text, maxChars)) {
      if (current.length && used + part.length > maxChars) flush();
      current.push({ kind: comment.kind, text: part });
      used += part.length;
    }
  }
  flush();
  return pages.length ? pages : [comments];
}

export function fighterCommentsNeedLabels(comments: FighterRotationComment[]) {
  const kinds = new Set(comments.map((comment) => comment.kind));
  kinds.delete("combined");
  return kinds.size > 1;
}

export function fighterCommentLabel(kind: FighterRotationCommentKind) {
  if (kind === "rotation") return "ROTATION";
  if (kind === "fighter") return "FIGHTER";
  return "FIGHTER / ROTATION";
}
