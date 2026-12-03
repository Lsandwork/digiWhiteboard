/**
 * Edge-safe Sentry redaction. No secrets and no Node-only APIs.
 * Applied from the client, server, and edge Sentry init.
 */

export const SENTRY_REDACTED = "[Redacted]";

const SENSITIVE_KEY =
  /(email|e-mail|phone|mobile|cell|address|postal|(^|_)zip($|_)|owner_name|o_first|o_last|emergency|contact|allerg|medicin|medication|feeding|grooming|(^|_)notes?($|_)|employee|full_name|ssn|salary|wage|birth|(^|_)dob($|_)|payment|card|cvv|cvc|stripe|balance|billing|routing|token|password|passwd|secret|authorization|cookie|api[_-]?key|credential|session|dsn|raw_payload|entity_data|gingr|payload)/i;

const GINGR_PAYLOAD_KEY = /(raw_payload|entity_data|gingr_payload|^gingr$|webhook_payload)/i;

const SENSITIVE_QUERY =
  /^(access_token|refresh_token|id_token|token|password|passwd|secret|api_key|apikey|key|code|session|session_id|sid|email|phone|mobile|cell|authorization|auth|dsn|cookie|signature|sig|card|cvv|cvc|ssn|payload|raw_payload|notes|employee|address|zip|state|city)$/i;

const EXACT_SENSITIVE_KEYS = new Set([
  "key",
  "code",
  "sid",
  "state",
  "city",
  "zip",
  "note",
  "notes",
  "owner",
  "employee"
]);

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /\b(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}\b/g;
const BEARER = /\b(?:bearer|token|password|secret)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const STRIPE = /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+\b/g;
const QUERY_PAIR =
  /([?#&])([A-Za-z0-9_.~-]+)(=)([^&#]*)/g;

type UnknownRecord = Record<string, unknown>;

export function isSensitiveKey(key: string) {
  const normalized = key.trim().toLowerCase().replace(/-/g, "_");
  return (
    EXACT_SENSITIVE_KEYS.has(normalized) ||
    SENSITIVE_KEY.test(normalized) ||
    GINGR_PAYLOAD_KEY.test(normalized)
  );
}

function scrubString(value: string): string {
  return value
    .replace(EMAIL, SENTRY_REDACTED)
    .replace(PHONE, SENTRY_REDACTED)
    .replace(BEARER, SENTRY_REDACTED)
    .replace(JWT, SENTRY_REDACTED)
    .replace(STRIPE, SENTRY_REDACTED);
}

export function scrubUrl(value: string): string {
  const withParams = value.replace(QUERY_PAIR, (match, sep: string, key: string, eq: string) => {
    if (!SENSITIVE_QUERY.test(key) && !isSensitiveKey(key)) return match;
    return `${sep}${key}${eq}${encodeURIComponent(SENTRY_REDACTED)}`;
  });
  return scrubString(withParams);
}

function scrubValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (depth > 8) return SENTRY_REDACTED;
  if (typeof value === "string") return scrubUrl(value);
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return SENTRY_REDACTED;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((entry) => scrubValue(entry, depth + 1, seen));
  }
  const out: UnknownRecord = {};
  for (const [key, entry] of Object.entries(value as UnknownRecord)) {
    if (GINGR_PAYLOAD_KEY.test(key) || isSensitiveKey(key)) {
      out[key] = SENTRY_REDACTED;
      continue;
    }
    out[key] = scrubValue(entry, depth + 1, seen);
  }
  return out;
}

function scrubBody(data: unknown, seen: WeakSet<object>): unknown {
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(data) as unknown;
        if (parsed && typeof parsed === "object") {
          return JSON.stringify(scrubValue(parsed, 0, seen));
        }
      } catch {
        // Keep the original string and scrub it as text.
      }
    }
    return scrubUrl(data);
  }
  return scrubValue(data, 0, seen);
}

function scrubHeaders(headers: unknown, seen: WeakSet<object>): unknown {
  if (!headers || typeof headers !== "object") return headers;
  const out: UnknownRecord = {};
  for (const [key, value] of Object.entries(headers as UnknownRecord)) {
    if (/cookie|authorization/i.test(key) || isSensitiveKey(key)) {
      out[key] = SENTRY_REDACTED;
      continue;
    }
    out[key] = typeof value === "string" ? scrubUrl(value) : scrubValue(value, 0, seen);
  }
  return out;
}

