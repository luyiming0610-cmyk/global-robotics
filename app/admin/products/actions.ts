"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { getProductInput, getPublicationIssues, getText, isUniqueConstraintError, uuidPattern } from "@/lib/admin-product-input";

/**
 * Create an unpublished product.
 */
export async function createProduct(
  formData: FormData
) {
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
export async function updateProduct(
  formData: FormData
) {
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
export async function changeProductPublication(
  formData: FormData
) {
  await requirePermission("products.manage");

  const id = getText(formData, "id");
  const action = getText(formData, "publicationAction");

  if (
    !uuidPattern.test(id) ||
    (action !== "publish" &&
      action !== "unpublish")
  ) {
    redirect("/admin/products?result=invalid");
  }

  const publishing = action === "publish";
  const slug = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
    const product = await tx.product.findUnique({ where: { id } });
    if (!product || product.isPublished === publishing) {
      redirect("/admin/products?result=invalid");
    }
    if (publishing) {
      if (getPublicationIssues(product).length) redirect("/admin/products?result=not-ready");
      if (formData.get("verified") !== "yes") redirect("/admin/products?result=verification-required");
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
