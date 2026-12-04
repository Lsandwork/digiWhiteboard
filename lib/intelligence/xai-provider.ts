/**
 * Server-side xAI Grok provider abstraction.
 * Uses the Responses API (current primary interface per official docs).
 * Never logs or returns the API key.
 */

import {
  XAI_API_BASE_URL,
  XAI_MAX_RETRIES,
  XAI_REQUEST_TIMEOUT_MS,
  buildXaiProviderStatus,
  estimateXaiCostUsd,
  getXaiApiKey,
  isXaiEnabled,
  resolveXaiModel
} from "@/lib/intelligence/config";

export type XaiChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type XaiFunctionTool = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type XaiToolCall = {
  callId: string;
  name: string;
  arguments: string;
};

export type XaiCompletionResult = {
  ok: true;
  model: string;
  outputText: string;
  toolCalls: XaiToolCall[];
  responseId: string | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  };
  rawStatus: string | null;
};

export type XaiCompletionError = {
  ok: false;
  code:
    | "configuration_required"
    | "disabled"
    | "timeout"
    | "rate_limited"
    | "provider_error"
    | "invalid_response"
    | "network";
  message: string;
  retryable: boolean;
  status?: number;
};

let consecutiveFailures = 0;
let circuitOpenUntil = 0;

export function isXaiCircuitOpen(now = Date.now()): boolean {
  return now < circuitOpenUntil;
}

function recordProviderSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function recordProviderFailure(retryable: boolean) {
  consecutiveFailures += 1;
  if (retryable && consecutiveFailures >= 3) {
    circuitOpenUntil = Date.now() + 60_000;
  }
}

function extractOutputText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const output = payload.output;
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.type === "message" && Array.isArray(row.content)) {
      for (const block of row.content) {
        if (!block || typeof block !== "object") continue;
        const content = block as Record<string, unknown>;
        if (typeof content.text === "string") parts.push(content.text);
      }
    }
  }
  return parts.join("\n").trim();
}

function extractToolCalls(payload: Record<string, unknown>): XaiToolCall[] {
  const output = payload.output;
  if (!Array.isArray(output)) return [];
  const calls: XaiToolCall[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.type !== "function_call") continue;
    const name = typeof row.name === "string" ? row.name : "";
    const callId = typeof row.call_id === "string" ? row.call_id : "";
    const args = typeof row.arguments === "string" ? row.arguments : "{}";
    if (!name || !callId) continue;
    calls.push({ callId, name, arguments: args });
  }
  return calls;
}

function extractUsage(payload: Record<string, unknown>): {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
} {
  const usage = (payload.usage && typeof payload.usage === "object"
    ? (payload.usage as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const inputTokens =
    typeof usage.input_tokens === "number"
      ? usage.input_tokens
      : typeof usage.prompt_tokens === "number"
        ? usage.prompt_tokens
        : 0;
  const outputTokens =
    typeof usage.output_tokens === "number"
      ? usage.output_tokens
      : typeof usage.completion_tokens === "number"
        ? usage.completion_tokens
        : 0;
  return {
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateXaiCostUsd(inputTokens, outputTokens)
  };
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a Grok response via POST /v1/responses.
 * Tools are executed by the caller (server-side gateway), never by unrestricted model access.
 */
export async function createXaiResponse(params: {
  messages: XaiChatMessage[];
  tools?: XaiFunctionTool[];
  modelOverride?: string | null;
  previousResponseId?: string | null;
  temperature?: number;
  maxOutputTokens?: number;
}): Promise<XaiCompletionResult | XaiCompletionError> {
  if (!isXaiEnabled()) {
    return {
      ok: false,
      code: "disabled",
      message: "XAI_ENABLED is off.",
      retryable: false
    };
  }

  const apiKey = getXaiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      code: "configuration_required",
      message: "XAI_API_KEY is not configured.",
      retryable: false
    };
  }

  if (isXaiCircuitOpen()) {
    return {
      ok: false,
      code: "provider_error",
      message: "xAI circuit breaker is open after repeated failures.",
      retryable: true
    };
  }

  const model = resolveXaiModel(params.modelOverride);
  const body: Record<string, unknown> = {
    model,
    input: params.messages.map((message) => ({
      role: message.role,
      content: message.content
    })),
    store: false
  };

  if (typeof params.temperature === "number") {
    body.temperature = Math.min(1, Math.max(0, params.temperature));
  }
  if (typeof params.maxOutputTokens === "number") {
    body.max_output_tokens = params.maxOutputTokens;
  }
  if (params.previousResponseId) {
    body.previous_response_id = params.previousResponseId;
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = "auto";
    body.parallel_tool_calls = true;
  }

  let lastError: XaiCompletionError | null = null;

  for (let attempt = 0; attempt <= XAI_MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), XAI_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${XAI_API_BASE_URL}/responses`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      const text = await response.text();
      let payload: Record<string, unknown> = {};
      try {
        payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        payload = {};
      }

      if (response.status === 429) {
        lastError = {
          ok: false,
          code: "rate_limited",
          message: "xAI rate limit reached.",
          retryable: true,
          status: 429
        };
        recordProviderFailure(true);
        await sleep(500 * (attempt + 1));
        continue;
      }

      if (!response.ok) {
        const message =
          typeof payload.error === "object" &&
          payload.error &&
          typeof (payload.error as { message?: unknown }).message === "string"
            ? (payload.error as { message: string }).message
            : `xAI request failed with HTTP ${response.status}.`;
        const retryable = response.status >= 500;
        lastError = {
          ok: false,
          code: "provider_error",
          message,
          retryable,
          status: response.status
        };
        recordProviderFailure(retryable);
        if (!retryable) return lastError;
        await sleep(400 * (attempt + 1));
        continue;
      }

      const outputText = extractOutputText(payload);
      const toolCalls = extractToolCalls(payload);
      if (!outputText && toolCalls.length === 0) {
        lastError = {
          ok: false,
          code: "invalid_response",
          message: "xAI returned an empty response.",
          retryable: true,
          status: response.status
        };
        recordProviderFailure(true);
        continue;
      }

      recordProviderSuccess();
      return {
        ok: true,
        model: typeof payload.model === "string" ? payload.model : model,
        outputText,
        toolCalls,
        responseId: typeof payload.id === "string" ? payload.id : null,
        usage: extractUsage(payload),
        rawStatus: typeof payload.status === "string" ? payload.status : null
      };
    } catch (error) {
      const aborted =
        error instanceof Error &&
        (error.name === "AbortError" || /aborted/i.test(error.message));
      lastError = {
        ok: false,
        code: aborted ? "timeout" : "network",
        message: aborted
          ? `xAI request timed out after ${XAI_REQUEST_TIMEOUT_MS}ms.`
          : error instanceof Error
            ? error.message
            : "Network error calling xAI.",
        retryable: true
      };
      recordProviderFailure(true);
      await sleep(300 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  return (
    lastError ?? {
      ok: false,
      code: "provider_error",
      message: "xAI request failed.",
      retryable: true
    }
  );
}

export function getXaiProviderPublicStatus(estimatedSpendUsd?: number | null) {
  return buildXaiProviderStatus({
    estimatedSpendUsd,
    circuitOpen: isXaiCircuitOpen()
  });
}

/** Test helper — reset circuit state between unit tests. */
export function __resetXaiCircuitForTests() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}
