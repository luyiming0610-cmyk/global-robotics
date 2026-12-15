"use server";

import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/require-admin";
import { adminRoles, type AdminRole } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";

const validRole = (value: string): value is AdminRole =>
  (adminRoles as readonly string[]).includes(value);

export async function changeUserRole(form: FormData) {
  const session = await requirePermission("users.manage");
  const targetId = String(form.get("userId") ?? "");
  const role = String(form.get("role") ?? "");
  const approval = String(form.get("approval") ?? "");
  if (
    !targetId ||
    !validRole(role) ||
    !["", "REQUESTER", "REVIEWER"].includes(approval) ||
    targetId === session.user.id
  )
    throw new Error("Invalid role change.");
  await prisma.$transaction(async (tx) => {
    // Serialize role changes to prevent simultaneous removal of the last administrator.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({ where: { id: session.user.id } });
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") ||
      !target
    )
      throw new Error("Not authorized.");
    const admins = await tx.user.findMany({
      where: { OR: [{ banned: false }, { banned: null }] },
      select: { role: true },
    });
    if (
      String(target.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") &&
      role !== "admin" &&
      admins.filter((x) =>
        String(x.role)
          .split(",")
          .map((y) => y.trim())
          .includes("admin"),
      ).length < 2
    )
      throw new Error("At least one administrator is required.");
    const oldRole = JSON.stringify({ role: target.role, approval: target.quotationApprovalRole });
    const newRole = JSON.stringify({ role, approval: approval || null });
    if (oldRole === newRole) return;
    await tx.user.update({
      where: { id: targetId },
      data: {
        role,
        quotationApprovalRole:
          approval === "REQUESTER" || approval === "REVIEWER" ? approval : null,
      },
    });
    await tx.adminRoleAudit.create({ data: { actorId: actor.id, targetId, oldRole, newRole } });
    await tx.session.deleteMany({ where: { userId: targetId } });
  });
  revalidatePath("/admin/system/users");
}

export async function createUser(form: FormData) {
  const session = await requirePermission("users.manage");
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(form.get("password") ?? "");
  const role = String(form.get("role") ?? "");
  if (
    !name ||
    name.length > 120 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 12 ||
    password.length > 128 ||
    !validRole(role)
  )
    throw new Error("Invalid user details.");
  const hash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({ where: { id: session.user.id } });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin")
    )
      throw new Error("Not authorized.");
    const id = randomUUID();
    await tx.user.create({
      data: {
        id,
        name,
        email,
        role,
        accounts: {
          create: { id: randomUUID(), accountId: id, providerId: "credential", password: hash },
        },
      },
    });
    await tx.adminRoleAudit.create({
      data: {
        actorId: actor.id,
        targetId: id,
        oldRole: "",
        newRole: JSON.stringify({ role, approval: null }),
      },
    });
  });
  revalidatePath("/admin/system/users");
}

export async function setUserDisabled(form: FormData) {
  const session = await requirePermission("users.manage");
  const targetId = String(form.get("userId") ?? "");
  const operation = String(form.get("operation") ?? "");
  if (!targetId || targetId === session.user.id || !["disable", "restore"].includes(operation))
    throw new Error("Invalid account operation.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({ where: { id: session.user.id } });
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") ||
      !target
    )
      throw new Error("Not authorized.");
    const disabled = operation === "disable";
    if (!!target.banned === disabled) return;
    if (
      disabled &&
      String(target.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin")
    ) {
      const admins = await tx.user.findMany({
        where: { OR: [{ banned: false }, { banned: null }] },
        select: { role: true },
      });
      if (
        admins.filter((x) =>
          String(x.role)
            .split(",")
            .map((y) => y.trim())
            .includes("admin"),
        ).length < 2
      )
        throw new Error("At least one administrator is required.");
    }
    await tx.user.update({
      where: { id: targetId },
      data: { banned: disabled, banReason: null, banExpires: null },
    });
    await tx.adminRoleAudit.create({
      data: {
        actorId: actor.id,
        targetId,
        oldRole: JSON.stringify({ banned: !!target.banned }),
        newRole: JSON.stringify({ banned: disabled }),
      },
    });
    if (disabled) await tx.session.deleteMany({ where: { userId: targetId } });
  });
  revalidatePath("/admin/system/users");
}

