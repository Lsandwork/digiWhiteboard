/**
 * Multi-stage Training LMS production acceptance (v73+).
 *
 * Supported entrypoints live under `scripts/` (see TRAINING-LMS-V73-ACCEPTANCE.md).
 * `/tmp` one-off runners are unsupported — they bypass this state machine and guards.
 */
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TRAINING_LMS_ACCEPTANCE_STAGES = [
  "super_admin_browser",
  "staff_playwright",
  "qa_cleanup"
] as const;

export type TrainingLmsAcceptanceStage = (typeof TRAINING_LMS_ACCEPTANCE_STAGES)[number];

/** Default local-only state file (gitignored). Never used by the production Worker app. */
export const TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH = join(
  process.cwd(),
  ".acceptance",
  "training-lms-pipeline-state.json"
);

export type TrainingLmsAcceptanceProgress = {
  staffStageComplete: boolean;
};

export type AcceptancePipelineState = {
  runId: string;
  currentStage: TrainingLmsAcceptanceStage | "idle";
  superAdminBrowserComplete: boolean;
  staffStageComplete: boolean;
  qaCleanupComplete: boolean;
  staffStageError: string | null;
  updatedAt: string;
};

export type AcceptanceStateStore = {
  path: string;
  load: () => AcceptancePipelineState | null;
  save: (state: AcceptancePipelineState) => void;
  clear: () => void;
};

export type DestructiveQaCleanupActions = {
  disableQaStaffUser: () => void | Promise<void>;
  archiveQaModule: () => void | Promise<void>;
};

export type AcceptanceStageHandlers = {
  superAdminBrowser: () => void | Promise<void>;
  staffPlaywright: () => void | Promise<void>;
};

export type RunAcceptancePipelineOptions = {
  store: AcceptanceStateStore;
  handlers: AcceptanceStageHandlers;
  /** When true, runs destructive QA cleanup after staff stage succeeds. */
  runCleanup?: boolean;
  cleanupActions?: DestructiveQaCleanupActions;
  /**
   * Stop after this stage succeeds without running later stages.
   * Never runs destructive cleanup unless `throughStage` is `qa_cleanup` with `runCleanup`.
   */
  throughStage?: TrainingLmsAcceptanceStage;
};

export function createAcceptanceRunId(): string {
  return `lms-acceptance-${Date.now()}`;
}

export function createInitialAcceptancePipelineState(runId = createAcceptanceRunId()): AcceptancePipelineState {
  return {
    runId,
    currentStage: "idle",
    superAdminBrowserComplete: false,
    staffStageComplete: false,
    qaCleanupComplete: false,
    staffStageError: null,
    updatedAt: new Date().toISOString()
  };
}

export function createFileAcceptanceStateStore(statePath = TRAINING_LMS_ACCEPTANCE_DEFAULT_STATE_PATH): AcceptanceStateStore {
  return {
    path: statePath,
    load(): AcceptancePipelineState | null {
      try {
        const raw = readFileSync(statePath, "utf8");
        return JSON.parse(raw) as AcceptancePipelineState;
      } catch {
        return null;
      }
    },
    save(state: AcceptancePipelineState): void {
      mkdirSync(dirname(statePath), { recursive: true });
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    },
    clear(): void {
      try {
        unlinkSync(statePath);
      } catch {
        // absent file is fine
      }
    }
  };
}

export function createMemoryAcceptanceStateStore(
  initial: AcceptancePipelineState | null = null
): AcceptanceStateStore & { snapshot: () => AcceptancePipelineState | null } {
  let memory: AcceptancePipelineState | null = initial;
  return {
    path: ":memory:",
    load: () => (memory ? { ...memory } : null),
    save: (state) => {
      memory = { ...state, updatedAt: state.updatedAt };
    },
    clear: () => {
      memory = null;
    },
    snapshot: () => (memory ? { ...memory } : null)
  };
}

/** Destructive QA teardown is allowed only after staff acceptance succeeds. */
export function canRunDestructiveQaCleanup(
  progress: TrainingLmsAcceptanceProgress | AcceptancePipelineState
): boolean {
  return progress.staffStageComplete === true;
}

export function assertDestructiveQaCleanupAllowed(
  progress: TrainingLmsAcceptanceProgress | AcceptancePipelineState | null,
  context = "training-lms acceptance cleanup"
): asserts progress is TrainingLmsAcceptanceProgress | AcceptancePipelineState {
  if (!progress) {
    throw new Error(`${context}: no acceptance state loaded`);
  }
  if (!canRunDestructiveQaCleanup(progress)) {
    throw new Error(
      `${context}: destructive QA cleanup blocked until staff acceptance stage completes (staffStageComplete)`
    );
  }
}

