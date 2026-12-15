import { requirePermission } from "@/lib/require-admin";

export type AnalyticsPermission =
  | "analytics.view"
  | "analytics.export"
  | "analytics.forecast"
  | "analytics.financial.view";

// All permissions currently require the existing administrator role. Future scope must be
// enforced in queries after a trustworthy ownership model exists.
export async function requireAnalytics(permission: AnalyticsPermission) {
  return requirePermission(permission);
}
