type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

import { isMissingAdminSettingsRelation, saveAdminSettingsJsonKey } from "@/lib/admin/settings-json-store";
import { HUNG_TABLES, isHungQueryError, markHungTableTimeout } from "@/lib/hung-table-guard";
import { invalidateTtlCache } from "@/lib/server-ttl-cache";

const SETTINGS_KEY = "write_up_pdfs";
const DOCUMENT_RPC_MISS_TTL_MS = 60_000;

type WriteUpPdfRecord = {
  report_id: string;
  filename: string;
  pdf_base64: string;
  content_type?: string;
  generated_at: string;
  hr_tracked: true;
  uploaded?: boolean;
};

type RpcError = { code?: string; message?: string } | null;

let documentRpcMissingUntil = 0;

export function resetWriteUpDocumentProbeForTests() {
  documentRpcMissingUntil = 0;
}

function documentRpcProbeSkipped(now = Date.now()) {
  return now < documentRpcMissingUntil;
}

function rememberDocumentRpcMissing() {
  documentRpcMissingUntil = Date.now() + DOCUMENT_RPC_MISS_TTL_MS;
}

function isMissingDocumentRpc(error: RpcError) {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  const message = error.message ?? "";
  return /save_admin_write_up_document|get_admin_write_up_document/i.test(message) && /schema cache|does not exist|could not find the function/i.test(message);
}

function parseRecords(value: unknown): WriteUpPdfRecord[] {
  if (!value || typeof value !== "object") return [];
  const records = (value as { records?: unknown }).records;
  return Array.isArray(records) ? (records as WriteUpPdfRecord[]) : [];
}

function readScopedKey(data: Record<string, unknown> | null | undefined) {
  if (!data) return undefined;
  if ("write_up_pdfs" in data) return data.write_up_pdfs;
  const settings = data.settings;
  if (settings && typeof settings === "object" && SETTINGS_KEY in (settings as Record<string, unknown>)) {
    return (settings as Record<string, unknown>)[SETTINGS_KEY];
  }
  return undefined;
}

export function decodeWriteUpBase64(value: string) {
  const compact = value.replace(/\s/g, "");
  if (!compact) return null;
  return Buffer.from(compact, "base64");
}

export function warningNoticePdfFilename(employeeName: string, reportId: string) {
  const safeName = employeeName.trim().replace(/[^\w.-]+/g, "_").slice(0, 40) || "employee";
  return `Fitdog-Warning-Notice-${safeName}-${reportId.slice(0, 8)}.pdf`;
}

async function loadLegacyRecords(supabase: SupabaseClient): Promise<WriteUpPdfRecord[] | null> {
  const { data, error } = await supabase
    .from("admin_settings")
    .select("settings->write_up_pdfs")
    .eq("id", "default")
    .maybeSingle();
  if (error) {
    if (isHungQueryError(error)) {
      markHungTableTimeout(HUNG_TABLES.adminSettings);
      return [];
    }
    if (isMissingAdminSettingsRelation(error)) return null;
    throw error;
  }
  return parseRecords(readScopedKey(data as Record<string, unknown> | null));
}

async function saveLegacyRecord(supabase: SupabaseClient, record: WriteUpPdfRecord) {
  const state = await loadLegacyRecords(supabase);
  const next = (state ?? []).filter((entry) => entry.report_id !== record.report_id);
  next.unshift(record);
  if (!(await saveAdminSettingsJsonKey(supabase, SETTINGS_KEY, { records: next.slice(0, 200) }))) {
    throw new Error("Write-up PDF storage is not available.");
  }
}

