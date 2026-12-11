export function isConfiguredUrl(value: string | undefined, placeholder: string): value is string {
  return Boolean(value && value !== placeholder && /^https?:\/\//.test(value));
}

export function isServiceSupabaseConfigured() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return (
    isConfiguredUrl(url, "PASTE_SUPABASE_PROJECT_URL_HERE") &&
    Boolean(serviceKey && serviceKey !== "PASTE_SUPABASE_SERVICE_ROLE_KEY_HERE")
  );
}