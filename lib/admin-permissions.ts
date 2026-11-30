export const adminRoles = ["admin", "sales", "sales_manager", "product_manager", "operations", "finance", "analyst", "user"] as const;
export type AdminRole = typeof adminRoles[number];
export type AdminPermission = "dashboard.view" | "products.manage" | "crm.manage" | "sales.manage" | "analytics.view" | "analytics.export" | "analytics.forecast" | "analytics.financial.view" | "users.manage";

const analytics: AdminPermission[] = ["analytics.view", "analytics.export", "analytics.forecast", "analytics.financial.view"];
const permissions: Record<Exclude<AdminRole, "admin">, readonly AdminPermission[]> = {
  sales: ["dashboard.view", "crm.manage", "sales.manage"],
  sales_manager: ["dashboard.view", "crm.manage", "sales.manage", ...analytics],
  product_manager: ["products.manage"],
  operations: ["dashboard.view", "crm.manage", "sales.manage"],
  finance: [...analytics],
  analyst: [...analytics],
  user: [],
};

export function hasAdminPermission(role: string | null | undefined, permission: AdminPermission): boolean {
  const roles = String(role ?? "").split(",").map(value => value.trim());
  return roles.includes("admin") || roles.some(value => Object.hasOwn(permissions, value) && permissions[value as Exclude<AdminRole, "admin">].includes(permission));
}
