import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { hasAdminPermission, type AdminPermission } from "@/lib/admin-permissions";

/**
 * Server-side administrator access control.
 *
 * Every protected page must validate the
 * current session and administrator role.
 */
export async function requireAdmin() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session || session.user.banned) {
    redirect("/admin/login");
  }

  const roles = String(session.user.role ?? "")
    .split(",")
    .map((role) => role.trim());

  if (!roles.includes("admin")) {
    redirect("/");
  }

  return session;
}

export async function requirePermission(permission: AdminPermission) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.banned) redirect("/admin/login");
  if (!hasAdminPermission(session.user.role, permission)) {
    if (permission === "dashboard.view" && hasAdminPermission(session.user.role, "crm.read"))
      redirect("/admin/customers");
    if (permission === "dashboard.view" && hasAdminPermission(session.user.role, "orders.read"))
      redirect("/admin/orders");
    if (permission === "dashboard.view" && hasAdminPermission(session.user.role, "products.manage"))
      redirect("/admin/products");
    if (permission === "dashboard.view" && hasAdminPermission(session.user.role, "analytics.view"))
      redirect("/admin/analytics");
    redirect("/");
  }
  return session;
}
