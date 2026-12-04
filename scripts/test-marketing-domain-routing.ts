import assert from "node:assert/strict";
import {
  MARKETING_HOSTNAME,
  MARKETING_LOGIN_REDIRECT_PATH,
  isMarketingDashboardHostname,
  normalizeHostname,
  shouldForceMarketingAdminBoard,
  shouldRedirectMarketingRootToLogin
} from "../lib/marketing-domain";
import { isAdminDashboardPath } from "../lib/admin/admin-paths";
import {
  isRuffopsMarketingHostname,
  rewriteRuffopsMarketingPath
} from "../lib/ruffops-site-domain";

assert.equal(normalizeHostname("Marketing.RuffOps.com:443"), MARKETING_HOSTNAME);
assert.equal(isMarketingDashboardHostname("marketing.ruffops.com"), true);
assert.equal(isMarketingDashboardHostname("www.marketing.ruffops.com"), true);
assert.equal(isMarketingDashboardHostname("staff.ruffops.com"), false);
assert.equal(isMarketingDashboardHostname("ruffops.com"), false);

assert.equal(shouldRedirectMarketingRootToLogin("marketing.ruffops.com", "/"), true);
assert.equal(shouldRedirectMarketingRootToLogin("marketing.ruffops.com", "/admin/login"), false);
assert.equal(shouldRedirectMarketingRootToLogin("staff.ruffops.com", "/"), false);
assert.match(MARKETING_LOGIN_REDIRECT_PATH, /board%3Dmarketing|board=marketing/);

assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin", null), true);
assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin", ""), true);
assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin", "staff"), false);
assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin", "lobby"), false);
assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin/login", null), false);
assert.equal(shouldForceMarketingAdminBoard("staff.ruffops.com", "/admin", null), false);
assert.equal(shouldForceMarketingAdminBoard("marketing.ruffops.com", "/admin/automatic-blog", null), false);

assert.equal(isAdminDashboardPath("/admin"), true);
assert.equal(isAdminDashboardPath("/admin/automatic-blog"), false);

// marketing.ruffops.com must never be classified as the public company site.
assert.equal(isRuffopsMarketingHostname("marketing.ruffops.com"), false);
assert.equal(rewriteRuffopsMarketingPath("marketing.ruffops.com", "/"), null);
assert.equal(rewriteRuffopsMarketingPath("marketing.ruffops.com", "/pricing"), null);
assert.equal(rewriteRuffopsMarketingPath("ruffops.com", "/"), "/ruffops-site");

console.log("marketing domain routing tests passed");