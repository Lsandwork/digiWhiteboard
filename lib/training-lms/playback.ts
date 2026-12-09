import {
  TRAINING_CHECKPOINT_INTERVAL_SECONDS,
  TRAINING_DEFAULT_MIN_WATCH_RATIO,
  TRAINING_MAX_IDLE_BEFORE_TIGHT_SEEK_SECONDS,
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
  lastCheckpointWasPlaying: boolean;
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
      | "content_changed"
      | "session_conflict"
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

function checkpointBucket(positionSeconds: number) {
  return Math.floor(positionSeconds / TRAINING_CHECKPOINT_INTERVAL_SECONDS);
}

/** Replayed or duplicate client reports in the same interval must not inflate playing checkpoint counts. */
export function isReplayCheckpoint(state: SessionPlaybackState, input: CheckpointInput, now: Date) {
  if (!input.isPlaying || !state.lastCheckpointAt || !state.lastCheckpointWasPlaying) return false;
  const elapsed = (now.getTime() - state.lastCheckpointAt.getTime()) / 1000;
  if (elapsed > TRAINING_CHECKPOINT_INTERVAL_SECONDS + TRAINING_MAX_SEEK_SLACK_SECONDS) return false;
  const sameBucket = checkpointBucket(input.positionSeconds) === checkpointBucket(state.lastCheckpointPositionSeconds);
  const samePosition = Math.abs(input.positionSeconds - state.lastCheckpointPositionSeconds) <= TRAINING_MAX_SEEK_SLACK_SECONDS;
  return sameBucket && samePosition;
}

/**
 * Validates a client checkpoint against server state. Checkpoints while paused may only
 * report positions at or behind the verified watermark (rewind). Active playback may
 * advance in bounded steps — not large forward seeks (including after long idle gaps).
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

  if (isReplayCheckpoint(state, input, now)) {
    return {
      ...state,
      lastCheckpointAt: now,
      lastCheckpointWasPlaying: input.isPlaying
    };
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
      lastCheckpointWasPlaying: false,
      checkpointCount: state.checkpointCount + 1
    };
  }

  let allowedAdvance = TRAINING_MAX_SEEK_SLACK_SECONDS;
  if (state.lastCheckpointAt) {
    const elapsed = (now.getTime() - state.lastCheckpointAt.getTime()) / 1000;
    const continuousCap = TRAINING_CHECKPOINT_INTERVAL_SECONDS + TRAINING_MAX_SEEK_SLACK_SECONDS;
    if (elapsed > TRAINING_MAX_IDLE_BEFORE_TIGHT_SEEK_SECONDS) {
      allowedAdvance = TRAINING_MAX_SEEK_SLACK_SECONDS;
    } else {
      allowedAdvance = Math.min(elapsed + TRAINING_MAX_SEEK_SLACK_SECONDS, continuousCap);
    }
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
    lastCheckpointWasPlaying: true,
    checkpointCount: state.checkpointCount + 1,
    playingCheckpointCount: state.playingCheckpointCount + 1
  };
}

export function mergeConcurrentCheckpointWinner(
  prior: SessionPlaybackState,
  contender: SessionPlaybackState
): SessionPlaybackState {
  return {
    maxVerifiedPositionSeconds: Math.max(prior.maxVerifiedPositionSeconds, contender.maxVerifiedPositionSeconds),
    lastCheckpointPositionSeconds: contender.lastCheckpointPositionSeconds,
    lastCheckpointAt: contender.lastCheckpointAt,
    lastCheckpointWasPlaying: contender.lastCheckpointWasPlaying,
    checkpointCount: Math.max(prior.checkpointCount, contender.checkpointCount),
    playingCheckpointCount: Math.max(prior.playingCheckpointCount, contender.playingCheckpointCount)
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

export function assertModuleContentAnchor(stored: string, current: string) {
  if (!stored) return;
  if (stored !== current) {
    throw new TrainingPlaybackError(
      "This training video was updated after you started. Reload the module and start again.",
      "content_changed"
    );
  }
}