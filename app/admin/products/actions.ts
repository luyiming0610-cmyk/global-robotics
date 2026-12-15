"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import {
  getProductInput,
  getPublicationIssues,
  getText,
  isUniqueConstraintError,
  uuidPattern,
} from "@/lib/admin-product-input";
import { hasAdminPermission } from "@/lib/admin-permissions";

export async function updateProductFilters(formData: FormData) {
  const session = await requirePermission("products.manage");
  const id = getText(formData, "id");
  const keys = ["payloadKg", "reachMm", "repeatabilityMm"] as const;
  const metrics: { key: string; value: string }[] = [];
  for (const key of keys) {
    const value = getText(formData, key);
    if (!value) continue;
    if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value) || Number(value) <= 0 || Number(value) > 1000000)
      redirect("/admin/products?result=invalid");
    metrics.push({ key, value });
  }
  const countries = getText(formData, "markets")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  if (
    !uuidPattern.test(id) ||
    countries.length > 50 ||
    new Set(countries).size !== countries.length ||
    countries.some((value) => !/^[A-Z]{2}$/.test(value))
  )
    redirect("/admin/products?result=invalid");
  let updated = false;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "products.manage"))
      throw new Error("Not authorized.");
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM products WHERE id=${id}::uuid AND NOT "isPublished" AND NOT "isDemo" FOR UPDATE`;
    if (!rows.length) return;
    await tx.productMetricValue.deleteMany({ where: { productId: id } });
    await tx.productMarket.deleteMany({ where: { productId: id } });
    if (metrics.length)
      await tx.productMetricValue.createMany({
        data: metrics.map((metric) => ({ productId: id, ...metric })),
      });
    if (countries.length)
      await tx.productMarket.createMany({
        data: countries.map((country) => ({ productId: id, country })),
      });
    updated = true;
  });
  revalidatePath("/admin/products");
  revalidatePath("/products");
  redirect(`/admin/products?result=${updated ? "updated" : "edit-blocked"}`);
}

/**
 * Create an unpublished product.
 */
export async function createProduct(formData: FormData) {
  await requirePermission("products.manage");

  const input = getProductInput(formData);

  if (!input) {
    redirect("/admin/products?result=invalid");
  }

  let duplicate = false;

  try {
    await prisma.product.create({
      data: {
        ...input,
        isDemo: false,
        isPublished: false,
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      duplicate = true;
    } else {
      throw error;
    }
  }

  if (duplicate) {
    redirect("/admin/products?result=duplicate");
  }

  revalidatePath("/admin/products");

  redirect("/admin/products?result=created");
}

/**
 * Edit a draft product.
 *
 * Published products must be unpublished
 * before their information can be changed.
 */
export async function updateProduct(formData: FormData) {
  await requirePermission("products.manage");

  const id = getText(formData, "id");
  const input = getProductInput(formData);

  if (!uuidPattern.test(id) || !input) {
    redirect("/admin/products?result=invalid");
  }

  let duplicate = false;
  let updatedCount = 0;

  try {
    const result = await prisma.product.updateMany({
      where: {
        id,
        isPublished: false,
      },
      data: input,
    });

    updatedCount = result.count;
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      duplicate = true;
    } else {
      throw error;
    }
  }

  if (duplicate) {
    redirect("/admin/products?result=duplicate");
  }

  if (updatedCount === 0) {
    redirect("/admin/products?result=edit-blocked");
  }

  revalidatePath("/admin/products");

  redirect("/admin/products?result=updated");
}

/**
 * Publish or unpublish a product.
 *
 * Authorization and readiness are checked
 * again on the server, not trusted from UI.
 */
export async function changeProductPublication(formData: FormData) {
  const session = await requirePermission("products.manage");

  const id = getText(formData, "id");
  const action = getText(formData, "publicationAction");

  if (!uuidPattern.test(id) || (action !== "publish" && action !== "unpublish")) {
    redirect("/admin/products?result=invalid");
  }

  const publishing = action === "publish";
  const slug = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "products.manage"))
      throw new Error("Not authorized.");
    await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
    const product = await tx.product.findUnique({ where: { id } });
    if (!product || product.isPublished === publishing) {
      redirect("/admin/products?result=invalid");
    }
    if (publishing) {
      if (getPublicationIssues(product).length) redirect("/admin/products?result=not-ready");
      const missingAttributes = await tx.productAttributeDefinition.count({
        where: { category: product.category, required: true, values: { none: { productId: id } } },
      });
      if (missingAttributes) redirect("/admin/products?result=not-ready");
      if (formData.get("verified") !== "yes")
        redirect("/admin/products?result=verification-required");
    }
    await tx.product.update({ where: { id }, data: { isPublished: publishing } });
    return product.slug;
  });
  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/products");
  revalidatePath(`/products/${slug}`);
  redirect(`/admin/products?result=${publishing ? "published" : "unpublished"}`);
}
