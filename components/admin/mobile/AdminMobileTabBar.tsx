"use client";

import type { AdminTab } from "@/lib/admin/types";
import {
  isMobilePrimaryActive,
  MOBILE_PRIMARY_NAV,
  resolveMobilePrimaryTab,
  type MobilePrimaryNavItem
} from "@/lib/admin/mobile-primary-nav";
import { Brain, ClipboardList, Home, LayoutGrid, MoreHorizontal, type LucideIcon } from "lucide-react";

const ICONS: Record<MobilePrimaryNavItem["id"], LucideIcon> = {
  home: Home,
  floor: ClipboardList,
  brecken: Brain,
  board: LayoutGrid
};

type Props = {
  activeTab: AdminTab;
  visibleTabs: AdminTab[];
  onTabChange: (tab: AdminTab) => void;
  onOpenMore: () => void;
};

export function AdminMobileTabBar({ activeTab, visibleTabs, onTabChange, onOpenMore }: Props) {
  const items = MOBILE_PRIMARY_NAV.map((def) => ({
    ...def,
    target: resolveMobilePrimaryTab(def, visibleTabs)
  })).filter((item) => item.target);

  const moreActive = !items.some((item) => isMobilePrimaryActive(item, activeTab));

  return (
    <nav className="admin-mobile-tabbar" aria-label="Primary">
      {items.map((item) => {
        const Icon = ICONS[item.id];
        const active = isMobilePrimaryActive(item, activeTab);
        const brecken = item.id === "brecken";
        return (
          <button
            key={item.id}
            type="button"
            className={[
              "admin-mobile-tabbar__item",
              active ? " is-active" : "",
              brecken ? " admin-mobile-tabbar__item--brecken" : ""
            ].join("")}
            aria-current={active ? "page" : undefined}
            onClick={() => item.target && onTabChange(item.target)}
          >
            <Icon size={22} strokeWidth={active ? 2.4 : 2} aria-hidden />
            <span>{item.label}</span>
          </button>
        );
      })}
      <button
        type="button"
        className={`admin-mobile-tabbar__item${moreActive ? " is-active" : ""}`}
        aria-current={moreActive ? "page" : undefined}
        onClick={onOpenMore}
      >
        <MoreHorizontal size={22} strokeWidth={moreActive ? 2.4 : 2} aria-hidden />
        <span>More</span>
      </button>
    </nav>
  );
}