export async function updateTeamMember(form: FormData) {
  const session = await requirePermission("users.manage");
  const managerId = String(form.get("managerId") ?? "");
  const memberId = String(form.get("memberId") ?? "");
  const operation = String(form.get("operation") ?? "");
  if (
    !managerId ||
    !memberId ||
    managerId === memberId ||
    managerId.length > 128 ||
    memberId.length > 128 ||
    !["add", "remove"].includes(operation)
  )
    throw new Error("Invalid team membership.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin")
    )
      throw new Error("Not authorized.");
    const manager = await tx.user.findUnique({
      where: { id: managerId },
      select: { role: true, banned: true },
    });
    const member = await tx.user.findUnique({
      where: { id: memberId },
      select: { role: true, banned: true },
    });
    if (
      !manager ||
      !member ||
      (operation === "add" &&
        (manager.banned ||
          member.banned ||
          manager.role !== "sales_manager" ||
          member.role !== "sales"))
    )
      throw new Error("Invalid team membership.");
    const where = { managerId_memberId: { managerId, memberId } };
    const existing = await tx.salesTeamMember.findUnique({ where });
    if ((operation === "add") === !!existing) return;
    if (operation === "add") await tx.salesTeamMember.create({ data: { managerId, memberId } });
    else await tx.salesTeamMember.delete({ where });
    await tx.adminRoleAudit.create({
      data: {
        actorId: session.user.id,
        targetId: memberId,
        oldRole: JSON.stringify({ teamManagerId: existing ? managerId : null }),
        newRole: JSON.stringify({ teamManagerId: operation === "add" ? managerId : null }),
      },
    });
  });
  revalidatePath("/admin/system/users");
}

export async function saveSalesTeam(form: FormData) {
  const session = await requirePermission("users.manage");
  const id = String(form.get("teamId") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const managerId = String(form.get("managerId") ?? "");
  if (
    (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) ||
    !name ||
    name.length > 120 ||
    !managerId ||
    managerId.length > 128
  )
    throw new Error("Invalid team.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    const manager = await tx.user.findUnique({
      where: { id: managerId },
      select: { role: true, banned: true },
    });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") ||
      !manager ||
      manager.banned ||
      manager.role !== "sales_manager"
    )
      throw new Error("Not authorized or invalid manager.");
    const old = id ? await tx.salesTeam.findUniqueOrThrow({ where: { id } }) : null;
    if (old && old.managerId !== managerId) {
      if (await tx.salesTeamMember.count({ where: { managerId } }))
        throw new Error("Manager already has team members.");
      const members = await tx.salesTeamMember.findMany({
        where: { managerId: old.managerId },
        select: { memberId: true },
      });
      if (members.some((x) => x.memberId === managerId))
        throw new Error("Manager cannot be a team member.");
      if (members.length)
        await tx.salesTeamMember.createMany({
          data: members.map((x) => ({ managerId, memberId: x.memberId })),
          skipDuplicates: true,
        });
      await tx.salesTeamMember.deleteMany({ where: { managerId: old.managerId } });
    }
    const team = old
      ? await tx.salesTeam.update({ where: { id }, data: { name, managerId } })
      : await tx.salesTeam.create({ data: { name, managerId } });
    if (!old || old.name !== name || old.managerId !== managerId)
      await tx.adminRoleAudit.create({
        data: {
          actorId: session.user.id,
          targetId: managerId,
          oldRole: JSON.stringify({
            teamId: old?.id ?? null,
            name: old?.name ?? null,
            managerId: old?.managerId ?? null,
          }),
          newRole: JSON.stringify({ teamId: team.id, name, managerId }),
        },
      });
  });
  revalidatePath("/admin/system/users");
}
