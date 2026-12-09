/** Server-enforced playback rules (also documented in release notes). */
export const TRAINING_CHECKPOINT_INTERVAL_SECONDS = 15;
export const TRAINING_MAX_SEEK_SLACK_SECONDS = 2.5;
/** After this idle gap, forward progress is capped to slack only (pause/resume cannot skip). */
export const TRAINING_MAX_IDLE_BEFORE_TIGHT_SEEK_SECONDS = 90;
export const TRAINING_DEFAULT_MIN_WATCH_RATIO = 0.95;
export const TRAINING_SIGNED_URL_TTL_SECONDS = 60 * 60;
export const TRAINING_LIST_PAGE_SIZE = 25;
export const TRAINING_STORAGE_PREFIX = "training-lms";

export const TRAINING_LMS_MIGRATION = "125_training_lms";