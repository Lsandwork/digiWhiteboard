import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SENTRY_REDACTED, scrubSentryBreadcrumb, scrubSentryEvent } from "../lib/sentry-scrub";

const event = {
  message: "failed for owner@example.com and 555-010-0199",
  user: { email: "owner@example.com", ip_address: "203.0.113.8", username: "owner@example.com", id: "user-1" },
  request: {
    url: "https://ruffops.test/api/gingr?token=abc123&email=owner@example.com&room=Front",
    query_string: "session=sess_123&room=Front",
    headers: {
      authorization: "Bearer abcdefghijklmnop",
      cookie: "admin_session=sess_123",
      referer: "https://ruffops.test/admin?password=hunter"
    },
    cookies: { admin_session: "sess_123", theme: "dark" },
    data: JSON.stringify({
      entity_data: { cell_phone: "555-010-0199", animal_name: "Rex" },
      feeding_notes: "half cup at noon",
      animal_name: "Rex"
    })
  },
  extra: {
    raw_payload: { email: "owner@example.com", allergies: "chicken" },
    gingr: { o_notes: "needs medication", medicines: "apoquel" },
    owner_name: "Pat Example",
    full_name: "Pat Example",
    employee_email: "pat@example.com",
    stripe_customer_id: "cus_test_123",
    current_balance: "12.00",
    session_id: "sess_123",
    animal_name: "Rex",
    room: "Front Desk"
  },
  contexts: {
    care: { grooming_notes: "sensitive skin", a_notes: "fearful", r_notes: "staff only" }
  },
  tags: { feature: "board", email: "owner@example.com" },
  breadcrumbs: [
    {
      message: "GET /api/login?access_token=abcdef",
      data: { phone: "555-010-2000", room: "Lobby" }
    }
  ],
  exception: {
    values: [
      {
        value: "lookup failed for owner@example.com",
        stacktrace: {
          frames: [{ filename: "app/api/login/route.ts", vars: { password: "secret-value", room: "Front" } }]
        }
      }
    ]
  },
  spans: [{ description: "POST https://example.test/hook?signature=abc", data: { payload: { id: 1 }, room: "Front" } }]
};

const scrubbed = scrubSentryEvent(event);

assert.equal(scrubbed.user.email, SENTRY_REDACTED);
assert.equal(scrubbed.user.ip_address, SENTRY_REDACTED);
assert.equal(scrubbed.user.id, "user-1");
assert.equal(scrubbed.message.includes("owner@example.com"), false);
assert.equal(scrubbed.message.includes("555-010-0199"), false);

const url = new URL(scrubbed.request.url);
assert.equal(url.searchParams.get("token"), SENTRY_REDACTED);
assert.equal(url.searchParams.get("email"), SENTRY_REDACTED);
assert.equal(url.searchParams.get("room"), "Front");
assert.equal(scrubbed.request.query_string.includes("sess_123"), false);
assert.equal(scrubbed.request.query_string.includes("room=Front"), true);
assert.equal(scrubbed.request.headers.authorization, SENTRY_REDACTED);
assert.equal(scrubbed.request.headers.cookie, SENTRY_REDACTED);
assert.equal(String(scrubbed.request.headers.referer).includes("hunter"), false);
assert.equal(scrubbed.request.cookies.admin_session, SENTRY_REDACTED);
assert.equal(scrubbed.request.cookies.theme, SENTRY_REDACTED);

const body = JSON.parse(scrubbed.request.data as string) as Record<string, unknown>;
assert.equal(body.entity_data, SENTRY_REDACTED);
assert.equal(body.feeding_notes, SENTRY_REDACTED);
assert.equal(body.animal_name, "Rex");

assert.equal(scrubbed.extra.raw_payload, SENTRY_REDACTED);
assert.equal(scrubbed.extra.gingr, SENTRY_REDACTED);
assert.equal(scrubbed.extra.owner_name, SENTRY_REDACTED);
assert.equal(scrubbed.extra.full_name, SENTRY_REDACTED);
assert.equal(scrubbed.extra.employee_email, SENTRY_REDACTED);
assert.equal(scrubbed.extra.stripe_customer_id, SENTRY_REDACTED);
assert.equal(scrubbed.extra.current_balance, SENTRY_REDACTED);
assert.equal(scrubbed.extra.session_id, SENTRY_REDACTED);
assert.equal(scrubbed.extra.animal_name, "Rex");
assert.equal(scrubbed.extra.room, "Front Desk");
assert.equal(scrubbed.contexts.care.grooming_notes, SENTRY_REDACTED);
assert.equal(scrubbed.contexts.care.a_notes, SENTRY_REDACTED);
assert.equal(scrubbed.contexts.care.r_notes, SENTRY_REDACTED);
assert.equal(scrubbed.tags.feature, "board");
assert.equal(scrubbed.tags.email, SENTRY_REDACTED);
assert.equal(scrubbed.breadcrumbs[0].data.phone, SENTRY_REDACTED);
assert.equal(scrubbed.breadcrumbs[0].data.room, "Lobby");
assert.equal(String(scrubbed.breadcrumbs[0].message).includes("abcdef"), false);
assert.equal(scrubbed.exception.values[0].stacktrace.frames[0].filename, "app/api/login/route.ts");
assert.equal(scrubbed.exception.values[0].stacktrace.frames[0].vars.password, SENTRY_REDACTED);
assert.equal(scrubbed.exception.values[0].stacktrace.frames[0].vars.room, "Front");
assert.equal(String(scrubbed.exception.values[0].value).includes("owner@example.com"), false);
assert.equal(scrubbed.spans[0].data.payload, SENTRY_REDACTED);
assert.equal(scrubbed.spans[0].data.room, "Front");
assert.equal(String(scrubbed.spans[0].description).includes("abc"), false);

const breadcrumb = scrubSentryBreadcrumb({
  message: "paid with sk_test_abc123def456",
  data: { cvv: "123", card: "4242" }
});
assert.equal(breadcrumb.message.includes("sk_test_"), false);
assert.equal(breadcrumb.data.cvv, SENTRY_REDACTED);
assert.equal(breadcrumb.data.card, SENTRY_REDACTED);

for (const file of ["instrumentation-client.ts", "sentry.server.config.ts", "sentry.edge.config.ts"]) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  assert.equal(source.includes("scrubSentryEvent"), true, `${file} scrubs events`);
  assert.equal(source.includes("sendDefaultPii: false"), true, `${file} disables default PII`);
}
const worker = readFileSync(new URL("../custom-worker.ts", import.meta.url), "utf8");
assert.equal(worker.includes("scrubSentryEvent"), true, "worker scrubs events");
assert.equal(worker.includes("scrubSentryBreadcrumb"), true, "worker scrubs breadcrumbs");
assert.equal(worker.includes("userInfo: false"), true, "worker does not collect user info");
const server = readFileSync(new URL("../sentry.server.config.ts", import.meta.url), "utf8");
assert.equal(server.includes("includeLocalVariables: false"), true, "server does not attach local variables");
const client = readFileSync(new URL("../instrumentation-client.ts", import.meta.url), "utf8");
assert.equal(client.includes("maskAllText: true"), true, "replay masks text");
assert.equal(client.includes("maskAllInputs: true"), true, "replay masks inputs");

console.log("sentry scrub tests passed");
