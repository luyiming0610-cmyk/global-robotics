"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { PRODUCT_CATEGORIES } from "@/types/product";
import { compatibleUnits, normalizeAttributeNumber } from "@/lib/product-attributes";
import { metricForLabel } from "@/lib/product-selection";
import type { Prisma } from "@/generated/prisma/client";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string, max: number) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v)
    ? v.trim()
    : null;
};
async function actor(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
  const user = await tx.user.findUnique({ where: { id }, select: { role: true, banned: true } });
  if (!user || user.banned || !hasAdminPermission(user.role, "products.manage"))
    throw new Error("Not authorized.");
}
export async function saveDefinition(form: FormData) {
  const session = await requirePermission("products.manage");
  const id = text(form, "id", 36),
    category = text(form, "category", 80),
    key = text(form, "key", 40),
    label = text(form, "label", 100),
    kind = text(form, "kind", 8),
    standardUnit = text(form, "standardUnit", 12),
    rawUnits = text(form, "allowedUnits", 120),
    rawOptions = text(form, "options", 1000);
  if (
    id === null ||
    category === null ||
    key === null ||
    label === null ||
    kind === null ||
    standardUnit === null ||
    rawUnits === null ||
    rawOptions === null ||
    (id && !uuid.test(id)) ||
    !PRODUCT_CATEGORIES.some((c) => c.slug === category) ||
    !/^[a-z][a-z0-9-]{0,39}$/.test(key) ||
    !label ||
    !!metricForLabel(label) ||
    !["NUMBER", "TEXT", "ENUM", "BOOLEAN"].includes(kind)
  )
    redirect("/admin/products/attributes?result=invalid");
  const allowedUnits =
    kind === "NUMBER" ? (rawUnits ? rawUnits.split(",").map((x) => x.trim()) : [""]) : [];
  const options =
    kind === "ENUM"
      ? rawOptions
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : [];
  if (
    (kind === "NUMBER" && !compatibleUnits(standardUnit, allowedUnits)) ||
    (kind !== "NUMBER" && standardUnit !== "") ||
    (kind === "ENUM" &&
      (!options.length ||
        options.length > 30 ||
        new Set(options).size !== options.length ||
        options.some((x) => x.length > 100)))
  )
    redirect("/admin/products/attributes?result=invalid");
  let saved = false;
  try {
    await prisma.$transaction(async (tx) => {
      await actor(tx, session.user.id);
      const previous = id
        ? await tx.productAttributeDefinition.findUnique({
            where: { id },
            include: { _count: { select: { values: true } } },
          })
        : null;
      if (id && !previous) return;
      if (
        previous?._count.values &&
        (previous.category !== category ||
          previous.key !== key ||
          previous.kind !== kind ||
          previous.standardUnit !== standardUnit ||
          JSON.stringify(previous.allowedUnits) !== JSON.stringify(allowedUnits) ||
          JSON.stringify(previous.options) !== JSON.stringify(options))
      )
        return;
      if (
        (!previous || previous.category !== category) &&
        (await tx.productAttributeDefinition.count({ where: { category } })) >= 20
      )
        return;
      if (form.get("required") === "yes") {
        const missing = await tx.product.count({
          where: {
            category,
            isPublished: true,
            isDemo: false,
            ...(id ? { attributes: { none: { attributeId: id } } } : {}),
          },
        });
        if (missing) return;
      }
      const data = {
        category,
        key,
        label,
        kind,
        standardUnit,
        allowedUnits,
        options,
        required: form.get("required") === "yes",
        filterable: form.get("filterable") === "yes",
      };
      if (id) await tx.productAttributeDefinition.update({ where: { id }, data });
      else await tx.productAttributeDefinition.create({ data });
      saved = true;
    });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "P2002"))
      throw error;
  }
  revalidatePath("/admin/products/attributes");
  revalidatePath("/products");
  redirect(`/admin/products/attributes?result=${saved ? "saved" : "invalid"}`);
}
export async function saveAttribute(form: FormData) {
  const session = await requirePermission("products.manage");
  const productId = text(form, "productId", 36),
    attributeId = text(form, "attributeId", 36),
    value = text(form, "value", 200),
    unit = text(form, "unit", 12);
  if (
    !productId ||
    !uuid.test(productId) ||
    !attributeId ||
    !uuid.test(attributeId) ||
    value === null ||
    unit === null
  )
    redirect("/admin/products?result=invalid");
  let saved = false;
  await prisma.$transaction(async (tx) => {
    await actor(tx, session.user.id);
    const [product] = await tx.$queryRaw<
      { id: string; category: string }[]
    >`SELECT id,category FROM products WHERE id=${productId}::uuid AND NOT "isPublished" AND NOT "isDemo" FOR UPDATE`;
    if (!product) return;
    const definition = await tx.productAttributeDefinition.findFirst({
      where: { id: attributeId, category: product.category },
    });
    if (!definition) return;
    if (!value) {
      await tx.productAttributeValue.deleteMany({ where: { productId, attributeId } });
      saved = true;
      return;
    }
    let numberValue: string | null = null,
      textValue: string | null = null,
      boolValue: boolean | null = null;
    if (definition.kind === "NUMBER") {
      const allowed = Array.isArray(definition.allowedUnits)
        ? definition.allowedUnits.filter((v): v is string => typeof v === "string")
        : [];
      numberValue = normalizeAttributeNumber(value, unit, definition.standardUnit, allowed);
      if (numberValue === null) return;
    } else if (definition.kind === "BOOLEAN") {
      if (value !== "true" && value !== "false") return;
      boolValue = value === "true";
    } else if (definition.kind === "ENUM") {
      if (!Array.isArray(definition.options) || !definition.options.includes(value)) return;
      textValue = value;
    } else if (definition.kind === "TEXT") {
      textValue = value;
    } else return;
    await tx.productAttributeValue.upsert({
      where: { productId_attributeId: { productId, attributeId } },
      create: { productId, attributeId, numberValue, textValue, boolValue },
      update: { numberValue, textValue, boolValue },
    });
    saved = true;
  });
  revalidatePath("/admin/products");
  revalidatePath("/products");
  redirect(`/admin/products?result=${saved ? "updated" : "edit-blocked"}`);
}
