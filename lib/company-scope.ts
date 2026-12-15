import type { Prisma } from "@/generated/prisma/client";
import { hasAdminPermission } from "@/lib/admin-permissions";

// The scope is expressed in the database query, so team changes take effect on the next query.
export function companyScope(user: { id: string; role?: string | null }): Prisma.CompanyWhereInput {
  if (hasAdminPermission(user.role, "crm.manage")) return {};
  const roles = String(user.role ?? "")
    .split(",")
    .map((x) => x.trim());
  if (roles.includes("sales_manager"))
    return {
      OR: [
        { ownerId: user.id },
        {
          owner: {
            is: {
              OR: [{ banned: false }, { banned: null }],
              role: "sales",
              teamMemberships: { some: { managerId: user.id } },
            },
          },
        },
      ],
    };
  if (roles.includes("sales")) return { ownerId: user.id };
  if (roles.includes("product_manager"))
    return { accessGrants: { some: { userId: user.id, purpose: "PRODUCT_DEMAND" } } };
  if (roles.includes("operations"))
    return { accessGrants: { some: { userId: user.id, purpose: "OPERATIONS" } } };
  if (roles.includes("finance"))
    return { accessGrants: { some: { userId: user.id, purpose: "FINANCE" } } };
  if (roles.includes("analyst"))
    return { accessGrants: { some: { userId: user.id, purpose: "ANALYST" } } };
  // Unknown roles can never match a company.
  return { id: { in: [] } };
}
