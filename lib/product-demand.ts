import { prisma } from "@/lib/prisma";
import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";

type Viewer = { id: string; role?: string | null };
export async function getProductDemand(viewer: Viewer) {
  if (!hasAdminPermission(viewer.role, "products.demand")) throw new Error("Not authorized.");
  return prisma.inquiryItem.groupBy({
    by: ["productId", "modelSnapshot", "productNameSnapshot"],
    where: { inquiry: { company: { is: companyScope(viewer) } } },
    _sum: { quantity: true },
    _count: { _all: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: 50,
  });
}

export async function getProductDemandTotal(viewer: Viewer) {
  if (!hasAdminPermission(viewer.role, "products.demand")) throw new Error("Not authorized.");
  const totals = await prisma.inquiryItem.aggregate({
    where: { inquiry: { company: { is: companyScope(viewer) } } },
    _sum: { quantity: true },
  });
  return totals._sum.quantity ?? 0;
}
