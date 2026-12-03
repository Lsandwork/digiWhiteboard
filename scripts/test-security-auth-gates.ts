import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.ADMIN_SESSION_SECRET = "test-only-session-secret";
process.env.ADMIN_PASSWORD = "test-only-admin-password";
delete process.env.RUFFOPS_DEMO_MODE;

async function main() {
  const { createAdminSessionToken, verifyAdminSessionToken, getAdminSessionFromRequest, getUnfilteredAdminSessionFromRequest } =
    await import("../lib/admin/session");
  const { verifyAdminSessionTokenEdge } = await import("../lib/admin/session-edge");
  const { ADMIN_SESSION_COOKIE } = await import("../lib/admin/session-constants");
  const { isAdminRequest, getEffectiveAdminRole } = await import("../lib/admin/api-auth");
  const { verifyAdminCredentials } = await import("../lib/admin/auth");
  const { getSessionSecret } = await import("../lib/admin/session-constants");
  const { DEMO_ACCOUNTS, DEMO_EMAIL } = await import("../lib/demo/constants");
  const { isDemoModeEnabled, isDemoIdentity, isDemoRequestAllowed, isProductionRuntime } = await import("../lib/demo/policy");
  const {
    accessFromLegacyRole,
    canManageAdminUsers,
    canChangeAdminUserPassword,
    canManageLobbyContent,
    canEditGlobalAdminSettings
  } = await import("../lib/admin/permissions");
  const { roleAssignmentError, canCreateAdminUsers } = await import("../lib/admin/user-creation-access");

  const request = (path: string, token: string | null, method = "GET", extraHeaders: Record<string, string> = {}) =>
    new Request(`https://ruffops.test${path}`, {
      method,
      headers: { ...(token ? { cookie: `${ADMIN_SESSION_COOKIE}=${token}` } : {}), ...extraHeaders }
    });

  const savedNodeEnv = process.env.NODE_ENV;
  const savedVercelEnv = process.env.VERCEL_ENV;
  const savedDemoPassword = process.env.RUFFOPS_DEMO_PASSWORD;
  const restoreRuntime = () => {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = savedVercelEnv;
    if (savedDemoPassword === undefined) delete process.env.RUFFOPS_DEMO_PASSWORD;
    else process.env.RUFFOPS_DEMO_PASSWORD = savedDemoPassword;
  };
  process.env.NODE_ENV = "test";
  delete process.env.VERCEL_ENV;

  // --- Demo mode is off unless the server explicitly enables it.
  assert.equal(isDemoModeEnabled(), false, "demo mode defaults to disabled");
  for (const value of ["", "true", "1", "yes", "ENABLE"]) {
    process.env.RUFFOPS_DEMO_MODE = value;
    assert.equal(isDemoModeEnabled(), false, `RUFFOPS_DEMO_MODE=${JSON.stringify(value)} must not enable demo`);
  }
  delete process.env.RUFFOPS_DEMO_MODE;

  assert.equal(isDemoIdentity({ email: "Someone@Demo.com" }), true);
  assert.equal(isDemoIdentity({ isDemo: true, email: "x@fitdog.com" }), true);
  assert.equal(isDemoIdentity({ email: "lonnie@fitdog.com" }), false);

  process.env.NODE_ENV = "test";
  delete process.env.VERCEL_ENV;
  delete process.env.RUFFOPS_DEMO_PASSWORD;
  const localAttempt = "local-only-demo-secret";
  assert.equal(DEMO_ACCOUNTS.length, 9, "nine demo accounts are covered");
  for (const account of DEMO_ACCOUNTS) {
    const denied = await verifyAdminCredentials(account.email, localAttempt);
    assert.equal(denied.ok, false, `${account.email} rejected when demo mode is disabled`);
  }

  // Production cannot authenticate as a demo user via a disabled flag alone,
  // and an enabled flag is not enough either.
  const disabledFlags = [undefined, "", "disabled", "false", "0", "off", "no", "true", "1", "yes"] as const;
  for (const flag of disabledFlags) {
    if (flag === undefined) delete process.env.RUFFOPS_DEMO_MODE;
    else process.env.RUFFOPS_DEMO_MODE = flag;
    for (const [nodeEnv, vercelEnv] of [
      ["production", "production"],
      ["production", undefined],
      ["development", "production"]
    ] as const) {
      process.env.NODE_ENV = nodeEnv;
      if (vercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = vercelEnv;
      assert.equal(isProductionRuntime(), true, `${nodeEnv}/${vercelEnv ?? "unset"} is production`);
      assert.equal(isDemoModeEnabled(), false, "production ignores the demo flag");
      process.env.RUFFOPS_DEMO_PASSWORD = localAttempt;
      for (const account of DEMO_ACCOUNTS) {
        const result = await verifyAdminCredentials(account.email, localAttempt);
        assert.equal(
          result.ok,
          false,
          `production rejects ${account.email} when RUFFOPS_DEMO_MODE=${JSON.stringify(flag)}`
        );
        assert.equal(result.source, "demo");
      }
    }
  }

  process.env.NODE_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.RUFFOPS_DEMO_MODE = "enabled";
  process.env.RUFFOPS_DEMO_PASSWORD = localAttempt;
  for (const account of DEMO_ACCOUNTS) {
    const enabledInProduction = await verifyAdminCredentials(account.email, localAttempt);
    assert.equal(enabledInProduction.ok, false, "enabled flag alone cannot authenticate a demo user in production");
  }

  // Cloudflare production has no Vercel env vars. ENVIRONMENT=production must fail closed
  // even when NODE_ENV is not production.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("VERCEL_")) delete process.env[key];
  }
  delete process.env.NODE_ENV;
  process.env.ENVIRONMENT = "production";
  process.env.RUFFOPS_DEMO_MODE = "enabled";
  process.env.RUFFOPS_DEMO_PASSWORD = localAttempt;
  process.env.ADMIN_PASSWORD = "synthetic-emergency-admin-password";
  assert.equal(isProductionRuntime(), true, "Cloudflare ENVIRONMENT=production is production without Vercel vars");
  assert.equal(isDemoModeEnabled(), false);
  for (const account of DEMO_ACCOUNTS) {
    const cloudflareDemo = await verifyAdminCredentials(account.email, localAttempt);
    assert.equal(cloudflareDemo.ok, false, `${account.email} cannot sign in on Cloudflare production`);
    const emergencyBypass = await verifyAdminCredentials(account.email, "synthetic-emergency-admin-password");
    assert.equal(emergencyBypass.ok, false, `${account.email} cannot use the emergency env password on Cloudflare`);
  }
  process.env.ENVIRONMENT = "preview";
  process.env.NODE_ENV = "production";
  assert.equal(isProductionRuntime(), false, "Cloudflare preview is not production even when NODE_ENV is production");
  delete process.env.ENVIRONMENT;
  process.env.ADMIN_PASSWORD = "test-only-admin-password";

  const savedSessionSecret = process.env.ADMIN_SESSION_SECRET;
  delete process.env.ADMIN_SESSION_SECRET;
  assert.equal(getSessionSecret(), null, "missing signing secret does not fall back to a public value");
  assert.throws(
    () => createAdminSessionToken({ email: "synthetic-staff@example.invalid", role: "manager_admin" }),
    /ADMIN_SESSION_SECRET is required/
  );
  assert.equal(verifyAdminSessionToken("not-a-session"), null, "validation fails closed without a signing secret");
  assert.equal(await verifyAdminSessionTokenEdge("not-a-session"), null);
  process.env.ADMIN_SESSION_SECRET = savedSessionSecret;

  process.env.NODE_ENV = "test";
  delete process.env.VERCEL_ENV;
  delete process.env.RUFFOPS_DEMO_MODE;
  delete process.env.RUFFOPS_DEMO_PASSWORD;

  const demoToken = createAdminSessionToken({ email: DEMO_EMAIL, role: "owner_admin", isDemo: true, demoRole: "owner_admin" });
  const forgedDemoFlagToken = createAdminSessionToken({ email: "investor@demo.com", role: "owner_admin" });
  assert.equal(verifyAdminSessionToken(demoToken), null, "existing demo session rejected when demo disabled (node)");
  assert.equal(await verifyAdminSessionTokenEdge(demoToken), null, "existing demo session rejected when demo disabled (edge)");
  assert.equal(verifyAdminSessionToken(forgedDemoFlagToken), null, "@demo.com session rejected even without isDemo flag");

  const realToken = createAdminSessionToken({ email: "manager@fitdog.com", role: "manager_admin", adminUserId: "u-1" });
  assert.ok(verifyAdminSessionToken(realToken), "regular sessions unaffected");
  assert.ok(await verifyAdminSessionTokenEdge(realToken), "regular sessions unaffected (edge)");

  process.env.NODE_ENV = "test";
  delete process.env.VERCEL_ENV;
  process.env.RUFFOPS_DEMO_MODE = "enabled";
  delete process.env.RUFFOPS_DEMO_PASSWORD;
  const missingSecret = await verifyAdminCredentials(DEMO_EMAIL, localAttempt);
  assert.equal(missingSecret.ok, false, "demo login has no password built into the repo");
  process.env.RUFFOPS_DEMO_PASSWORD = localAttempt;
  const demoLoginEnabled = await verifyAdminCredentials(DEMO_EMAIL, localAttempt);
  assert.equal(demoLoginEnabled.ok, true, "demo login works only outside production when explicitly enabled");
  assert.equal(demoLoginEnabled.isDemo, true);
  const wrongSecret = await verifyAdminCredentials(DEMO_EMAIL, "different-secret");
  assert.equal(wrongSecret.ok, false, "a different password does not open the local sandbox");
  delete process.env.RUFFOPS_DEMO_PASSWORD;
  assert.ok(verifyAdminSessionToken(demoToken), "demo session valid when enabled");

  assert.equal(isDemoRequestAllowed("GET", "/api/live-board"), true);
  assert.equal(isDemoRequestAllowed("POST", "/api/demo/push"), true);
  assert.equal(isDemoRequestAllowed("POST", "/api/admin/users"), false, "demo cannot write outside /api/demo");
  assert.equal(isDemoRequestAllowed("GET", "/api/admin/users"), false, "demo cannot read staff directory");
  assert.equal(isDemoRequestAllowed("GET", "/api/admin/users/abc"), false);
  assert.equal(isDemoRequestAllowed("GET", "/api/admin/usersettings"), true, "prefix match is path-segment exact");
  assert.equal(isDemoRequestAllowed("GET", "/api/ruffly/conversations"), false);
  assert.equal(isDemoRequestAllowed("GET", "/api/ruffly/public/widget"), true);

  assert.ok(getAdminSessionFromRequest(request("/api/live-board", demoToken)), "demo can read public-safe data");
  assert.equal(getAdminSessionFromRequest(request("/api/admin/users", demoToken)), null);
  assert.equal(getAdminSessionFromRequest(request("/api/admin/settings", demoToken, "PATCH")), null);
  assert.ok(getUnfilteredAdminSessionFromRequest(request("/api/admin/settings", demoToken, "PATCH")), "unfiltered helper still sees demo");
  delete process.env.RUFFOPS_DEMO_MODE;
  assert.equal(getAdminSessionFromRequest(request("/api/live-board", demoToken)), null, "demo session dead once disabled");
  process.env.NODE_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.RUFFOPS_DEMO_MODE = "enabled";
  assert.equal(
    getAdminSessionFromRequest(request("/api/live-board", demoToken)),
    null,
    "production rejects a demo session even when the flag is enabled"
  );
  process.env.NODE_ENV = "test";
  delete process.env.VERCEL_ENV;
  delete process.env.RUFFOPS_DEMO_MODE;
  restoreRuntime();

  // --- mustChangePassword is enforced server-side for API calls.
  const tempPasswordToken = createAdminSessionToken({
    email: "new.hire@fitdog.com",
    role: "manager_admin",
    adminUserId: "u-2",
    mustChangePassword: true
  });
  for (const path of ["/api/admin/change-own-password", "/api/admin/session", "/api/admin/logout"]) {
    assert.ok(getAdminSessionFromRequest(request(path, tempPasswordToken, "POST")), `${path} allowed before password change`);
  }
  for (const path of ["/api/admin/users", "/api/admin/settings", "/api/admin/impersonate", "/api/admin/change-own-password/x"]) {
    assert.equal(getAdminSessionFromRequest(request(path, tempPasswordToken)), null, `${path} blocked until password change`);
  }
  assert.ok(getAdminSessionFromRequest(request("/api/admin/users", realToken)), "normal sessions pass the filter");

  // --- x-admin-password header no longer authenticates.
  const headerOnly = request("/api/admin/users", null, "GET", { "x-admin-password": process.env.ADMIN_PASSWORD! });
  assert.equal(isAdminRequest(headerOnly), false, "x-admin-password header is not an auth mechanism");
  assert.equal(getEffectiveAdminRole(headerOnly), null);
  const headerRole = request("/api/admin/users", realToken, "GET", { "x-admin-role": "owner_admin" });
  assert.equal(getEffectiveAdminRole(headerRole), "manager_admin", "role comes only from the signed session");

  // --- Missing legacy role is never treated as full admin.
  assert.equal(canManageAdminUsers(null, undefined), false);
  assert.equal(canManageAdminUsers(null, null), false);
  assert.equal(canChangeAdminUserPassword(null, undefined, "target"), false);
  assert.equal(canChangeAdminUserPassword(null, undefined, "self", "self"), true, "self-service password change kept");
  assert.equal(canManageAdminUsers(null, "owner_admin"), true);
  assert.equal(canManageAdminUsers(null, "manager_admin"), true);

  // --- Role assignment: actors may only grant roles they could create.
  const management = accessFromLegacyRole("m-1", "m@fitdog.com", "assistant_manager");
  const admin = accessFromLegacyRole("a-1", "a@fitdog.com", "manager_admin");
  const owner = accessFromLegacyRole("o-1", "o@fitdog.com", "owner_admin");
  assert.equal(canCreateAdminUsers(management, "assistant_manager"), true);
  assert.equal(roleAssignmentError(management, "assistant_manager", ["groomer"]), null);
  assert.ok(roleAssignmentError(management, "assistant_manager", ["admin"]), "management cannot grant admin");
  assert.ok(roleAssignmentError(management, "assistant_manager", ["super_admin"]), "management cannot grant super_admin");
  assert.ok(roleAssignmentError(admin, "manager_admin", ["super_admin"]), "admin cannot grant super_admin");
  assert.equal(roleAssignmentError(admin, "manager_admin", ["management", "groomer"]), null);
  assert.equal(roleAssignmentError(owner, "owner_admin", ["super_admin"]), null);
  assert.equal(roleAssignmentError(management, "assistant_manager", ["not_a_role"]), "Unknown role.");
  assert.equal(roleAssignmentError(management, "assistant_manager", [42]), "Unknown role.");
  assert.equal(
    roleAssignmentError(management, "assistant_manager", ["admin", "groomer"], ["admin"]),
    null,
    "roles the target already holds can be kept when editing other fields"
  );

  // --- Lobby content + global settings gates mirror the admin tab audiences.
  assert.equal(canManageLobbyContent(owner, "owner_admin"), true);
  assert.equal(canManageLobbyContent(admin, "manager_admin"), true);
  assert.equal(canManageLobbyContent(management, "assistant_manager"), true, "management keeps lobby editing");
  const marketing = accessFromLegacyRole("mk-1", "mk@fitdog.com", "marketing");
  const groomer = accessFromLegacyRole("g-1", "g@fitdog.com", "groomer");
  if (marketing.roles.includes("marketing")) {
    assert.equal(canManageLobbyContent(marketing, "marketing"), true, "marketing keeps lobby editing");
  }
  assert.equal(canManageLobbyContent(groomer, "groomer"), false, "groomers cannot edit lobby content");
  assert.equal(canManageLobbyContent(null, undefined), false);

  assert.equal(canEditGlobalAdminSettings(owner, "owner_admin"), true);
  assert.equal(canEditGlobalAdminSettings(admin, "manager_admin"), true);
  assert.equal(canEditGlobalAdminSettings(groomer, "groomer"), false);
  assert.equal(canEditGlobalAdminSettings(null, undefined), false);

  const demoBoard = readFileSync("app/api/demo/board/route.ts", "utf8");
  assert.match(demoBoard, /isDemoModeEnabled\(\)/);
  assert.doesNotMatch(demoBoard, /export async function GET\(\) \{\n  try/s);

  console.log("security auth gate tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