/** Set only by the pipeline after the staff stage handler resolves successfully. */
export function markStaffStageSucceeded(state: AcceptancePipelineState): AcceptancePipelineState {
  return {
    ...state,
    staffStageComplete: true,
    staffStageError: null,
    currentStage: "staff_playwright",
    updatedAt: new Date().toISOString()
  };
}

export function markStaffStageFailed(state: AcceptancePipelineState, error: unknown): AcceptancePipelineState {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ...state,
    staffStageComplete: false,
    staffStageError: message,
    currentStage: "staff_playwright",
    updatedAt: new Date().toISOString()
  };
}

export async function runDestructiveQaCleanupPhase(
  store: AcceptanceStateStore,
  actions: DestructiveQaCleanupActions,
  context = "training-lms acceptance cleanup"
): Promise<AcceptancePipelineState> {
  const loaded = store.load();
  assertDestructiveQaCleanupAllowed(loaded, context);
  if (loaded.qaCleanupComplete) {
    return loaded;
  }
  await actions.disableQaStaffUser();
  await actions.archiveQaModule();
  const next: AcceptancePipelineState = {
    ...loaded,
    qaCleanupComplete: true,
    currentStage: "qa_cleanup",
    updatedAt: new Date().toISOString()
  };
  store.save(next);
  return next;
}

/**
 * Owner-only emergency teardown — bypasses staff-stage gate. Requires explicit authorization flag.
 * Not part of the normal `runAcceptancePipeline` flow.
 */
export async function runEmergencyDestructiveQaCleanup(
  store: AcceptanceStateStore,
  actions: DestructiveQaCleanupActions,
  options: { authorizedEmergency: boolean }
): Promise<void> {
  if (!options.authorizedEmergency) {
    throw new Error(
      "Emergency QA cleanup requires --authorized-emergency (owner-only; bypasses staff-stage gate)"
    );
  }
  await actions.disableQaStaffUser();
  await actions.archiveQaModule();
  store.clear();
}

function stageIndex(stage: TrainingLmsAcceptanceStage): number {
  return TRAINING_LMS_ACCEPTANCE_STAGES.indexOf(stage);
}

function shouldStopAfter(stage: TrainingLmsAcceptanceStage, throughStage: TrainingLmsAcceptanceStage): boolean {
  return stageIndex(stage) >= stageIndex(throughStage);
}

/**
 * Canonical multi-stage acceptance runner. Persists progress after each stage for interrupt/resume.
 * Never runs destructive cleanup in a `finally` block — cleanup is explicit via `runCleanup` or
 * `runDestructiveQaCleanupPhase`.
 */
export async function runAcceptancePipeline(
  options: RunAcceptancePipelineOptions
): Promise<AcceptancePipelineState> {
  const { store, handlers, throughStage = "qa_cleanup", runCleanup = false, cleanupActions } = options;
  let state = store.load() ?? createInitialAcceptancePipelineState();
  store.save(state);

  if (!state.superAdminBrowserComplete) {
    state = { ...state, currentStage: "super_admin_browser", updatedAt: new Date().toISOString() };
    store.save(state);
    await handlers.superAdminBrowser();
    state = {
      ...state,
      superAdminBrowserComplete: true,
      currentStage: "super_admin_browser",
      updatedAt: new Date().toISOString()
    };
    store.save(state);
    if (shouldStopAfter("super_admin_browser", throughStage)) {
      return state;
    }
  }

  if (!state.staffStageComplete) {
    state = { ...state, currentStage: "staff_playwright", updatedAt: new Date().toISOString() };
    store.save(state);
    try {
      await handlers.staffPlaywright();
      state = markStaffStageSucceeded(state);
      store.save(state);
    } catch (error) {
      state = markStaffStageFailed(state, error);
      store.save(state);
      throw error;
    }
    if (shouldStopAfter("staff_playwright", throughStage)) {
      return state;
    }
  }

  if (runCleanup) {
    if (!cleanupActions) {
      throw new Error("runCleanup requires cleanupActions");
    }
    state = await runDestructiveQaCleanupPhase(store, cleanupActions);
  }

  return state;
}

/** Resume staff stage + optional cleanup (used by v73-pw-staff-resume). */
export async function resumeAcceptanceFromStaffStage(
  options: Omit<RunAcceptancePipelineOptions, "throughStage"> & { runCleanup?: boolean }
): Promise<AcceptancePipelineState> {
  const loaded = options.store.load();
  if (!loaded?.superAdminBrowserComplete) {
    throw new Error("Cannot resume staff stage: super_admin_browser stage not complete in persisted state");
  }
  return runAcceptancePipeline({
    ...options,
    throughStage: options.runCleanup ? "qa_cleanup" : "staff_playwright"
  });
}