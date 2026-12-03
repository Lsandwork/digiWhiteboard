import type { AdminTab } from "@/lib/admin/types";

/**
 * Phone bottom-nav primary destinations (More is rendered separately).
 * Photos stay available via sidebar / More — not as a primary bottom tab.
 */
export type MobilePrimaryNavItem = {
  id: "home" | "floor" | "brecken" | "board";
  label: string;
  /** Candidate Digi tabs — first visible wins */
  tabs: AdminTab[];
};

export const MOBILE_PRIMARY_NAV: MobilePrimaryNavItem[] = [
  {
    id: "home",
    label: "Home",
    tabs: [
      "my_shift",
      "ops_command_center",
      "front_desk_command",
      "yard_command",
      "overview",
      "checklist",
      "handler_shift_entry",
      "notifications"
    ]
  },
  {
    id: "floor",
    label: "Floor",
    tabs: ["crossover_communication", "active_issues", "owner_follow_up"]
  },
  {
    id: "brecken",
    label: "Brecken AI",
    tabs: ["brecken"]
  },
  {
    id: "board",
    label: "Board",
    tabs: ["push_notices", "yard_push_notices", "walks_board", "whiteboard_preview", "grooming_push"]
  }
];

export function resolveMobilePrimaryTab(
  item: MobilePrimaryNavItem,
  visibleTabs: AdminTab[]
): AdminTab | null {
  for (const tab of item.tabs) {
    if (visibleTabs.includes(tab)) return tab;
  }
  return null;
}

export function isMobilePrimaryActive(item: MobilePrimaryNavItem, activeTab: AdminTab): boolean {
  return item.tabs.includes(activeTab);
}

export function visibleMobilePrimaryItems(visibleTabs: AdminTab[]): MobilePrimaryNavItem[] {
  return MOBILE_PRIMARY_NAV.filter((item) => resolveMobilePrimaryTab(item, visibleTabs));
}
