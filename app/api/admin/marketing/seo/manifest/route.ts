import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

const fixed = [
  "/",
  "/products",
  "/solutions",
  "/industries",
  "/about",
  "/contact",
  "/privacy",
  "/resources",
  "/showcase",
  "/rfq",
  "/product-selection",
  "/compare-products",
];
const notIndexable = new Set(["/showcase", "/rfq", "/product-selection", "/compare-products"]);
const batchSize = 20;

export async function GET(request: Request) {
  await requirePermission("marketing.manage");
  const raw = new URL(request.url).searchParams.get("offset") ?? "0";
  if (!/^\d{1,8}$/.test(raw)) return new Response("Invalid offset", { status: 400 });
  const offset = Number(raw);
  const [productCount, resourceCount] = await Promise.all([
    prisma.product.count({ where: { isPublished: true, isDemo: false } }),
    prisma.resourceArticle.count({ where: { status: "PUBLISHED" } }),
  ]);
  const total = fixed.length + productCount + resourceCount;
  const end = Math.min(offset + batchSize, total);
  const paths = fixed.slice(offset, Math.min(end, fixed.length));
  const facts: Record<string, string[]> = {};

  const productStart = Math.max(0, offset - fixed.length);
  const productEnd = Math.min(productCount, end - fixed.length);
  if (productEnd > productStart) {
    const products = await prisma.product.findMany({
      where: { isPublished: true, isDemo: false },
      orderBy: { slug: "asc" },
      select: {
        slug: true,
        shortDescription: true,
        imageUrl: true,
        specifications: true,
        technicalAttributes: true,
        _count: { select: { metrics: true, attributes: true, media: true } },
      },
      skip: productStart,
      take: productEnd - productStart,
    });
    for (const product of products) {
      const pathname = `/products/${encodeURIComponent(product.slug)}`;
      paths.push(pathname);
      const issues: string[] = [];
      const populated = (value: unknown) =>
        Array.isArray(value)
          ? value.length > 0
          : !!value && typeof value === "object" && Object.keys(value).length > 0;
      if (
        !populated(product.specifications) &&
        !populated(product.technicalAttributes) &&
        product._count.metrics === 0 &&
        product._count.attributes === 0
      ) {
        issues.push("Product specifications missing");
      }
      if (!product.shortDescription?.trim()) issues.push("Short description missing");
      if (!product.imageUrl?.trim()) issues.push("Primary image missing");
      if (product._count.media === 0) issues.push("Media/datasheet missing");
      if (issues.length) facts[pathname] = issues;
    }
  }

  const resourceStart = Math.max(0, offset - fixed.length - productCount);
  const resourceEnd = Math.min(resourceCount, end - fixed.length - productCount);
  if (resourceEnd > resourceStart) {
    const resources = await prisma.resourceArticle.findMany({
      where: { status: "PUBLISHED" },
      orderBy: { slug: "asc" },
      select: {
        slug: true,
        author: true,
        source: true,
        publishedAt: true,
        updatedAt: true,
        seoTitle: true,
        seoDescription: true,
      },
      skip: resourceStart,
      take: resourceEnd - resourceStart,
    });
    for (const resource of resources) {
      const pathname = `/resources/${encodeURIComponent(resource.slug)}`;
      paths.push(pathname);
      const issues: string[] = [];
      if (!resource.author.trim()) issues.push("Author missing");
      if (!resource.source.trim()) issues.push("Source missing");
      if (!resource.publishedAt) issues.push("Publish time missing");
      if (!resource.updatedAt) issues.push("Update time missing");
      if (!resource.seoTitle.trim() || !resource.seoDescription.trim())
        issues.push("SEO metadata incomplete");
      if (issues.length) facts[pathname] = issues;
    }
  }

  return Response.json(
    {
      paths,
      facts,
      notIndexable: paths.filter((path) => notIndexable.has(path)),
      total,
      next: end < total ? end : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
