import assert from "node:assert/strict";
import {
  CANONICAL_PRODUCTION_SITE_URL,
  STAFF_PORTAL_ALIAS_SITE_URL,
  getPublicSiteUrl,
  resolvePublicSiteUrl
} from "../lib/site-url";
import { SITE, SECONDARY_CTA } from "../lib/ruffops-site/config";
import { DEFAULT_CARD_STUDIO_SETTINGS } from "../lib/card-studio/settings";
import { rufflyReviewPath } from "../lib/ruffly/public-url";
import { buildStaffTvCastUrl } from "../lib/lobby/tv-cast";

const previousSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
const previousVercelUrl = process.env.VERCEL_URL;
const previousRufflyPublic = process.env.RUFFLY_PUBLIC_URL;

function clearSiteEnv() {
  delete process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.VERCEL_URL;
}

try {
  assert.equal(CANONICAL_PRODUCTION_SITE_URL, "https://fitdog.ruffops.com");
  assert.equal(STAFF_PORTAL_ALIAS_SITE_URL, "https://staff.ruffops.com");

  clearSiteEnv();
  assert.equal(getPublicSiteUrl(), "https://fitdog.ruffops.com");

  process.env.NEXT_PUBLIC_SITE_URL = "https://fitdog.ruffops.com";
  assert.equal(getPublicSiteUrl(), "https://fitdog.ruffops.com");

  process.env.NEXT_PUBLIC_SITE_URL = "https://staff.ruffops.com";
  assert.equal(getPublicSiteUrl(), "https://staff.ruffops.com");

  clearSiteEnv();
  assert.equal(
    resolvePublicSiteUrl("https://fitdog-gingr-status-board.vercel.app"),
    "https://fitdog.ruffops.com"
  );

  assert.equal(SITE.loginHref, "https://fitdog.ruffops.com/admin/login");
  assert.equal(SITE.clientLoginHref, "https://fitdog.ruffops.com/admin/login");
  assert.equal(SECONDARY_CTA.href, "https://fitdog.ruffops.com/admin/login");

  assert.equal(DEFAULT_CARD_STUDIO_SETTINGS.verificationBaseUrl, "https://fitdog.ruffops.com");

  delete process.env.RUFFLY_PUBLIC_URL;
  assert.equal(rufflyReviewPath("tok"), "https://staff.ruffops.com/ruffly/review/tok");

  clearSiteEnv();
  const castUrl = buildStaffTvCastUrl("https://fitdog-gingr-status-board.vercel.app/", "secret");
  assert.match(castUrl, /^https:\/\/fitdog\.ruffops\.com\//);
} finally {
  if (previousSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = previousSiteUrl;
  if (previousVercelUrl === undefined) delete process.env.VERCEL_URL;
  else process.env.VERCEL_URL = previousVercelUrl;
  if (previousRufflyPublic === undefined) delete process.env.RUFFLY_PUBLIC_URL;
  else process.env.RUFFLY_PUBLIC_URL = previousRufflyPublic;
}

console.log("canonical site url tests passed");