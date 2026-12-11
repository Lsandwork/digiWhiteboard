const PORTAL = "https://fitdog.ruffops.com";

export function adminDeepLink(tab: string, extra?: Record<string, string>): string {
  const params = new URLSearchParams({ board: "staff", tab });
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value) params.set(key, value);
    }
  }
  return `/admin?${params.toString()}`;
}

export function absoluteAdminDeepLink(tab: string, extra?: Record<string, string>): string {
  return `${PORTAL}${adminDeepLink(tab, extra)}`;
}