/** Mobile Brecken section order — desktop keeps separate tab rows. */
export const BRECKEN_MOBILE_PRIMARY = [
  { id: "scan", label: "Assess" },
  { id: "history", label: "History" },
  { id: "profile", label: "Profile" },
  { id: "overview", label: "Overview" }
] as const;

export const BRECKEN_MOBILE_MORE = [
  { id: "compare", label: "Compare" },
  { id: "analytics", label: "Analytics" },
  { id: "command", label: "Command Center" },
  { id: "status", label: "Knowledge" }
] as const;

export type BreckenMobilePrimaryId = (typeof BRECKEN_MOBILE_PRIMARY)[number]["id"];
export type BreckenMobileMoreId = (typeof BRECKEN_MOBILE_MORE)[number]["id"];