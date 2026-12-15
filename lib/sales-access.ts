import type { Prisma } from "@/generated/prisma/client";
import { hasAdminPermission, type AdminPermission } from "@/lib/admin-permissions";
import { companyScope } from "@/lib/company-scope";

type Reference =
  | { inquiryId: string; revisionId?: never }
  | { revisionId: string; inquiryId?: never };

// Shared advisory lock serializes ownership/team and role changes with mutations.
export async function assertSalesAccess(
  tx: Prisma.TransactionClient,
  actorId: string,
  reference: Reference,
  approvalRole?: "REQUESTER" | "REVIEWER",
  permission: AdminPermission = "sales.manage",
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { id: true, role: true, banned: true, quotationApprovalRole: true },
  });
  if (
    !actor ||
    actor.banned ||
    !hasAdminPermission(actor.role, permission) ||
    (approvalRole && actor.quotationApprovalRole !== approvalRole)
  )
    throw new Error("SALES_ACCESS_DENIED");
  const inquiry = await tx.inquiry.findFirst({
    where: {
      company: { is: companyScope(actor) },
      ...(reference.inquiryId
        ? { id: reference.inquiryId }
        : { quotation: { is: { revisions: { some: { id: reference.revisionId } } } } }),
    },
    select: { id: true },
  });
  if (!inquiry) throw new Error("SALES_ACCESS_DENIED");
  return actor;
}
