import type { ReactNode } from "react";
import { Suspense } from "react";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { privateRobots } from "@/lib/site-seo";
import { hasAdminPermission } from "@/lib/admin-permissions";
import AdminShell from "@/components/admin/AdminShell";

export const metadata = { robots: privateRobots };
async function Shell({ children }: { children: ReactNode }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (
    !session ||
    session.user.banned ||
    !(
      [
        "dashboard.view",
        "products.manage",
        "analytics.view",
        "users.manage",
        "crm.read",
        "orders.read",
      ] as const
    ).some((permission) => hasAdminPermission(session.user.role, permission))
  )
    return <>{children}</>;
  return (
    <AdminShell role={session.user.role ?? ""} userId={session.user.id}>
      {children}
    </AdminShell>
  );
}
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
