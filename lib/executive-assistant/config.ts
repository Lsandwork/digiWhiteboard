import { loadAdminSettingsJsonKey, saveAdminSettingsJsonKey } from "@/lib/admin/settings-json-store";
import {
  DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS,
  type ExecutiveAssistantSettings
} from "@/lib/executive-assistant/types";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

const SETTINGS_KEY = "executive_assistant_settings";

function parseSettings(value: unknown): ExecutiveAssistantSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS };
  const row = value as Record<string, unknown>;
  return {
    enabled: row.enabled === true,
    qaMode: row.qaMode !== false,
    qaLabel: typeof row.qaLabel === "string" && row.qaLabel.trim() ? row.qaLabel.trim().slice(0, 80) : DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS.qaLabel,
    includeGeminiEnrichment: row.includeGeminiEnrichment !== false
  };
}

export function executiveRecipientEmail(): string | null {
  const raw = process.env.EXECUTIVE_ASSISTANT_RECIPIENT_EMAIL?.trim().toLowerCase() ?? "";
  if (!raw || !raw.includes("@")) return null;
  return raw;
}

export async function loadExecutiveAssistantSettings(
  supabase: SupabaseClient
): Promise<ExecutiveAssistantSettings> {
  const loaded = await loadAdminSettingsJsonKey(supabase, SETTINGS_KEY, parseSettings, {
    ...DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS
  });
  return loaded ?? { ...DEFAULT_EXECUTIVE_ASSISTANT_SETTINGS };
}

export async function saveExecutiveAssistantSettings(
  supabase: SupabaseClient,
  settings: ExecutiveAssistantSettings
): Promise<void> {
  await saveAdminSettingsJsonKey(supabase, SETTINGS_KEY, settings);
}

export function executiveAssistantOperational(settings: ExecutiveAssistantSettings): boolean {
  return settings.enabled && Boolean(executiveRecipientEmail());
}

export function applyQaSubjectPrefix(subject: string, settings: ExecutiveAssistantSettings): string {
  if (!settings.qaMode || !settings.qaLabel) return subject;
  if (subject.startsWith(settings.qaLabel)) return subject;
  return `${settings.qaLabel} ${subject}`;
}