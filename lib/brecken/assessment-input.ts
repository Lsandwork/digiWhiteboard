export const BRECKEN_ASSESSMENT_TYPES = ["observational", "behavior", "mobility", "condition"] as const;
export const BRECKEN_FOCUS_AREAS = ["behavior", "mobility", "condition"] as const;
export type BreckenAssessmentType = (typeof BRECKEN_ASSESSMENT_TYPES)[number];
export type BreckenFocusArea = (typeof BRECKEN_FOCUS_AREAS)[number];

const METADATA_PREFIX = "Brecken assessment form v1: ";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BreckenRequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function breckenUuid(value: string, label: string) {
  const trimmed = value.trim();
  if (trimmed && !UUID.test(trimmed)) throw new BreckenRequestError(`Invalid ${label}.`);
  return trimmed.toLowerCase() || null;
}

export function parseAssessmentPreferences(type: unknown, areas: unknown) {
  const assessmentType = BRECKEN_ASSESSMENT_TYPES.find((item) => item === type);
  if (!assessmentType) throw new BreckenRequestError("Choose a supported assessment type.");
  if (!Array.isArray(areas) || areas.length > BRECKEN_FOCUS_AREAS.length || areas.some((area) => !BRECKEN_FOCUS_AREAS.some((item) => item === area))) {
    throw new BreckenRequestError("Choose supported focus areas.");
  }
  return { assessmentType, focusAreas: BRECKEN_FOCUS_AREAS.filter((item) => areas.includes(item)) };
}

/** The existing reported-context finding stores these staff-supplied fields with the assessment. */
export function encodeAssessmentPreferences(preferences: ReturnType<typeof parseAssessmentPreferences>) {
  return METADATA_PREFIX + JSON.stringify(preferences);
}

export function decodeAssessmentPreferences(value: unknown) {
  if (typeof value !== "string" || !value.startsWith(METADATA_PREFIX)) return null;
  try {
    const { assessmentType, focusAreas } = JSON.parse(value.slice(METADATA_PREFIX.length));
    return parseAssessmentPreferences(assessmentType, focusAreas);
  } catch {
    return null;
  }
}
