import {
  HUNG_TABLES,
  isHungQueryError,
  isHungTableInCooldown,
  markHungTableTimeout
} from "@/lib/hung-table-guard";

type SettingsError = { code?: string; message?: string } | null;

type SettingsReader = {
  from: (table: string) => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => PromiseLike<{ data: unknown; error: SettingsError }>;
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: SettingsError }>;
};

export type AdminSettingPathPointer = {
  alias: string;
  path: string;
};

export type AdminSettingEntryRead =
  | { status: "cooldown" }
  | { status: "unavailable" }
  | { status: "ready"; values: Record<string, unknown> };

const ENTRIES_MISS_TTL_MS = 60_000;
let entriesMissingUntil = 0;

export function resetAdminSettingEntriesProbeForTests() {
  entriesMissingUntil = 0;
}

function errorMessage(error: SettingsError) {
  return error?.message ?? "";
}

function isMissingEntriesRelation(error: SettingsError) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /admin_setting_entries/i.test(errorMessage(error)) && /schema cache|does not exist|could not find the table/i.test(errorMessage(error));
}

function isMissingPathRpc(error: SettingsError) {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  return (
    /read_admin_setting_paths/i.test(errorMessage(error)) &&
    /schema cache|does not exist|could not find the function/i.test(errorMessage(error))
  );
}

function rememberEntriesMissing() {
  entriesMissingUntil = Date.now() + ENTRIES_MISS_TTL_MS;
}

function entriesProbeSkipped(now = Date.now()) {
  return now < entriesMissingUntil;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
    return {};
  }
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

export function projectAdminSettingPaths(
  entries: Record<string, unknown>,
  pointers: AdminSettingPathPointer[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pointer of pointers) {
    const parts = pointer.path.split("->").filter(Boolean);
    let cursor: unknown = parts.length ? entries[parts[0]] : undefined;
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
}

function parentKeys(pointers: AdminSettingPathPointer[]) {
  return [...new Set(pointers.map((pointer) => pointer.path.split("->").filter(Boolean)[0] || pointer.path))];
}

function pathPayload(pointers: AdminSettingPathPointer[]) {
  return pointers.map((pointer) => {
    const parts = pointer.path.split("->").filter(Boolean);
    return {
      alias: pointer.alias,
      setting_key: parts[0] ?? "",
      subpath: parts.slice(1)
    };
  });
}

/**
 * Read per-key rows. `unavailable` means the split table is not migrated yet
 * and the caller should use the legacy settings blob. A missing key in a
 * ready map is absent from the blob too, after the copy, so callers must not
 * fall back to the 4 MB row on a per-key miss.
 */
export async function readAdminSettingEntries(
  supabase: unknown,
  keys: string[]
): Promise<AdminSettingEntryRead> {
  const client = supabase as SettingsReader;
  if (isHungTableInCooldown(HUNG_TABLES.adminSettings)) return { status: "cooldown" };
  if (entriesProbeSkipped()) return { status: "unavailable" };
  if (!keys.length) return { status: "ready", values: {} };

  try {
    const { data, error } = await client.from("admin_setting_entries").select("setting_key, value").in("setting_key", keys);
    if (error) {
      if (isHungQueryError(error)) {
        markHungTableTimeout(HUNG_TABLES.adminSettings);
        return { status: "cooldown" };
      }
      if (isMissingEntriesRelation(error)) {
        rememberEntriesMissing();
        return { status: "unavailable" };
      }
      throw error;
    }

    entriesMissingUntil = 0;
    const values: Record<string, unknown> = {};
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const key = String((row as { setting_key?: unknown }).setting_key ?? "");
      if (!key) continue;
      values[key] = (row as { value?: unknown }).value;
    }
    return { status: "ready", values };
  } catch (error) {
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return { status: "cooldown" };
    }
    throw error;
  }
}

/**
 * Read nested pointers from per-key rows. Null means the split is not
 * available and the caller should use the legacy settings extract.
 */
export async function readAdminSettingPathMap(
  supabase: unknown,
  pointers: AdminSettingPathPointer[]
): Promise<AdminSettingEntryRead> {
  const client = supabase as SettingsReader;
  if (!pointers.length) return { status: "ready", values: {} };
  if (isHungTableInCooldown(HUNG_TABLES.adminSettings)) return { status: "cooldown" };
  if (entriesProbeSkipped()) return { status: "unavailable" };

  try {
    const { data, error } = await client.rpc("read_admin_setting_paths", { p_paths: pathPayload(pointers) });
    if (!error) {
      entriesMissingUntil = 0;
      return { status: "ready", values: asRecord(data) };
    }
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return { status: "cooldown" };
    }
    if (!isMissingPathRpc(error)) throw error;
  } catch (error) {
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return { status: "cooldown" };
    }
    throw error;
  }

  const read = await readAdminSettingEntries(supabase, parentKeys(pointers));
  if (read.status !== "ready") return read;
  return { status: "ready", values: projectAdminSettingPaths(read.values, pointers) };
}
