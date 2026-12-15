"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const targetPattern =
  /^\/(?:|products(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|solutions|industries|about|contact|privacy)$/;
export async function saveKeyword(form: FormData) {
  const session = await requirePermission("marketing.manage");
  const id = form.get("id"),
    action = form.get("operation");
  const text = (key: string, max: number) => {
    const v = form.get(key);
    return typeof v === "string" &&
      v.trim().length > 0 &&
      v.trim().length <= max &&
      !/[\u0000-\u001f\u007f]/.test(v)
      ? v.trim()
      : null;
  };
  const keyword = text("keyword", 160),
    category = text("category", 80),
    market = text("market", 80),
    intent = text("intent", 24),
    target = text("target", 300);
  if (
    (id !== null && (typeof id !== "string" || !uuid.test(id))) ||
    !["save", "delete"].includes(String(action)) ||
    (action === "delete" && !id)
  )
    redirect("/admin/marketing/keywords?result=invalid");
  if (
    action === "save" &&
    (!keyword ||
      !category ||
      !market ||
      !intent ||
      !["INFORMATIONAL", "COMMERCIAL", "NAVIGATIONAL", "TRANSACTIONAL"].includes(intent) ||
      !target ||
      !targetPattern.test(target))
  )
    redirect("/admin/marketing/keywords?result=invalid");
  let ok = false;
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
        .map((r) => r.trim())
        .includes("admin")
    )
      throw new Error("Not authorized.");
    if (action === "delete") {
      ok = (await tx.marketingKeyword.deleteMany({ where: { id: id as string } })).count === 1;
      return;
    }
    const product = target!.match(/^\/products\/([a-z0-9-]+)$/);
    if (
      product &&
      !(await tx.product.findFirst({
        where: { slug: product[1], isPublished: true, isDemo: false },
        select: { id: true },
      }))
    )
      return;
    const data = {
      keyword: keyword!,
      category: category!,
      market: market!,
      intent: intent!,
      target: target!,
    };
    if (id)
      ok =
        (await tx.marketingKeyword.updateMany({ where: { id: id as string }, data })).count === 1;
    else {
      await tx.marketingKeyword.create({ data });
      ok = true;
    }
  });
  revalidatePath("/admin/marketing/keywords");
  redirect(`/admin/marketing/keywords?result=${ok ? "saved" : "invalid"}`);
}
