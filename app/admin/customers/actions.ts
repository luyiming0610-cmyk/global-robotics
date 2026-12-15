"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { companyScope } from "@/lib/company-scope";
import {
  isCompanyStatus,
  normalizeCustomerCountry,
  normalizeCustomerName,
} from "@/lib/customer-dedup";
import { requirePermission } from "@/lib/require-admin";
import { requireAdmin } from "@/lib/require-admin";

export async function assignCompanyOwner(form: FormData) {
  const session = await requireAdmin();
  const companyId = String(form.get("companyId") ?? "");
  const newOwnerId = String(form.get("ownerId") ?? "") || null;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId) ||
    (newOwnerId && newOwnerId.length > 128)
  )
    throw new Error("Invalid assignment.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId}::uuid FOR UPDATE`;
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
    const company = await tx.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { ownerId: true },
    });
    if (newOwnerId) {
      const owner = await tx.user.findUnique({
        where: { id: newOwnerId },
        select: { role: true, banned: true },
      });
      if (!owner || owner.banned || !["sales", "sales_manager", "admin"].includes(owner.role ?? ""))
        throw new Error("Invalid owner.");
    }
    if (company.ownerId === newOwnerId) return;
    await tx.company.update({ where: { id: companyId }, data: { ownerId: newOwnerId } });
    await tx.companyOwnershipAudit.create({
      data: { companyId, actorId: session.user.id, previousOwnerId: company.ownerId, newOwnerId },
    });
  });
  revalidatePath(`/admin/customers/${companyId}`);
  revalidatePath("/admin/customers");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreateCompanyState = {
  status: "idle" | "duplicate_warning" | "error" | "created";
  message: string;
  name?: string;
  country?: string;
  companyStatus?: string;
};

export async function createCompanyChecked(
  _prevState: CreateCompanyState,
  form: FormData,
): Promise<CreateCompanyState> {
  const session = await requirePermission("crm.write");
  const name = String(form.get("name") ?? "").trim();
  const country = String(form.get("country") ?? "").trim();
  const rawStatus = String(form.get("status") ?? "ACTIVE").trim();
  const confirmDuplicate = String(form.get("confirmDuplicate") ?? "") === "yes";
  if (
    !name ||
    name.length > 160 ||
    !country ||
    country.length > 100 ||
    !isCompanyStatus(rawStatus)
  ) {
    return {
      status: "error",
      message: "Invalid company details.",
      name,
      country,
      companyStatus: rawStatus,
    };
  }
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "crm.write"))
      return { kind: "denied" as const };
    if (!confirmDuplicate) {
      const targetName = normalizeCustomerName(name);
      const targetCountry = normalizeCustomerCountry(country);
      const candidates = await tx.company.findMany({
        where: { name: { equals: name, mode: "insensitive" } },
        select: { name: true, country: true },
        take: 50,
      });
      const matched = candidates.some(
        (item) =>
          normalizeCustomerName(item.name) === targetName &&
          normalizeCustomerCountry(item.country) === targetCountry,
      );
      if (matched) return { kind: "duplicate" as const };
    }
    const isAdmin = hasAdminPermission(actor.role, "crm.manage");
    const company = await tx.company.create({
      data: { name, country, status: rawStatus, ownerId: isAdmin ? null : actor.id },
    });
    if (!isAdmin) {
      await tx.companyOwnershipAudit.create({
        data: { companyId: company.id, actorId: actor.id, newOwnerId: actor.id },
      });
    }
    return { kind: "created" as const };
  });
  if (outcome.kind === "denied") return { status: "error", message: "Not authorized." };
  if (outcome.kind === "duplicate") {
    return {
      status: "duplicate_warning",
      message: "Potential duplicate customer: another record has a matching name and country.",
      name,
      country,
      companyStatus: rawStatus,
    };
  }
  revalidatePath("/admin/customers");
  return { status: "created", message: "Customer record created." };
}

