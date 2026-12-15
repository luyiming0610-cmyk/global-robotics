export const adminRoles = [
  "admin",
  "sales",
  "sales_manager",
  "product_manager",
  "operations",
  "finance",
  "analyst",
  "user",
] as const;
export type AdminRole = (typeof adminRoles)[number];
export type AdminPermission =
  | "dashboard.view"
  | "products.manage"
  | "products.demand"
  | "crm.read"
  | "crm.write"
  | "crm.manage"
  | "inquiries.manage"
  | "sales.manage"
  | "orders.read"
  | "orders.fulfill"
  | "analytics.view"
  | "analytics.export"
  | "analytics.forecast"
  | "analytics.financial.view"
  | "marketing.manage"
  | "users.manage";

// Access is fail-closed until every query and mutation enforces ownership.
const permissions: Record<Exclude<AdminRole, "admin">, readonly AdminPermission[]> = {
  sales: [
    "dashboard.view",
    "crm.read",
    "crm.write",
    "inquiries.manage",
    "sales.manage",
    "orders.read",
    "orders.fulfill",
  ],
  sales_manager: [
    "dashboard.view",
    "crm.read",
    "crm.write",
    "inquiries.manage",
    "sales.manage",
    "orders.read",
    "orders.fulfill",
    "analytics.view",
    "analytics.export",
    "analytics.forecast",
    "analytics.financial.view",
  ],
  product_manager: ["dashboard.view", "products.manage", "products.demand"],
  operations: ["dashboard.view", "orders.read", "orders.fulfill"],
  finance: [
    "dashboard.view",
    "analytics.view",
    "analytics.export",
    "analytics.forecast",
    "analytics.financial.view",
  ],
  analyst: ["dashboard.view", "analytics.view", "analytics.export", "analytics.forecast"],
  user: [],
};

export function hasAdminPermission(
  role: string | null | undefined,
  permission: AdminPermission,
): boolean {
  const roles = String(role ?? "")
    .split(",")
    .map((value) => value.trim());
  return (
    roles.includes("admin") ||
    roles.some(
      (value) =>
        Object.hasOwn(permissions, value) &&
        permissions[value as Exclude<AdminRole, "admin">].includes(permission),
    )
  );
}
