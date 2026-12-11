import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAdminAuthReadiness } from "@/lib/admin/auth-readiness";

const route = readFileSync(join(process.cwd(), "app/api/admin/login/readiness/route.ts"), "utf8");
assert.match(route, /getAdminAuthReadiness/);
assert.doesNotMatch(route, /SUPABASE_SERVICE_ROLE_KEY/);

const loginRoute = readFileSync(join(process.cwd(), "app/api/admin/login/route.ts"), "utf8");
assert.match(loginRoute, /preview_auth_not_configured/);
assert.match(loginRoute, /ENVIRONMENT === "preview"/);

const prevEnv = process.env.ENVIRONMENT;
const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const prevSecret = process.env.ADMIN_SESSION_SECRET;

process.env.ENVIRONMENT = "preview";
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.ADMIN_SESSION_SECRET;
assert.equal(getAdminAuthReadiness().loginReady, false);

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.ADMIN_SESSION_SECRET = "session-signing-key";
const ready = getAdminAuthReadiness();
assert.equal(ready.loginReady, true);
assert.equal(ready.bindings.SUPABASE_SERVICE_ROLE_KEY, true);
assert.equal(ready.bindings.ADMIN_SESSION_SECRET, true);

delete process.env.NEXT_PUBLIC_SUPABASE_URL;
const jwtPayload = Buffer.from(JSON.stringify({ ref: "previewproject" })).toString("base64url");
process.env.SUPABASE_SERVICE_ROLE_KEY = `e30.${jwtPayload}.sig`;
const fromJwt = getAdminAuthReadiness();
assert.equal(fromJwt.loginReady, true);
assert.equal(fromJwt.bindings.NEXT_PUBLIC_SUPABASE_URL, true);

if (prevEnv === undefined) delete process.env.ENVIRONMENT;
else process.env.ENVIRONMENT = prevEnv;
if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
if (prevSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
else process.env.ADMIN_SESSION_SECRET = prevSecret;

console.log("test-admin-login-readiness: ok");