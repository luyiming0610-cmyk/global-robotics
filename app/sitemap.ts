import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { siteOrigin } from "@/lib/site-seo";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const origin = siteOrigin();
  if (!origin) return [];
  const [products, resources] = await Promise.all([
    prisma.product.findMany({
      where: { isPublished: true, isDemo: false },
      select: { slug: true, updatedAt: true },
      orderBy: { slug: "asc" },
    }),
    prisma.resourceArticle.findMany({
      where: { status: "PUBLISHED" },
      select: { slug: true, updatedAt: true },
      orderBy: { slug: "asc" },
    }),
  ]);
  return [
    ...[
      "/",
      "/products",
      "/solutions",
      "/industries",
      "/about",
      "/contact",
      "/privacy",
      "/resources",
    ].map((path) => ({ url: origin + path })),
    ...products.map((p) => ({
      url: origin + "/products/" + encodeURIComponent(p.slug),
      lastModified: p.updatedAt,
    })),
    ...resources.map((p) => ({
      url: origin + "/resources/" + encodeURIComponent(p.slug),
      lastModified: p.updatedAt,
    })),
  ];
}
