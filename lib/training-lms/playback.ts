import {
  TRAINING_CHECKPOINT_INTERVAL_SECONDS,
  TRAINING_DEFAULT_MIN_WATCH_RATIO,
  TRAINING_MAX_SEEK_SLACK_SECONDS
} from "@/lib/training-lms/constants";

export type CheckpointInput = {
  positionSeconds: number;
  isPlaying: boolean;
  playbackRate?: number;
};

export type SessionPlaybackState = {
  maxVerifiedPositionSeconds: number;
  lastCheckpointPositionSeconds: number;
  lastCheckpointAt: Date | null;
  checkpointCount: number;
  playingCheckpointCount: number;
};

export class TrainingPlaybackError extends Error {
  constructor(
    message: string,
    readonly code:
      | "invalid_position"
      | "seek_ahead"
      | "playback_rate"
      | "inactive_playback"
      | "insufficient_watch"
      | "already_completed"
  ) {
    super(message);
    this.name = "TrainingPlaybackError";
  }
}

function finitePosition(value: number) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TrainingPlaybackError("Playback position must be a non-negative number.", "invalid_position");
  }
  return value;
}

/**
 * Validates a client checkpoint against server state. Checkpoints while paused may only
 * report positions at or behind the verified watermark (rewind). Active playback may
 * advance in small steps — not large forward seeks.
 */
export function applyCheckpoint(
  state: SessionPlaybackState,
  input: CheckpointInput,
  now: Date,
  moduleDurationSeconds: number
): SessionPlaybackState {
  const position = finitePosition(input.positionSeconds);
  if (input.playbackRate != null && Math.abs(input.playbackRate - 1) > 0.05) {
    throw new TrainingPlaybackError("Playback must run at normal speed.", "playback_rate");
  }
  if (moduleDurationSeconds > 0 && position > moduleDurationSeconds + TRAINING_MAX_SEEK_SLACK_SECONDS) {
    throw new TrainingPlaybackError("Position is past the end of this training video.", "invalid_position");
  }

  const maxVerified = state.maxVerifiedPositionSeconds;
  if (!input.isPlaying) {
    if (position > maxVerified + TRAINING_MAX_SEEK_SLACK_SECONDS) {
      throw new TrainingPlaybackError("You cannot skip ahead in mandatory training.", "seek_ahead");
    }
    return {
      ...state,
      lastCheckpointAt: now,
      lastCheckpointPositionSeconds: Math.min(position, maxVerified),
      checkpointCount: state.checkpointCount + 1
    };
  }

  let allowedAdvance = TRAINING_MAX_SEEK_SLACK_SECONDS;
  if (state.lastCheckpointAt) {
    const elapsed = (now.getTime() - state.lastCheckpointAt.getTime()) / 1000;
    allowedAdvance = Math.max(allowedAdvance, elapsed + TRAINING_MAX_SEEK_SLACK_SECONDS);
  }
  const ceiling = maxVerified + allowedAdvance;
  if (position > ceiling) {
    throw new TrainingPlaybackError("Forward seeking is blocked until that section is watched.", "seek_ahead");
  }

  const nextMax = Math.max(maxVerified, position);
  return {
    maxVerifiedPositionSeconds: nextMax,
    lastCheckpointPositionSeconds: position,
    lastCheckpointAt: now,
    checkpointCount: state.checkpointCount + 1,
    playingCheckpointCount: state.playingCheckpointCount + 1
  };
}

export function requiredPlayingCheckpoints(durationSeconds: number) {
  if (durationSeconds <= 0) return 0;
  return Math.max(1, Math.floor(durationSeconds / TRAINING_CHECKPOINT_INTERVAL_SECONDS));
}

export function canCompleteTraining(options: {
  durationSeconds: number;
  minWatchRatio?: number;
  maxVerifiedPositionSeconds: number;
  playingCheckpointCount: number;
}) {
  const ratio = options.minWatchRatio ?? TRAINING_DEFAULT_MIN_WATCH_RATIO;
  const duration = Math.max(0, options.durationSeconds);
  if (duration <= 0) {
    return { ok: true as const, reason: "no_video" as const };
  }
  const requiredPosition = duration * ratio;
  if (options.maxVerifiedPositionSeconds + TRAINING_MAX_SEEK_SLACK_SECONDS < requiredPosition) {
    return { ok: false as const, reason: "insufficient_watch" as const };
  }
  const needed = requiredPlayingCheckpoints(duration);
  if (options.playingCheckpointCount < needed) {
    return { ok: false as const, reason: "checkpoints" as const };
  }
  return { ok: true as const, reason: "verified" as const };
}

/** The HTML5 `ended` event alone never completes training — callers must use this after server checks. */
export function rejectEndedOnlyCompletion() {
  throw new TrainingPlaybackError(
    "Training completes only after verified watch time. Keep playing until checkpoints finish.",
    "inactive_playback"
  );
}