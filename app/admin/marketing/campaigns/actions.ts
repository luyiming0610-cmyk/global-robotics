"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { campaignLink } from "@/lib/campaign-links";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const textPattern = /^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u;
const publicPaths = new Set([
  "/",
  "/products",
  "/solutions",
  "/industries",
  "/about",
  "/contact",
  "/privacy",
]);
function field(form: FormData, name: string, limit: number, required = true) {
  const input = form.get(name);
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (value.length > limit || (required && !value) || (value && !textPattern.test(value)))
    return null;
  return value;
}
export async function saveCampaign(form: FormData) {
  const session = await requirePermission("marketing.manage");
  const id = form.get("id");
  const name = field(form, "name", 120),
    source = field(form, "source", 100),
    medium = field(form, "medium", 100);
  const content = field(form, "content", 100, false),
    term = field(form, "term", 100, false);
  const status = form.get("status"),
    rawPath = form.get("targetPath");
  if (
    (id !== null && (typeof id !== "string" || !idPattern.test(id))) ||
    name === null ||
    source === null ||
    medium === null ||
    content === null ||
    term === null ||
    typeof status !== "string" ||
    !["DRAFT", "ACTIVE", "PAUSED"].includes(status) ||
    typeof rawPath !== "string" ||
    rawPath.length > 500 ||
    !campaignLink("https://validation.invalid", rawPath, {
      utm_source: source,
      utm_medium: medium,
      utm_campaign: name,
    })
  )
    redirect("/admin/marketing/campaigns?result=invalid");
  let target: URL;
  let pathname: string;
  try {
    target = new URL(rawPath, "https://validation.invalid");
    pathname = decodeURIComponent(target.pathname);
  } catch {
    redirect("/admin/marketing/campaigns?result=invalid");
  }
  const productMatch = pathname.match(/^\/products\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (!publicPaths.has(pathname) && !productMatch)
    redirect("/admin/marketing/campaigns?result=invalid");
  const keys = [...target.searchParams.keys()];
  if (
    keys.some((key) => key !== "category") ||
    (keys.length > 0 &&
      (pathname !== "/products" ||
        keys.length !== 1 ||
        !/^[a-z0-9-]{1,80}$/.test(target.searchParams.get("category") ?? "")))
  )
    redirect("/admin/marketing/campaigns?result=invalid");
  let saved = false;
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
    if (
      productMatch &&
      !(await tx.product.findFirst({
        where: { slug: productMatch[1], isPublished: true, isDemo: false },
        select: { id: true },
      }))
    )
      return;
    const data = {
      name,
      targetPath: target.pathname + target.search,
      source,
      medium,
      content,
      term,
      status,
    };
    if (id) saved = (await tx.marketingCampaign.updateMany({ where: { id }, data })).count === 1;
    else {
      await tx.marketingCampaign.create({ data: { ...data, createdById: session.user.id } });
      saved = true;
    }
  });
  revalidatePath("/admin/marketing/campaigns");
  redirect(`/admin/marketing/campaigns?result=${saved ? "saved" : "invalid"}`);
}
