import { Suspense } from "react";
import { requirePermission } from "@/lib/require-admin";
import { adminRoles } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";
import { changeUserRole, createUser, setUserDisabled } from "./actions";

const roleLabel = (role: string) => role.split("_").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
const field = "rounded border border-slate-300 bg-white px-3 py-2 text-sm";
async function UsersContent() {
  const session = await requirePermission("users.manage");
  const [users, audit] = await Promise.all([
    prisma.user.findMany({ orderBy: { email: "asc" }, select: { id: true, name: true, email: true, role: true, quotationApprovalRole: true, banned: true } }),
    prisma.adminRoleAudit.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  return <main className="mx-auto max-w-7xl p-4 sm:p-8"><h1 className="text-3xl font-bold text-slate-900">Users &amp; Roles</h1>
    <form action={createUser} className="mt-6 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5"><label className="grid gap-1 text-sm">Name<input className={field} name="name" required maxLength={120} /></label><label className="grid gap-1 text-sm">Email<input className={field} name="email" type="email" required maxLength={254} /></label><label className="grid gap-1 text-sm">Password<input className={field} name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label><label className="grid gap-1 text-sm">Role<select className={field} name="role" defaultValue="user">{adminRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}</select></label><button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Create user</button></form>
    <div className="mt-6 space-y-3">{users.map(user => <form action={changeUserRole} key={user.id} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"><input type="hidden" name="userId" value={user.id} /><div className="min-w-48 flex-1"><div className="font-semibold">{user.name}</div><div className="break-all text-sm text-slate-600">{user.email}{user.banned ? " (disabled)" : ""}</div></div><label className="grid gap-1 text-sm">Role<select className={field} name="role" defaultValue={adminRoles.includes(user.role as typeof adminRoles[number]) ? user.role! : "user"} disabled={user.id === session.user.id}>{adminRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}</select></label><label className="grid gap-1 text-sm">Quotation approval<select className={field} name="approval" defaultValue={user.quotationApprovalRole ?? ""} disabled={user.id === session.user.id}><option value="">None</option><option value="REQUESTER">Requester</option><option value="REVIEWER">Reviewer</option></select></label>{user.id !== session.user.id && <><button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Save</button><button formAction={setUserDisabled} name="operation" value={user.banned ? "restore" : "disable"} className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">{user.banned ? "Restore" : "Disable"}</button></>}</form>)}</div>
    <section className="mt-8"><h2 className="text-xl font-bold">Role history</h2><div className="mt-3 overflow-x-auto rounded-xl border bg-white"><table className="w-full text-left text-sm"><thead><tr><th className="p-3">Time</th><th className="p-3">Actor</th><th className="p-3">User</th><th className="p-3">Change</th></tr></thead><tbody>{audit.map(row => <tr key={row.id} className="border-t"><td className="p-3 whitespace-nowrap">{row.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC</td><td className="p-3">{row.actorId}</td><td className="p-3">{row.targetId}</td><td className="p-3">{row.oldRole || "Created"} ? {row.newRole}</td></tr>)}</tbody></table></div></section>
  </main>;
}

export default function UsersPage() { return <Suspense fallback={<div className="p-8">Loading users...</div>}><UsersContent /></Suspense>; }