function documentFromPayload(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const row = value as {
    filename?: unknown;
    content_type?: unknown;
    generated_at?: unknown;
    pdf_base64?: unknown;
  };
  if (typeof row.pdf_base64 !== "string" || !row.pdf_base64.trim()) return null;
  const bytes = decodeWriteUpBase64(row.pdf_base64);
  if (!bytes || bytes.length === 0) return null;
  return {
    filename: typeof row.filename === "string" && row.filename.trim() ? row.filename : "write-up.pdf",
    generated_at: typeof row.generated_at === "string" ? row.generated_at : "",
    content_type: typeof row.content_type === "string" && row.content_type.trim() ? row.content_type : "application/pdf",
    bytes
  };
}

async function readDocumentRow(supabase: SupabaseClient, reportId: string) {
  if (documentRpcProbeSkipped()) return { status: "unavailable" as const };
  const { data, error } = await supabase.rpc("get_admin_write_up_document", { p_report_id: reportId });
  if (error) {
    if (isMissingDocumentRpc(error)) {
      rememberDocumentRpcMissing();
      return { status: "unavailable" as const };
    }
    throw error;
  }
  documentRpcMissingUntil = 0;
  const parsed = documentFromPayload(data);
  if (!parsed) return { status: "not-found" as const };
  return { status: "found" as const, document: parsed };
}

async function legacyDocument(supabase: SupabaseClient, reportId: string) {
  const records = await loadLegacyRecords(supabase);
  const record = records?.find((entry) => entry.report_id === reportId);
  if (!record?.pdf_base64) return null;
  const bytes = decodeWriteUpBase64(record.pdf_base64);
  if (!bytes || bytes.length === 0) return null;
  return {
    filename: record.filename,
    generated_at: record.generated_at,
    content_type: record.content_type || "application/pdf",
    bytes
  };
}

export async function saveWriteUpAttachment(
  supabase: SupabaseClient,
  reportId: string,
  bytes: Uint8Array,
  options: { filename: string; contentType?: string; uploaded?: boolean }
) {
  const generated_at = new Date().toISOString();
  const content_type = options.contentType || "application/pdf";
  const pdf_base64 = Buffer.from(bytes).toString("base64");

  if (!documentRpcProbeSkipped()) {
    const { error } = await supabase.rpc("save_admin_write_up_document", {
      p_report_id: reportId,
      p_filename: options.filename,
      p_content_type: content_type,
      p_generated_at: generated_at,
      p_uploaded: Boolean(options.uploaded),
      p_pdf_base64: pdf_base64
    });
    if (!error) {
      documentRpcMissingUntil = 0;
      invalidateTtlCache("admin-settings:key:");
      return { filename: options.filename, generated_at, content_type };
    }
    if (!isMissingDocumentRpc(error)) throw error;
    rememberDocumentRpcMissing();
  }

  await saveLegacyRecord(supabase, {
    report_id: reportId,
    filename: options.filename,
    pdf_base64,
    content_type,
    generated_at,
    hr_tracked: true,
    uploaded: Boolean(options.uploaded)
  });
  return { filename: options.filename, generated_at, content_type };
}

export async function saveWriteUpPdf(
  supabase: SupabaseClient,
  reportId: string,
  employeeName: string,
  pdfBytes: Uint8Array
) {
  return saveWriteUpAttachment(supabase, reportId, pdfBytes, {
    filename: warningNoticePdfFilename(employeeName, reportId),
    contentType: "application/pdf"
  });
}

export async function getWriteUpPdfRecord(supabase: SupabaseClient, reportId: string) {
  const file = await getWriteUpPdfBytes(supabase, reportId);
  if (!file) return null;
  return {
    report_id: reportId,
    filename: file.filename,
    pdf_base64: file.bytes.toString("base64"),
    content_type: file.content_type,
    generated_at: file.generated_at,
    hr_tracked: true as const
  };
}

export async function getWriteUpPdfBytes(supabase: SupabaseClient, reportId: string) {
  const stored = await readDocumentRow(supabase, reportId);
  if (stored.status === "found") return stored.document;
  if (stored.status === "not-found") {
    return legacyDocument(supabase, reportId);
  }
  return legacyDocument(supabase, reportId);
}
