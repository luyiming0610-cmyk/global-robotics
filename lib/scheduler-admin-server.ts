import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { isSchedulerAdmin, type QueryPort } from "@/lib/scheduler-admin.mjs";

type RawClient = { $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> };
// All SQL text is defined in the server-only scheduler admin module. User
// input is passed as bound parameters, never interpolated into SQL text.
export function schedulerQueryPort(client: RawClient = prisma): QueryPort {
  return {
    async query(sql, args) {
      return { rows: await client.$queryRawUnsafe<unknown[]>(sql, ...args) };
    },
  };
}
export async function requireSchedulerAdmin() {
  const session = await requirePermission("users.manage");
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, banned: true },
  });
  if (
    !isSchedulerAdmin(user) ||
    ("impersonatedBy" in session.session && session.session.impersonatedBy)
  )
    redirect("/");
  return session;
}