export async function saveCompany(form: FormData) {
  const session = await requirePermission("crm.write");
  const id = String(form.get("companyId") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const country = String(form.get("country") ?? "").trim();
  const rawStatus = form.get("status");
  const status = rawStatus === null || rawStatus === "" ? undefined : String(rawStatus).trim();
  if (
    (id && !UUID_RE.test(id)) ||
    !name ||
    name.length > 160 ||
    !country ||
    country.length > 100 ||
    (status !== undefined && !isCompanyStatus(status))
  )
    throw new Error("Invalid company details.");
  const companyId = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "crm.write"))
      throw new Error("Not authorized.");
    if (id) {
      const changed = await tx.company.updateMany({
        where: { id, AND: [companyScope(actor)] },
        data: { name, country, ...(status ? { status } : {}) },
      });
      if (changed.count !== 1) throw new Error("Company not found.");
      return id;
    }
    const isAdmin = hasAdminPermission(actor.role, "crm.manage");
    const company = await tx.company.create({
      data: { name, country, status: status ?? "ACTIVE", ownerId: isAdmin ? null : actor.id },
    });
    if (!isAdmin)
      await tx.companyOwnershipAudit.create({
        data: { companyId: company.id, actorId: actor.id, newOwnerId: actor.id },
      });
    return company.id;
  });
  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${companyId}`);
}

export async function saveContact(form: FormData) {
  const session = await requirePermission("crm.write");
  const companyId = String(form.get("companyId") ?? "");
  const id = String(form.get("contactId") ?? "");
  const fullName = String(form.get("fullName") ?? "").trim();
  const position = String(form.get("position") ?? "").trim();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  const phone = String(form.get("phone") ?? "").trim();
  if (
    !UUID_RE.test(companyId) ||
    (id && !UUID_RE.test(id)) ||
    !fullName ||
    fullName.length > 160 ||
    position.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(position) ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    phone.length > 80 ||
    /[\r\n]/.test(phone)
  )
    throw new Error("Invalid contact details.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "crm.write"))
      throw new Error("Not authorized.");
    const company = await tx.company.findFirst({
      where: { id: companyId, AND: [companyScope(actor)] },
      select: { id: true },
    });
    if (!company) throw new Error("Company not found.");
    if (id) {
      const changed = await tx.contact.updateMany({
        where: { id, companyId },
        data: { fullName, position: position || null, email, phone: phone || null },
      });
      if (changed.count !== 1) throw new Error("Contact not found.");
    } else
      await tx.contact.create({
        data: { companyId, fullName, position: position || null, email, phone: phone || null },
      });
  });
  revalidatePath(`/admin/customers/${companyId}`);
  revalidatePath("/admin/contacts");
}

export async function reassignCompanies(form: FormData) {
  const session = await requireAdmin();
  const ids = [...new Set(form.getAll("companyId").map(String))].sort();
  const newOwnerId = String(form.get("ownerId") ?? "");
  if (
    !ids.length ||
    ids.length > 100 ||
    ids.some((id) => !UUID_RE.test(id)) ||
    !newOwnerId ||
    newOwnerId.length > 128
  )
    throw new Error("Invalid reassignment.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    const owner = await tx.user.findUnique({
      where: { id: newOwnerId },
      select: { role: true, banned: true },
    });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") ||
      !owner ||
      owner.banned ||
      !["admin", "sales", "sales_manager"].includes(owner.role ?? "")
    )
      throw new Error("Not authorized or invalid owner.");
    const companies = await tx.company.findMany({
      where: { id: { in: ids } },
      select: { id: true, ownerId: true },
    });
    if (companies.length !== ids.length) throw new Error("Company not found.");
    const changed = companies.filter((company) => company.ownerId !== newOwnerId);
    if (!changed.length) return;
    await tx.company.updateMany({
      where: { id: { in: changed.map((company) => company.id) } },
      data: { ownerId: newOwnerId },
    });
    await tx.companyOwnershipAudit.createMany({
      data: changed.map((company) => ({
        companyId: company.id,
        actorId: session.user.id,
        previousOwnerId: company.ownerId,
        newOwnerId,
      })),
    });
  });
  revalidatePath("/admin/customers");
  revalidatePath("/admin/customers/reassignment");
}

export async function updateCompanyGrant(form: FormData) {
  const session = await requireAdmin();
  const companyId = String(form.get("companyId") ?? ""),
    userId = String(form.get("userId") ?? ""),
    operation = String(form.get("operation") ?? "");
  if (
    !UUID_RE.test(companyId) ||
    !userId ||
    userId.length > 128 ||
    !["grant", "revoke"].includes(operation)
  )
    throw new Error("Invalid access grant.");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, banned: true },
    });
    if (
      !actor ||
      actor.banned ||
      !String(actor.role)
        .split(",")
        .map((x) => x.trim())
        .includes("admin") ||
      !user
    )
      throw new Error("Invalid access grant.");
    const selected = String(form.get("purpose") ?? "");
    const purpose =
      operation === "revoke" &&
      ["OPERATIONS", "FINANCE", "ANALYST", "PRODUCT_DEMAND"].includes(selected)
        ? (selected as "OPERATIONS" | "FINANCE" | "ANALYST" | "PRODUCT_DEMAND")
        : user.role === "operations"
          ? "OPERATIONS"
          : user.role === "finance"
            ? "FINANCE"
            : user.role === "analyst"
              ? "ANALYST"
              : user.role === "product_manager"
                ? "PRODUCT_DEMAND"
                : null;
    if (
      !purpose ||
      (operation === "grant" &&
        (user.banned ||
          (user.role === "product_manager" ? "PRODUCT_DEMAND" : user.role?.toUpperCase()) !==
            purpose))
    )
      throw new Error("Invalid access grant.");
    const where = { userId_companyId_purpose: { userId, companyId, purpose } as const };
    const current = await tx.companyAccessGrant.findUnique({ where });
    if (operation === "grant" && !current)
      await tx.companyAccessGrant.create({ data: { userId, companyId, purpose } });
    else if (operation === "revoke" && current) await tx.companyAccessGrant.delete({ where });
    else return;
    await tx.adminRoleAudit.create({
      data: {
        actorId: session.user.id,
        targetId: userId,
        oldRole: JSON.stringify({ companyId, purpose, granted: !!current }),
        newRole: JSON.stringify({ companyId, purpose, granted: operation === "grant" }),
      },
    });
  });
  revalidatePath(`/admin/customers/${companyId}`);
}