function redactCookies(cookies: unknown): unknown {
  if (typeof cookies === "string") return SENTRY_REDACTED;
  if (!cookies || typeof cookies !== "object") return SENTRY_REDACTED;
  const out: UnknownRecord = {};
  for (const key of Object.keys(cookies as UnknownRecord)) out[key] = SENTRY_REDACTED;
  return out;
}

function scrubQuery(query: unknown, seen: WeakSet<object>): unknown {
  if (typeof query === "string") return scrubUrl(query.startsWith("?") ? query : `?${query}`).replace(/^\?/, "");
  return scrubValue(query, 0, seen);
}

export function scrubSentryBreadcrumb<T extends { message?: string; data?: UnknownRecord }>(breadcrumb: T): T {
  if (typeof breadcrumb.message === "string") breadcrumb.message = scrubUrl(breadcrumb.message);
  if (breadcrumb.data) {
    breadcrumb.data = scrubValue(breadcrumb.data, 0, new WeakSet()) as UnknownRecord;
  }
  return breadcrumb;
}

function scrubException(exception: unknown, seen: WeakSet<object>) {
  if (!exception || typeof exception !== "object") return;
  const values = (exception as { values?: unknown }).values;
  if (!Array.isArray(values)) return;
  for (const entry of values) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { value?: unknown; stacktrace?: { frames?: Array<{ vars?: unknown }> } };
    if (typeof record.value === "string") record.value = scrubUrl(record.value);
    const frames = record.stacktrace?.frames;
    if (!Array.isArray(frames)) continue;
    for (const frame of frames) {
      if (frame?.vars) frame.vars = scrubValue(frame.vars, 0, seen);
    }
  }
}

/**
 * Mutates a Sentry event or transaction and returns it.
 * Drops nothing: operators still see the error, without the sensitive fields.
 */
export function scrubSentryEvent<T>(event: T): T {
  if (!event || typeof event !== "object") return event;
  const seen = new WeakSet<object>();
  const record = event as UnknownRecord;

  if (typeof record.message === "string") record.message = scrubUrl(record.message);
  const logentry = record.logentry;
  if (logentry && typeof logentry === "object") {
    const entry = logentry as { message?: unknown; params?: unknown };
    if (typeof entry.message === "string") entry.message = scrubUrl(entry.message);
    if (entry.params !== undefined) entry.params = scrubValue(entry.params, 0, seen);
  }

  if (record.user && typeof record.user === "object") {
    const user = record.user as UnknownRecord;
    for (const key of ["email", "ip_address", "username"]) {
      if (key in user) user[key] = SENTRY_REDACTED;
    }
  }

  const request = record.request;
  if (request && typeof request === "object") {
    const req = request as UnknownRecord;
    if (typeof req.url === "string") req.url = scrubUrl(req.url);
    if (req.query_string !== undefined) req.query_string = scrubQuery(req.query_string, seen);
    if (req.headers) req.headers = scrubHeaders(req.headers, seen);
    if (req.cookies) req.cookies = redactCookies(req.cookies);
    if ("data" in req) req.data = scrubBody(req.data, seen);
  }

  for (const field of ["extra", "contexts", "tags"]) {
    if (record[field] && typeof record[field] === "object") {
      record[field] = scrubValue(record[field], 0, seen);
    }
  }

  if (Array.isArray(record.breadcrumbs)) {
    record.breadcrumbs = record.breadcrumbs.map((breadcrumb) =>
      breadcrumb && typeof breadcrumb === "object"
        ? scrubSentryBreadcrumb(breadcrumb as { message?: string; data?: UnknownRecord })
        : breadcrumb
    );
  }

  scrubException(record.exception, seen);

  if (Array.isArray(record.spans)) {
    for (const span of record.spans) {
      if (!span || typeof span !== "object") continue;
      const item = span as { description?: unknown; data?: unknown };
      if (typeof item.description === "string") item.description = scrubUrl(item.description);
      if (item.data) item.data = scrubValue(item.data, 0, seen);
    }
  }

  return event;
}
