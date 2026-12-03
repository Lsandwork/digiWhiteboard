import { readAdminSettingEntries, readAdminSettingPathMap } from "@/lib/admin/settings-entries";
import { invalidateTtlCache } from "@/lib/server-ttl-cache";
import { ADMIN_SETTINGS_KEY_CACHE_TTL_MS } from "@/lib/board-settings-cache";
import {
  HUNG_TABLES,
  isHungQueryError,
  isHungTableInCooldown,
  markHungTableTimeout
} from "@/lib/hung-table-guard";
import { getOrLoadTtlCache } from "@/lib/server-ttl-cache";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export function isMissingAdminSettingsRelation(error: { code?: string; message?: string } | null) {
  return (
    error?.code === "42P01" ||
    error?.code === "PGRST205" ||
    Boolean(error?.message?.includes("schema cache")) ||
    Boolean(error?.message?.includes("Could not query the database"))
  );
}

/** PostgREST alias for `settings->key` is the key name itself. */
function readScopedKey(data: Record<string, unknown> | null | undefined, key: string) {
  if (!data) return undefined;
  if (key in data) return data[key];
  const settings = data.settings;
  if (settings && typeof settings === "object" && key in (settings as Record<string, unknown>)) {
    return (settings as Record<string, unknown>)[key];
  }
  return undefined;
}

/**
 * Read one JSON key from the per-key table, or from admin_settings until that
 * migration is applied. Write-up file bytes are not cached: the legacy blob
 * for that key is several megabytes.
 */
export async function loadAdminSettingsJsonKey<T>(
  supabase: SupabaseClient,
  key: string,
  parse: (value: unknown) => T,
  fallback: T
): Promise<T | null> {
  if (isHungTableInCooldown(HUNG_TABLES.adminSettings)) return fallback;
  if (key === "write_up_pdfs") return queryAdminSettingsJsonKey(supabase, key, parse, fallback);
  const cacheKey = `admin-settings:key:${key}`;
  return getOrLoadTtlCache(cacheKey, ADMIN_SETTINGS_KEY_CACHE_TTL_MS, () =>
    queryAdminSettingsJsonKey(supabase, key, parse, fallback)
  );
}

async function queryAdminSettingsJsonKey<T>(
  supabase: SupabaseClient,
  key: string,
  parse: (value: unknown) => T,
  fallback: T
): Promise<T | null> {
  try {
    const read = await readAdminSettingEntries(supabase, [key]);
    if (read.status === "cooldown") return fallback;
    if (read.status === "ready") {
      if (!(key in read.values) || read.values[key] === undefined || read.values[key] === null) return fallback;
      return parse(read.values[key]);
    }

    const { data, error } = await supabase
      .from("admin_settings")
      .select(`settings->${key}`)
      .eq("id", "default")
      .maybeSingle();

    if (error) {
      if (isHungQueryError(error)) {
        markHungTableTimeout(HUNG_TABLES.adminSettings);
        return fallback;
      }
      if (isMissingAdminSettingsRelation(error)) return null;
      throw error;
    }

    const raw = readScopedKey(data as Record<string, unknown> | null, key);
    if (raw === undefined || raw === null) return fallback;
    return parse(raw);
  } catch (error) {
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return fallback;
    }
    throw error;
  }
}

export type AdminSettingsJsonPointer = {
  alias: string;
  /** PostgREST jsonb path after `settings->`, e.g. `staff_admin_ops->active_issues`. */
  path: string;
};

/**
 * Read several JSON pointers from the same admin_settings row in one round trip.
 * Nested paths avoid transferring unused blobs such as 500 crossover messages.
 */
export async function loadAdminSettingsJsonPointers(
  supabase: SupabaseClient,
  pointers: AdminSettingsJsonPointer[]
): Promise<Record<string, unknown> | null> {
  if (!pointers.length) return {};
  if (isHungTableInCooldown(HUNG_TABLES.adminSettings)) return {};
  const cacheKey = `admin-settings:key:paths:${pointers
    .map((pointer) => `${pointer.alias}=${pointer.path}`)
    .sort()
    .join("|")}`;
  return getOrLoadTtlCache(cacheKey, ADMIN_SETTINGS_KEY_CACHE_TTL_MS, () =>
    queryAdminSettingsJsonPointers(supabase, pointers)
  );
}

