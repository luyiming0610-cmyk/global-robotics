import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { requirePermission } from "@/lib/require-admin";
import { adminRoles } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";
import {
  changeUserRole,
  createUser,
  setUserDisabled,
  updateTeamMember,
  saveSalesTeam,
} from "./actions";

const roleLabel = (role: string) =>
  role
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
const field = "rounded border border-slate-300 bg-white px-3 py-2 text-sm";
async function UsersContent() {
  const session = await requirePermission("users.manage");
  const [users, audit, teams, memberships] = await Promise.all([
    prisma.user.findMany({
      orderBy: { email: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        quotationApprovalRole: true,
        banned: true,
      },
    }),
    prisma.adminRoleAudit.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.salesTeam.findMany({ orderBy: { name: "asc" } }),
    prisma.salesTeamMember.findMany({
      include: { manager: { select: { name: true } }, member: { select: { name: true } } },
      orderBy: [{ managerId: "asc" }, { memberId: "asc" }],
    }),
  ]);
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold text-slate-900">
        <AdminUiText k={"Users & Roles"} />
      </h1>
      <form
        action={createUser}
        className="mt-6 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5"
      >
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Name"} />
          <input className={field} name="name" required maxLength={120} />
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Email"} />
          <input className={field} name="email" type="email" required maxLength={254} />
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Password"} />
          <input
            className={field}
            name="password"
            type="password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Role"} />
          <select className={field} name="role" defaultValue="user">
            {adminRoles.map((role) => (
              <FinalUiOption key={role} value={role} labelText={roleLabel(role)} />
            ))}
          </select>
        </label>
        <button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
          <AdminUiText k={"Create user"} />
        </button>
      </form>
      <div className="mt-6 space-y-3">
        {users.map((user) => (
          <div
            key={user.id}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <form action={changeUserRole} className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
              <input type="hidden" name="userId" value={user.id} />
              <div className="min-w-48 flex-1">
                <div className="font-semibold">{user.name}</div>
                <div className="break-all text-sm text-slate-600">
                  {user.email}
                  {user.banned ? " (disabled)" : ""}
                </div>
              </div>
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Role"} />
                <select
                  className={field}
                  name="role"
                  defaultValue={
                    adminRoles.includes(user.role as (typeof adminRoles)[number])
                      ? user.role!
                      : "user"
                  }
                  disabled={user.id === session.user.id}
                >
                  {adminRoles.map((role) => (
                    <FinalUiOption key={role} value={role} labelText={roleLabel(role)} />
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Quotation approval"} />
                <select
                  className={field}
                  name="approval"
                  defaultValue={user.quotationApprovalRole ?? ""}
                  disabled={user.id === session.user.id}
                >
                  <FinalUiOption value="" labelText={"None"} />
                  <FinalUiOption value="REQUESTER" labelText={"Requester"} />
                  <FinalUiOption value="REVIEWER" labelText={"Reviewer"} />
                </select>
              </label>
              {user.id !== session.user.id && (
                <button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
                  <AdminUiText k={"Save"} />
                </button>
              )}
            </form>
            {user.id !== session.user.id && (
              <form action={setUserDisabled}>
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="operation" value={user.banned ? "restore" : "disable"} />
                <button className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">
                  {user.banned ? <FinalUiText k={"Restore"} /> : <FinalUiText k={"Disable"} />}
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
      <section className="mt-8">
        <h2 className="text-xl font-bold">
          <AdminUiText k={"Sales teams"} />
        </h2>
        <form
          action={saveSalesTeam}
          className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4"
        >
          <label className="grid gap-1 text-sm">
            <AdminUiText k={"Team name"} />
            <input name="name" required maxLength={120} className={field} />
          </label>
          <label className="grid gap-1 text-sm">
            <AdminUiText k={"Manager"} />
            <select name="managerId" required className={field}>
              <FinalUiOption value="" labelText={"Select manager"} />
              {users
                .filter((u) => u.role === "sales_manager" && !u.banned)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
          <button className="rounded bg-blue-700 px-4 py-2 text-white">
            <AdminUiText k={"Create team"} />
          </button>
        </form>
        {teams.map((team) => (
          <form
            action={saveSalesTeam}
            key={team.id}
            className="mt-2 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4"
          >
            <input type="hidden" name="teamId" value={team.id} />
            <label className="grid gap-1 text-sm">
              <AdminUiText k={"Team name"} />
              <input
                name="name"
                required
                maxLength={120}
                defaultValue={team.name}
                className={field}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <AdminUiText k={"Manager"} />
              <select name="managerId" required defaultValue={team.managerId} className={field}>
                {users
                  .filter(
                    (u) => u.role === "sales_manager" && (!u.banned || u.id === team.managerId),
                  )
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
            </label>
            <button className="rounded border px-4 py-2">
              <AdminUiText k={"Save team"} />
            </button>
          </form>
        ))}
        <form
          action={updateTeamMember}
          className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4"
        >
          <label className="grid gap-1 text-sm">
            <AdminUiText k={"Manager"} />
            <select required name="managerId" className={field}>
              <FinalUiOption value="" labelText={"Select manager"} />
              {users
                .filter((u) => u.role === "sales_manager" && !u.banned)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <AdminUiText k={"Member"} />
            <select required name="memberId" className={field}>
              <FinalUiOption value="" labelText={"Select member"} />
              {users
                .filter((u) => u.role === "sales" && !u.banned)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            name="operation"
            value="add"
            className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white"
          >
            <AdminUiText k={"Add member"} />
          </button>
        </form>
        <div className="mt-3 space-y-2">
          {memberships.map((row) => (
            <form
              action={updateTeamMember}
              key={row.managerId + ":" + row.memberId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3"
            >
              <span>
                {row.manager.name} / {row.member.name}
              </span>
              <input type="hidden" name="managerId" value={row.managerId} />
              <input type="hidden" name="memberId" value={row.memberId} />
              <button
                name="operation"
                value="remove"
                className="rounded border border-slate-300 px-3 py-2 text-sm"
              >
                <AdminUiText k={"Remove"} />
              </button>
            </form>
          ))}
        </div>
      </section>
      <section className="mt-8">
        <h2 className="text-xl font-bold">
          <AdminUiText k={"Role history"} />
        </h2>
        <div className="mt-3 overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className="p-3">
                  <AdminUiText k={"Time"} />
                </th>
                <th className="p-3">
                  <AdminUiText k={"Actor"} />
                </th>
                <th className="p-3">
                  <AdminUiText k={"User"} />
                </th>
                <th className="p-3">
                  <AdminUiText k={"Change"} />
                </th>
              </tr>
            </thead>
            <tbody>
              {audit.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="p-3 whitespace-nowrap">
                    {row.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC
                  </td>
                  <td className="p-3">{row.actorId}</td>
                  <td className="p-3">{row.targetId}</td>
                  <td className="p-3">
                    {row.oldRole || <FinalUiText k={"Created"} />} ? {row.newRole}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

export default function UsersPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8">
          <AdminUiText k={"Loading users..."} />
        </div>
      }
    >
      <UsersContent />
    </Suspense>
  );
}
