import { getSessionSecret } from "@/lib/admin/session-constants";
import { isServiceSupabaseConfigured } from "@/lib/supabase/configured";

/** Booleans only — never returns secret values. */
export function getAdminAuthReadiness() {
  const environment = process.env.ENVIRONMENT?.trim() || process.env.NODE_ENV || "unknown";
  const supabaseService = isServiceSupabaseConfigured();
  const sessionSecret = Boolean(getSessionSecret());
  const adminEnvLogin = Boolean(
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim()
  );

  return {
    environment,
    supabaseService,
    sessionSecret,
    adminEnvLogin,
    /** Database username/password login (typical staff + Super Admin). */
    loginReady: supabaseService && sessionSecret,
    /** Env Super Admin alias only — still requires session signing secret. */
    envFallbackReady: adminEnvLogin && sessionSecret
  };
}

export const PREVIEW_AUTH_SETUP_DOC = "docs/infrastructure/workers-preview-auth.md";