async function queryAdminSettingsJsonPointers(
  supabase: SupabaseClient,
  pointers: AdminSettingsJsonPointer[]
): Promise<Record<string, unknown> | null> {
  try {
    const read = await readAdminSettingPathMap(supabase, pointers);
    if (read.status === "cooldown") return {};
    if (read.status === "ready") return read.values;

    const nestedSelect = pointers.map((pointer) => `${pointer.alias}:settings->${pointer.path}`).join(",");
    const nested = await supabase.from("admin_settings").select(nestedSelect).eq("id", "default").maybeSingle();
    if (!nested.error) return (nested.data as Record<string, unknown> | null) ?? {};
    if (isHungQueryError(nested.error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return {};
    }
    if (isMissingAdminSettingsRelation(nested.error)) return null;

    const topLevelKeys = [...new Set(pointers.map((pointer) => pointer.path.split("->")[0] || pointer.path))];
    const topSelect = topLevelKeys.map((key) => `${key}:settings->${key}`).join(",");
    const top = await supabase.from("admin_settings").select(topSelect).eq("id", "default").maybeSingle();
    if (top.error) {
      if (isHungQueryError(top.error)) {
        markHungTableTimeout(HUNG_TABLES.adminSettings);
        return {};
      }
      if (isMissingAdminSettingsRelation(top.error)) return null;
      throw top.error;
    }

    const row = (top.data as Record<string, unknown> | null) ?? {};
    const out: Record<string, unknown> = {};
    for (const pointer of pointers) {
      const parts = pointer.path.split("->").filter(Boolean);
      let cursor: unknown = parts.length ? row[parts[0]] : undefined;
      for (const part of parts.slice(1)) {
        if (!cursor || typeof cursor !== "object") {
          cursor = undefined;
          break;
        }
        cursor = (cursor as Record<string, unknown>)[part];
      }
      out[pointer.alias] = cursor;
    }
    return out;
  } catch (error) {
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return {};
    }
    throw error;
  }
}

/**
 * Patch one JSON key only if stored `_revision` matches (staff_admin_ops OCC).
 * Returns true on success, false on stale revision (-1), null when migration 076 RPC is unavailable.
 */
export async function saveAdminSettingsJsonKeyIfRevision(
  supabase: SupabaseClient,
  key: string,
  value: unknown,
  expectedRevision: number
): Promise<boolean | null> {
  const payload = value as Record<string, unknown>;
  const { data, error } = await supabase.rpc("patch_admin_settings_json_if_revision", {
    p_key: key,
    p_expected_revision: expectedRevision,
    p_value: payload
  });

  if (!error) {
    if (typeof data === "number" && data === -1) return false;
    invalidateTtlCache("settings:");
    invalidateTtlCache("admin-settings:key:");
    invalidateTtlCache("staff-ops:");
    return true;
  }

  if (error.code === "PGRST202" || error.message?.includes("patch_admin_settings_json_if_revision")) {
    return null;
  }
  if (isMissingAdminSettingsRelation(error)) return false;
  throw error;
}

/** Patch one JSON key via Postgres jsonb_set — no read/modify/write of the full blob. */
export async function saveAdminSettingsJsonKey(
  supabase: SupabaseClient,
  key: string,
  value: unknown
): Promise<boolean> {
  const { error: rpcError } = await supabase.rpc("patch_admin_settings_json", {
    p_key: key,
    p_value: value
  });

  if (!rpcError) {
    invalidateTtlCache("settings:");
    invalidateTtlCache("admin-settings:key:");
    invalidateTtlCache("staff-ops:");
    return true;
  }

  if (rpcError.code !== "PGRST202" && !rpcError.message?.includes("patch_admin_settings_json")) {
    if (isMissingAdminSettingsRelation(rpcError)) return false;
    throw rpcError;
  }

  // Avoid transferring the 4+ MiB settings blob when patch_admin_settings_json is missing.
  console.warn("[admin_settings] patch_admin_settings_json unavailable; save skipped for key:", key);
  return false;
}
