export function isConfiguredUrl(value: string | undefined, placeholder: string): value is string {
  return Boolean(value && value !== placeholder && /^https?:\/\//.test(value));
}

function decodeJwtPayloadSegment(segment: string): Record<string, unknown> | null {
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Workers Previews may attach `SUPABASE_SERVICE_ROLE_KEY` without `NEXT_PUBLIC_SUPABASE_URL`
 * when NEXT_PUBLIC_* bindings are omitted from the upload version. Supabase JWT payloads include `ref`.
 */
export function resolveSupabaseProjectUrl(): string | undefined {
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"] as const) {
    const value = process.env[name]?.trim();
    if (isConfiguredUrl(value, "PASTE_SUPABASE_PROJECT_URL_HERE")) {
      return value;
    }
  }

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceKey || serviceKey === "PASTE_SUPABASE_SERVICE_ROLE_KEY_HERE") {
    return undefined;
  }

  const parts = serviceKey.split(".");
  if (parts.length < 2) {
    return undefined;
  }
  const payload = decodeJwtPayloadSegment(parts[1]!);
  const ref = payload?.ref ?? payload?.project_ref;
  if (typeof ref === "string" && /^[a-z0-9-]+$/.test(ref)) {
    return `https://${ref}.supabase.co`;
  }
  return undefined;
}

export function isServiceSupabaseConfigured() {
  const url = resolveSupabaseProjectUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(
    url && serviceKey && serviceKey !== "PASTE_SUPABASE_SERVICE_ROLE_KEY_HERE"
  );
}