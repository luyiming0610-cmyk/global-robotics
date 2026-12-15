import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

const PAGE_SIZE = 20;

export async function GET(request: Request) {
  await requirePermission("marketing.manage");
  const url = new URL(request.url);
  const type = url.searchParams.get("type");
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const rawPage = url.searchParams.get("page") ?? "1";
  if (!["products", "keywords"].includes(type ?? "") || !/^\d{1,6}$/.test(rawPage)) {
    return Response.json(
      { error: "Invalid request" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const requestedPage = Math.max(1, Number(rawPage));

  if (type === "products") {
    const where = q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { modelCode: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {};
    const total = await prisma.product.count({ where });
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, pages);
    const rows = await prisma.product.findMany({
      where,
      select: { id: true, name: true, modelCode: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    return Response.json(
      {
        items: rows.map((r) => ({ id: r.id, label: `${r.name} (${r.modelCode})` })),
        total,
        page,
        pages,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const where = q ? { keyword: { contains: q, mode: "insensitive" as const } } : {};
  const total = await prisma.marketingKeyword.count({ where });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, pages);
  const rows = await prisma.marketingKeyword.findMany({
    where,
    select: { id: true, keyword: true, market: true },
    orderBy: [{ keyword: "asc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  return Response.json(
    {
      items: rows.map((r) => ({
        id: r.id,
        label: r.market ? `${r.keyword} · ${r.market}` : r.keyword,
      })),
      total,
      page,
      pages,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
