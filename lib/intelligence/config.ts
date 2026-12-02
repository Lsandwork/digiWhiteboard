/**
 * Server-side RuffOps Intelligence / xAI configuration.
 * Credentials must never appear in client bundles or tool output.
 */

import type { IntelligenceProviderStatus } from "@/lib/intelligence/types";

export const XAI_API_BASE_URL = "https://api.x.ai/v1";
/** Default to current flagship alias from official xAI docs (verified 2026-03). */
export const DEFAULT_XAI_MODEL = "grok-4.7";
export const DEFAULT_XAI_DAILY_BUDGET_USD = 5;
export const DEFAULT_XAI_MAX_CONCURRENT_RUNS = 2;
export const XAI_REQUEST_TIMEOUT_MS = 45_000;
export const XAI_MAX_RETRIES = 2;

/** Approximate USD per 1M tokens for grok-4.7 under 200k prompt (official pricing). */
export const XAI_INPUT_USD_PER_1M = 2.0;
export const XAI_OUTPUT_USD_PER_1M = 6.0;

export function isXaiEnabled(): boolean {
  const raw = process.env.XAI_ENABLED?.trim().toLowerCase();
  if (raw === "false" || raw === "0" || raw === "off") return false;
  return true;
}

export function getXaiApiKey(): string | null {
  const key = process.env.XAI_API_KEY?.trim();
  if (!key || key === "PASTE_XAI_API_KEY_HERE") return null;
  return key;
}

export function resolveXaiModel(override?: string | null): string {
  const fromOverride = override?.trim();
  if (fromOverride) return fromOverride;
  const fromEnv = process.env.XAI_MODEL?.trim();
  if (fromEnv) return fromEnv;
  return DEFAULT_XAI_MODEL;
}

export function getXaiDailyBudgetUsd(): number {
  const raw = process.env.XAI_DAILY_BUDGET_USD?.trim();
  if (!raw) return DEFAULT_XAI_DAILY_BUDGET_USD;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_XAI_DAILY_BUDGET_USD;
  return value;
}

export function getXaiMaxConcurrentRuns(): number {
  const raw = process.env.XAI_MAX_CONCURRENT_RUNS?.trim();
  if (!raw) return DEFAULT_XAI_MAX_CONCURRENT_RUNS;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return DEFAULT_XAI_MAX_CONCURRENT_RUNS;
  return Math.min(value, 8);
}

export function isXaiExternalSearchEnabled(): boolean {
  const raw = process.env.XAI_EXTERNAL_SEARCH_ENABLED?.trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "on";
}

export function estimateXaiCostUsd(inputTokens: number, outputTokens: number): number {
  const input = Math.max(0, inputTokens) * (XAI_INPUT_USD_PER_1M / 1_000_000);
  const output = Math.max(0, outputTokens) * (XAI_OUTPUT_USD_PER_1M / 1_000_000);
  return Math.round((input + output) * 1_000_000) / 1_000_000;
}

export function buildXaiProviderStatus(options?: {
  estimatedSpendUsd?: number | null;
  circuitOpen?: boolean;
}): IntelligenceProviderStatus {
  const configured = Boolean(getXaiApiKey());
  const enabled = isXaiEnabled();
  const model = resolveXaiModel();
  const dailyBudgetUsd = getXaiDailyBudgetUsd();
  const estimatedSpendUsd = options?.estimatedSpendUsd ?? null;
  const externalSearchEnabled = isXaiExternalSearchEnabled();

  if (!configured) {
    return {
      configured: false,
      enabled,
      model,
      status: "configuration_required",
      detail:
        "XAI_API_KEY is not configured on the server. A consumer Grok subscription does not automatically include API credits.",
      dailyBudgetUsd,
      estimatedSpendUsd,
      externalSearchEnabled
    };
  }

  if (!enabled) {
    return {
      configured: true,
      enabled: false,
      model,
      status: "disabled",
      detail: "XAI_ENABLED is off. Ordinary RuffOps operations are unaffected.",
      dailyBudgetUsd,
      estimatedSpendUsd,
      externalSearchEnabled
    };
  }

  if (options?.circuitOpen) {
    return {
      configured: true,
      enabled: true,
      model,
      status: "circuit_open",
      detail: "xAI provider circuit is open after repeated failures. Deterministic monitoring continues.",
      dailyBudgetUsd,
      estimatedSpendUsd,
      externalSearchEnabled
    };
  }

  if (
    estimatedSpendUsd != null &&
    dailyBudgetUsd > 0 &&
    estimatedSpendUsd >= dailyBudgetUsd
  ) {
    return {
      configured: true,
      enabled: true,
      model,
      status: "budget_exhausted",
      detail: `Daily AI budget of $${dailyBudgetUsd.toFixed(2)} is exhausted. Nonessential AI work is paused.`,
      dailyBudgetUsd,
      estimatedSpendUsd,
      externalSearchEnabled
    };
  }

  return {
    configured: true,
    enabled: true,
    model,
    status: "ready",
    detail: "xAI Grok provider is configured for server-side inference.",
    dailyBudgetUsd,
    estimatedSpendUsd,
    externalSearchEnabled
  };
}

/** Pacific business date for Fitdog scheduling / budget windows. */
export function pacificBusinessDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}
