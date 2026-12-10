/** Server-enforced playback rules (also documented in release notes). */
export const TRAINING_CHECKPOINT_INTERVAL_SECONDS = 15;
export const TRAINING_MAX_SEEK_SLACK_SECONDS = 2.5;
/** After this idle gap, forward progress is capped to slack only (pause/resume cannot skip). */
export const TRAINING_MAX_IDLE_BEFORE_TIGHT_SEEK_SECONDS = 90;
export const TRAINING_DEFAULT_MIN_WATCH_RATIO = 0.95;
export const TRAINING_SIGNED_URL_TTL_SECONDS = 60 * 60;
export const TRAINING_LIST_PAGE_SIZE = 25;
export const TRAINING_STORAGE_PREFIX = "training-lms";
/** Private bucket for LMS module videos (see migration 126_training_lms_videos_storage.sql). */
export const TRAINING_VIDEO_BUCKET = "training-lms-videos";
export const TRAINING_VIDEO_MAX_BYTES = 250 * 1024 * 1024;

export const TRAINING_LMS_MIGRATION = "125_training_lms";