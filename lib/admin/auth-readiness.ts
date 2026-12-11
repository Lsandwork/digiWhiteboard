import { getSessionSecret } from "@/lib/admin/session-constants";
import { isServiceSupabaseConfigured, resolveSupabaseProjectUrl } from "@/lib/supabase/configured";

/** Minimum runtime binding names for staff username/password login (values are never logged). */
export const PREVIEW_ADMIN_AUTH_BINDING_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ADMIN_SESSION_SECRET"
] as const;

function bindingPresent(name: string) {
  if (name === "NEXT_PUBLIC_SUPABASE_URL") {
    return Boolean(resolveSupabaseProjectUrl());
  }
  const value = process.env[name]?.trim();
  if (!value) return false;
  if (name === "SUPABASE_SERVICE_ROLE_KEY" && value === "PASTE_SUPABASE_SERVICE_ROLE_KEY_HERE") return false;
  return true;
}

/** Booleans only — never returns secret values. */
export function getAdminAuthReadiness() {
  const environment = process.env.ENVIRONMENT?.trim() || process.env.NODE_ENV || "unknown";
  const supabaseService = isServiceSupabaseConfigured();
  const sessionSecret = Boolean(getSessionSecret());
  const adminEnvLogin = Boolean(
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim()
  );

  const bindings = Object.fromEntries(
    PREVIEW_ADMIN_AUTH_BINDING_NAMES.map((name) => [name, bindingPresent(name)])
  ) as Record<(typeof PREVIEW_ADMIN_AUTH_BINDING_NAMES)[number], boolean>;

  return {
    environment,
    supabaseService,
    sessionSecret,
    adminEnvLogin,
    bindings,
    /** Database username/password login (typical staff + Super Admin). */
    loginReady: supabaseService && sessionSecret,
    /** Env Super Admin alias only — still requires session signing secret. */
    envFallbackReady: adminEnvLogin && sessionSecret
  };
}

export const PREVIEW_AUTH_SETUP_DOC = "docs/infrastructure/workers-preview-auth.md";