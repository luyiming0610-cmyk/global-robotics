"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export async function saveResource(form: FormData) {
  const session = await requirePermission("marketing.manage");
  const read = (key: string, max: number) => {
    const v = form.get(key);
    return typeof v === "string" &&
      v.length <= max &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)
      ? v.trim()
      : null;
  };
  const id = form.get("id");
  const slug = read("slug", 120),
    title = read("title", 160),
    kind = read("kind", 32),
    summary = read("summary", 300),
    body = read("body", 30000),
    author = read("author", 120),
    source = read("source", 300),
    seoTitle = read("seoTitle", 160),
    seoDescription = read("seoDescription", 300),
    status = read("status", 16),
    productId = read("productId", 36),
    keywordId = read("keywordId", 36);
  if (
    (id !== null && (typeof id !== "string" || !uuid.test(id))) ||
    !slug ||
    !slugPattern.test(slug) ||
    !title ||
    !kind ||
    !["ARTICLE", "GUIDE", "CASE", "SELECTION", "FAQ"].includes(kind) ||
    summary === null ||
    body === null ||
    author === null ||
    source === null ||
    seoTitle === null ||
    seoDescription === null ||
    !status ||
    !["DRAFT", "PUBLISHED", "WITHDRAWN"].includes(status) ||
    productId === null ||
    keywordId === null ||
    (productId && !uuid.test(productId)) ||
    (keywordId && !uuid.test(keywordId)) ||
    (status === "PUBLISHED" && (!summary || !body || !author || !seoTitle || !seoDescription))
  )
    redirect("/admin/marketing/content?result=invalid");
  let ok = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
      const actor = await tx.user.findUnique({
        where: { id: session.user.id },
        select: { role: true, banned: true },
      });
      if (
        !actor ||
        actor.banned ||
        !String(actor.role ?? "")
          .split(",")
          .map((role) => role.trim())
          .includes("admin")
      )
        throw new Error("Not authorized.");
      const prior = id
        ? await tx.resourceArticle.findUnique({ where: { id: id as string } })
        : null;
      if (id && !prior) return;
      if (
        productId &&
        !(await tx.product.findUnique({ where: { id: productId }, select: { id: true } }))
      )
        return;
      if (
        keywordId &&
        !(await tx.marketingKeyword.findUnique({ where: { id: keywordId }, select: { id: true } }))
      )
        return;
      const data = {
        slug,
        title,
        kind,
        summary,
        body,
        author,
        source,
        seoTitle,
        seoDescription,
        status,
        productId: productId || null,
        keywordId: keywordId || null,
        publishedAt: status === "PUBLISHED" ? (prior?.publishedAt ?? new Date()) : null,
      };
      if (id) await tx.resourceArticle.update({ where: { id: id as string }, data });
      else await tx.resourceArticle.create({ data });
      ok = true;
    });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "P2002"))
      throw error;
  }
  revalidatePath("/admin/marketing/content");
  revalidatePath("/resources");
  revalidatePath(`/resources/${slug}`);
  revalidatePath("/sitemap.xml");
  redirect(`/admin/marketing/content?result=${ok ? "saved" : "invalid"}`);
}
