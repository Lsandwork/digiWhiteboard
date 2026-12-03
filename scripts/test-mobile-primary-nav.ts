import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_TABS } from "../lib/admin/types";
import { accessFromLegacyRole, canAccessAdminTab, type RoleKey } from "../lib/admin/permissions";
import {
  MOBILE_PRIMARY_NAV,
  resolveMobilePrimaryTab,
  visibleMobilePrimaryItems
} from "../lib/admin/mobile-primary-nav";

const root = process.cwd();
const tabBar = readFileSync(join(root, "components/admin/mobile/AdminMobileTabBar.tsx"), "utf8");
const globalsCss = readFileSync(join(root, "app/globals.css"), "utf8");
const workspace = readFileSync(join(root, "components/brecken/BreckenWorkspace.tsx"), "utf8");
const breckenCss = readFileSync(join(root, "components/brecken/brecken.css"), "utf8");
const navGroups = readFileSync(join(root, "lib/admin/nav-groups.ts"), "utf8");

assert.deepEqual(
  MOBILE_PRIMARY_NAV.map((item) => item.id),
  ["home", "floor", "brecken", "board"],
  "mobile primary order must be Home | Floor | Brecken AI | Board (+ More)"
);
assert.equal(
  MOBILE_PRIMARY_NAV.some((item) => item.id === "photos" || item.label === "Photos"),
  false,
  "Photos must not appear in mobile primary bottom nav"
);
assert.match(tabBar, /Brain/);
assert.match(tabBar, /admin-mobile-tabbar__item--brecken/);
assert.equal(tabBar.includes("Camera"), false, "Photos Camera icon must leave the mobile tab bar");
assert.equal(tabBar.includes("bulk_photo_upload"), false);
assert.equal(tabBar.includes("media_library"), false);

assert.match(globalsCss, /\.admin-mobile-tabbar__item--brecken\.is-active/);
assert.match(globalsCss, /#8b5cf6|#7c3aed/);
assert.match(globalsCss, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);

assert.match(workspace, /bk-hero-portrait/);
assert.match(workspace, /brecken-portrait\.png/);
assert.match(workspace, /Analyze/);
assert.match(workspace, /Assess/);
assert.match(workspace, /Compare/);
assert.match(workspace, /Track/);
assert.equal(/\bGuide\b/.test(workspace), false, "hero shortcuts stay at four items without Guide");
assert.equal((workspace.match(/className="bk-hero-nav"/g) || []).length, 1);
assert.equal((workspace.match(/openTab\("scan", true\)/g) || []).length, 2, "Analyze + Assess both open New Assessment");
assert.match(workspace, /Tap to upload photo or video/);
assert.match(workspace, /BRECKEN_MEDIA_LIMIT_LABEL/);
assert.match(workspace, /Take Photo/);
assert.match(workspace, /Record Video/);

assert.match(breckenCss, /\.bk-hero-portrait/);
assert.match(breckenCss, /@media \(max-width: 767px\)/);
assert.match(breckenCss, /@media \(max-width: 389px\)/);
assert.match(breckenCss, /\.bk-upload-art \{ display: none; \}/);
assert.match(breckenCss, /border-color: #9b5cff/);

assert.match(navGroups, /bulk_photo_upload: "Bulk Photo Upload"/);
assert.match(navGroups, /media_library: "Media Library"/);
assert.match(navGroups, /"bulk_photo_upload"/);
assert.match(navGroups, /"media_library"/);

const roles: RoleKey[] = [
  "super_admin",
  "admin",
  "management",
  "front_desk_coordinator",
  "team_leader",
  "groomer",
  "daycare",
  "trainer",
  "driver",
  "hiker",
  "overnight",
  "maintenance",
  "staff",
  "viewer"
];

for (const role of roles) {
  const access = accessFromLegacyRole(`mobile-${role}`, `${role}@example.test`, role);
  const visible = ADMIN_TABS.filter((tab) => canAccessAdminTab(access, tab, role, "staff"));
  assert.equal(visible.includes("brecken"), true, `${role} must have Brecken in visible staff tabs`);
  const items = visibleMobilePrimaryItems(visible);
  assert.equal(
    items.some((item) => item.id === "brecken"),
    true,
    `${role} must see Brecken AI in mobile bottom nav`
  );
  assert.equal(
    items.some((item) => item.label === "Photos"),
    false,
    `${role} must not see Photos in mobile bottom nav`
  );
  assert.ok(items.length <= 4, `${role} primary destinations stay within Home/Floor/Brecken/Board`);
  const labels = items.map((item) => item.label);
  assert.equal(new Set(labels).size, labels.length, `${role} mobile nav must not duplicate labels`);
  assert.equal(resolveMobilePrimaryTab(MOBILE_PRIMARY_NAV[2], visible), "brecken");
}

assert.match(navGroups, /insertBreckenBeforeSupport/);
assert.match(navGroups, /brecken: "Brecken AI"/);

const photoUpload = readFileSync(join(root, "components/admin/photo-upload-queue/UploadZone.tsx"), "utf8");
assert.match(photoUpload, /Photos:/);

const marketingMentions = readFileSync(join(root, "components/admin/LobbySlideshowUploadPanel.tsx"), "utf8");
assert.match(marketingMentions, /Upload Photos & Videos/);

console.log("Mobile primary nav + Brecken redesign checks passed.");
