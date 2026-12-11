export type ExecutiveBriefingSlot = "morning" | "midday" | "evening";

export type ExecutiveOutboxKind = "event" | "briefing" | "catch_up" | "test" | "ask_copy";

export type ExecutiveOutboxStatus = "pending" | "sending" | "sent" | "failed" | "suppressed";

export type ExecutiveAssistantSettings = {
  enabled: boolean;
  qaMode: boolean;
  qaLabel: string;
  includeGeminiEnrichment: boolean;
};

export const DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS: ExecutiveAssistantSettings = {
  enabled: false,
  qaMode: true,
  qaLabel: "[EXEC-ASSISTANT-QA]",
  includeGeminiEnrichment: true
};

export type ExecutiveEventPayload = {
  eventType: string;
  title: string;
  body: string;
  urgent: boolean;
  sourceTable?: string | null;
  sourceId?: string | null;
  dedupeKey: string;
  adminPath?: string | null;
};